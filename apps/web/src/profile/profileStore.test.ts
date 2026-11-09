import { beforeEach, describe, expect, it } from 'vitest'
import {
  type ProfileDetails,
  emptyDetails,
  newWeightEntry,
  withAge,
  withGoals,
  withUnit,
  withWeight,
} from '@openhammy/domain'
import { ProfileBackendError } from './backend'
import { FakeProfileBackend } from './fakeProfileBackend'
import { ProfileStore } from './profileStore'

const account = 'household-1'
const profile = 'rider-a'
const now = new Date('2026-10-30T10:00:00.000Z')

let backend: FakeProfileBackend
let ids: string[]
let store: ProfileStore

function makeStore(): ProfileStore {
  return new ProfileStore({ backend, accountId: account, profileId: profile, newId: () => ids.shift() ?? 'generated', now: () => now })
}

beforeEach(() => {
  backend = new FakeProfileBackend()
  ids = ['id-1', 'id-2', 'id-3']
  store = makeStore()
})

describe('loading', () => {
  it('starts empty for a rider with no row and reads one that has', async () => {
    await store.load()
    expect(store.getState().status).toBe('loaded')
    expect(store.getState().details).toEqual(emptyDetails)
    expect(store.getState().revision).toBe(0)

    backend.rows.set(profile, { revision: 4, details: withAge(emptyDetails, 41) })
    await store.load()
    expect(store.getState().details.age).toBe(41)
    expect(store.getState().revision).toBe(4)
  })

  it('says it could not load, and can try again', async () => {
    backend.failNext.set('fetchDetails', new ProfileBackendError('network'))
    await store.load()
    expect(store.getState().status).toBe('failed')
    expect(store.getState().error).toBe("openHammy can't be reached. Check your connection.")
    await store.load()
    expect(store.getState().status).toBe('loaded')
  })
})

describe('refreshing', () => {
  it('shows what another device wrote, without a loading state', async () => {
    await store.load()
    const seen: string[] = []
    store.subscribe(() => seen.push(store.getState().status))
    backend.rows.set(profile, { revision: 3, details: withAge(emptyDetails, 52) })
    backend.ftp.set(profile, [{ id: 'f', date: '2026-03-01T08:00:00.000000Z', watts: 280 }])
    await store.refresh()
    expect(store.getState().details.age).toBe(52)
    expect(store.getState().revision).toBe(3)
    expect(store.getState().ftp).toHaveLength(1)
    expect(seen.every((status) => status === 'loaded')).toBe(true)
  })

  it('does nothing before the first load, and keeps what is shown when the refresh fails', async () => {
    await store.refresh()
    expect(backend.calls).toEqual([])
    backend.rows.set(profile, { revision: 2, details: withAge(emptyDetails, 41) })
    await store.load()
    backend.failNext.set('fetchDetails', new ProfileBackendError('network'))
    await store.refresh()
    expect(store.getState().status).toBe('loaded')
    expect(store.getState().details.age).toBe(41)
    expect(store.getState().error).toBeNull()
  })

  it('waits for a change under way instead of overwriting it', async () => {
    await store.load()
    const saved = store.setUnit('imperial')
    const refreshed = store.refresh()
    await Promise.all([saved, refreshed])
    expect(store.getState().details.unit).toBe('imperial')
    expect(backend.rows.get(profile)?.details.unit).toBe('imperial')
  })
})

describe('changing details', () => {
  it('creates the row on the first change (base 0), then writes against the revision it read back', async () => {
    await store.load()
    expect(await store.setUnit('imperial')).toBe(true)
    expect(backend.calls).toContain(`pushDetails ${profile} 0`)
    expect(store.getState().revision).toBe(1)
    expect(await store.setGoals(['race', 'climb_better'])).toBe(true)
    expect(backend.calls).toContain(`pushDetails ${profile} 1`)
    expect(backend.rows.get(profile)?.details.goals).toEqual(['climb_better', 'race'])
    expect(backend.rows.get(profile)?.details.unit).toBe('imperial')
    expect(store.getState().revision).toBe(2)
  })

  it('merges with what another device wrote first instead of overwriting it', async () => {
    const base = withGoals(withUnit(emptyDetails, 'metric'), ['raise_ftp'])
    backend.rows.set(profile, { revision: 1, details: base })
    await store.load()
    // Meanwhile a phone adds a goal, changes the age and logs a weight.
    const elsewhere = withWeight(withAge(withGoals(base, ['raise_ftp', 'long_rides']), 35), newWeightEntry(80, '2026-10-30T09:00:00.000000Z', 'phone-weight'))
    backend.beforePush = () => {
      backend.beforePush = null
      backend.writeElsewhere(profile, elsewhere)
    }
    expect(await store.setGoals(['raise_ftp', 'race'])).toBe(true)
    const stored = backend.rows.get(profile)?.details as ProfileDetails
    expect(stored.goals).toEqual(['long_rides', 'race', 'raise_ftp'])
    expect(stored.age).toBe(35)
    expect(stored.weights.map((entry) => entry.id)).toEqual(['phone-weight'])
    expect(store.getState().details).toEqual(stored)
    expect(store.getState().revision).toBe(3)
  })

  it('takes this device’s value for a field both changed', async () => {
    backend.rows.set(profile, { revision: 1, details: withUnit(emptyDetails, 'metric') })
    await store.load()
    backend.beforePush = () => {
      backend.beforePush = null
      backend.writeElsewhere(profile, withUnit(emptyDetails, 'imperial'))
    }
    // Both sides moved the unit away from the base: this device is the later writer.
    await store.setUnit('imperial')
    backend.rows.set(profile, { revision: 5, details: withUnit(emptyDetails, 'metric') })
    await store.load()
    backend.beforePush = () => {
      backend.beforePush = null
      backend.writeElsewhere(profile, withAge(withUnit(emptyDetails, 'metric'), 50))
    }
    expect(await store.setUnit('imperial')).toBe(true)
    expect(backend.rows.get(profile)?.details.unit).toBe('imperial')
    expect(backend.rows.get(profile)?.details.age).toBe(50)
  })

  it('gives up with a message after other devices keep winning', async () => {
    await store.load()
    let writes = 0
    backend.beforePush = () => {
      writes += 1
      backend.writeElsewhere(profile, withAge(emptyDetails, 20 + writes))
    }
    expect(await store.setUnit('metric')).toBe(false)
    expect(store.getState().error).toBe('Another device kept changing these details. Try again.')
  })

  it('does not send a change that changes nothing', async () => {
    backend.rows.set(profile, { revision: 2, details: withUnit(emptyDetails, 'metric') })
    await store.load()
    await store.setUnit('metric')
    expect(backend.calls.filter((call) => call.startsWith('pushDetails'))).toEqual([])
  })

  it('never overwrites a row from a newer app', async () => {
    await store.load()
    backend.failNext.set('pushDetails', new ProfileBackendError('details_newer'))
    expect(await store.setUnit('metric')).toBe(false)
    expect(store.getState().error).toMatch(/newer version of openHammy/u)
  })

  it('runs changes one after another, so two quick changes both land', async () => {
    await store.load()
    const [first, second] = await Promise.all([store.setUnit('imperial'), store.setGoals(['race'])])
    expect([first, second]).toEqual([true, true])
    expect(backend.rows.get(profile)?.details.unit).toBe('imperial')
    expect(backend.rows.get(profile)?.details.goals).toEqual(['race'])
  })
})

describe('weight', () => {
  it('saves a typed weight in the rider’s unit, dated now, in kilograms', async () => {
    await store.load()
    expect(await store.addWeight('158,7', 'imperial')).toBe(true)
    const entry = backend.rows.get(profile)?.details.weights[0]
    expect(entry?.id).toBe('id-1')
    expect(entry?.date).toBe('2026-10-30T10:00:00.000000Z')
    expect(entry?.kilograms).toBe(71.985)
  })

  it('refuses what isn’t a plausible weight with the app’s words, and sends nothing', async () => {
    await store.load()
    expect(await store.addWeight('abc', 'metric')).toBe(false)
    expect(store.getState().error).toBe("That weight doesn't look right.")
    expect(store.getState().source).toBe('weight')
    expect(await store.addWeight('5', 'metric')).toBe(false)
    expect(backend.calls.filter((call) => call.startsWith('pushDetails'))).toEqual([])
  })

  it('removes a wrong entry, merging with a phone that logged another', async () => {
    const mine = newWeightEntry(70, '2026-10-01T08:00:00.000000Z', 'old')
    backend.rows.set(profile, { revision: 1, details: withWeight(emptyDetails, mine) })
    await store.load()
    backend.beforePush = () => {
      backend.beforePush = null
      backend.writeElsewhere(profile, withWeight(withWeight(emptyDetails, mine), newWeightEntry(72, '2026-10-02T08:00:00.000000Z', 'phone')))
    }
    expect(await store.removeWeight('old')).toBe(true)
    expect(backend.rows.get(profile)?.details.weights.map((entry) => entry.id)).toEqual(['phone'])
  })
})

describe('FTP', () => {
  it('adds a dated entry through the same table the phone uses and reloads the history', async () => {
    await store.load()
    expect(await store.addFtp('250')).toBe(true)
    expect(backend.ftp.get(profile)).toEqual([{ id: 'id-1', date: '2026-10-30T10:00:00.000000Z', watts: 250 }])
    expect(store.getState().ftp).toHaveLength(1)
  })

  it('refuses a placeholder or a typo before anything is sent', async () => {
    await store.load()
    for (const typed of ['49', '2001', '', 'abc', '25.5']) {
      expect(await store.addFtp(typed)).toBe(false)
      expect(store.getState().error).toBe('An FTP has to be between 50 and 2000 W.')
    }
    expect(backend.calls.filter((call) => call.startsWith('addFtp'))).toEqual([])
  })

  it('keeps history it could not save out of the list and says why', async () => {
    await store.load()
    backend.failNext.set('addFtp', new ProfileBackendError('network'))
    expect(await store.addFtp('250')).toBe(false)
    expect(store.getState().ftp).toEqual([])
    expect(store.getState().error).toBe("openHammy can't be reached. Check your connection.")
  })

  it('keeps an accepted FTP once it is saved, even when reloading the history fails', async () => {
    await store.load()
    backend.failNext.set('fetchFtp', new ProfileBackendError('network'))
    const entry = await store.addAcceptedFtp(240, new Date(Date.UTC(2026, 9, 30, 9)), '00000000-0000-4000-8000-000000000001')
    expect(backend.ftp.get(profile)).toEqual([entry])
    expect(store.getState()).toMatchObject({ saving: false, error: null, ftp: [entry] })
  })
})
