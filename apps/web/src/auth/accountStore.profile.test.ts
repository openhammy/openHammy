import { beforeEach, describe, expect, it } from 'vitest'
import type { Rider } from '@openhammy/domain'
import { inMemoryRiderMemory } from '../riders/memory'
import { AccountStore, activeRider, routeOf } from './accountStore'
import { BackendError } from './backend'
import { FakeBackend } from './fakeBackend'

// The account store's Profile actions: renaming, adding the second rider and changing the household password.

const anna: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }
const ben: Rider = { id: 'rider-b', slot: 2, name: 'Ben' }

let backend: FakeBackend
let memory: ReturnType<typeof inMemoryRiderMemory>
let store: AccountStore
let ids: string[]

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

async function signedIn(riders: Rider[]): Promise<void> {
  backend.session = { id: 'household-1' }
  backend.password = 'correct horse'
  backend.ridersByHousehold.set('household-1', riders)
  await store.start()
  await settle()
}

beforeEach(() => {
  backend = new FakeBackend()
  memory = inMemoryRiderMemory()
  ids = ['new-rider']
  store = new AccountStore({ backend, memory, newId: () => ids.shift() ?? 'generated', now: () => new Date('2026-10-30T10:00:00Z') })
})

describe('renaming a rider', () => {
  it('sends only the new name and shows it at once', async () => {
    await signedIn([anna, ben])
    expect(await store.renameRider('rider-a', '  Anne  ')).toBe(true)
    expect(backend.calls).toContain('renameRider rider-a')
    expect(store.getState().riders.map((rider) => rider.name)).toEqual(['Anne', 'Ben'])
    expect(backend.ridersByHousehold.get('household-1')?.[0]?.name).toBe('Anne')
    expect(store.getState().error).toBeNull()
  })

  it('applies the app’s name rules: not blank, not too long, not another rider’s name', async () => {
    await signedIn([anna, ben])
    expect(await store.renameRider('rider-a', '   ')).toBe(false)
    expect(store.getState().error).toBe('A rider needs a name.')
    expect(await store.renameRider('rider-a', 'x'.repeat(41))).toBe(false)
    expect(store.getState().error).toMatch(/at most 40 characters/u)
    expect(await store.renameRider('rider-a', 'BÉN')).toBe(false)
    expect(store.getState().error).toBe('Another rider already has that name.')
    expect(backend.calls.filter((call) => call.startsWith('renameRider'))).toEqual([])
  })

  it('lets a rider keep their own name, changing case or accents', async () => {
    await signedIn([anna])
    expect(await store.renameRider('rider-a', 'ANNA')).toBe(true)
    expect(store.getState().riders[0]?.name).toBe('ANNA')
  })

  it('keeps the old name when the server refuses', async () => {
    await signedIn([anna])
    backend.failNext.set('renameRider', new BackendError('network'))
    expect(await store.renameRider('rider-a', 'Anne')).toBe(false)
    expect(store.getState().riders[0]?.name).toBe('Anna')
    expect(store.getState().error).toBe("openHammy can't be reached. Check your connection.")
  })
})

describe('adding a rider', () => {
  it('takes the free slot and leaves who is riding as it was', async () => {
    await signedIn([anna])
    expect(activeRider(store.getState())).toEqual(anna)
    const added = await store.addRider('Ben')
    expect(added).toEqual({ id: 'new-rider', slot: 2, name: 'Ben' })
    expect(store.getState().riders.map((rider) => rider.name)).toEqual(['Anna', 'Ben'])
    expect(activeRider(store.getState())).toEqual(anna)
    expect(memory.get('household-1')).toBe('rider-a')
    expect(backend.saved.at(-1)?.slot).toBe(2)
  })

  it('refuses a ninth rider', async () => {
    await signedIn(([1, 2, 3, 4, 5, 6, 7, 8] as const).map((slot) => ({ id: `rider-${slot}`, slot, name: `Rider ${slot}` })))
    expect(await store.addRider('Cleo')).toBeNull()
    expect(store.getState().error).toBe('A household has room for 8 riders, and all are in use.')
    expect(backend.saved).toEqual([])
  })

  it('names the reason when the name is taken', async () => {
    await signedIn([anna])
    expect(await store.addRider('anna')).toBeNull()
    expect(store.getState().error).toBe('Another rider already has that name.')
    expect(await store.addRider(' ')).toBeNull()
    expect(store.getState().error).toBe('A rider needs a name.')
  })

  it('does not add a second rider when a retry follows a lost reply', async () => {
    await signedIn([anna])
    backend.loseNextResponse.set('saveRider', new BackendError('network'))
    expect(await store.addRider('Ben')).toBeNull()
    ids.push('another-id')
    const retry = await store.addRider('Ben')
    expect(retry?.id).toBe('new-rider')
    expect(backend.saved).toHaveLength(1)
  })
})

describe('changing the household password', () => {
  it('checks the current password, then sets the new one', async () => {
    await signedIn([anna])
    expect(await store.changePassword('correct horse', 'a different horse')).toBe(true)
    expect(backend.password).toBe('a different horse')
    expect(store.getState().error).toBeNull()
    // Still signed in.
    expect(routeOf(store.getState())).toBe('app')
  })

  it('refuses a wrong current password without changing anything, and says so', async () => {
    await signedIn([anna])
    expect(await store.changePassword('not it', 'a different horse')).toBe(false)
    expect(store.getState().error).toBe("That isn't the current household password.")
    expect(backend.password).toBe('correct horse')
  })

  it('applies the new-password rules and refuses the same one', async () => {
    await signedIn([anna])
    expect(await store.changePassword('correct horse', 'short')).toBe(false)
    expect(store.getState().error).toMatch(/at least 8 characters/iu)
    expect(await store.changePassword('correct horse', 'correct horse')).toBe(false)
    expect(store.getState().error).toBe('Choose a password different from the current one.')
    expect(backend.calls).not.toContain('changePassword')
  })
})
