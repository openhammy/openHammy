import { beforeEach, describe, expect, it } from 'vitest'
import type { Rider } from '@openhammy/domain'
import { inMemoryRiderMemory } from '../riders/memory'
import { AccountStore, activeRider, routeOf } from './accountStore'
import { BackendError, UNIQUE_VIOLATION } from './backend'
import { FakeBackend } from './fakeBackend'

const anna: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }
const ben: Rider = { id: 'rider-b', slot: 2, name: 'Ben' }

let backend: FakeBackend
let memory: ReturnType<typeof inMemoryRiderMemory>
let store: AccountStore
let ids: string[]

function makeStore(): AccountStore {
  return new AccountStore({
    backend,
    memory,
    newId: () => ids.shift() ?? 'generated-id',
    now: () => new Date('2026-10-30T10:00:00Z'),
  })
}

/** Lets the store's background rider load finish. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  backend = new FakeBackend()
  memory = inMemoryRiderMemory()
  ids = ['new-rider']
  store = makeStore()
  backend.password = 'correct horse'
})

describe('starting', () => {
  it('begins on the starting screen, then signed out when there is no session', async () => {
    expect(routeOf(store.getState())).toBe('starting')
    await store.start()
    expect(routeOf(store.getState())).toBe('signedOut')
    expect(store.getState().householdExists).toBe(true)
  })

  it('knows a first run: no household password yet', async () => {
    backend.password = null
    await store.start()
    expect(routeOf(store.getState())).toBe('signedOut')
    expect(store.getState().householdExists).toBe(false)
  })

  it('restores a session after a reload and loads its riders', async () => {
    backend.session = { id: 'household-1' }
    backend.ridersByHousehold.set('household-1', [anna])
    await store.start()
    await settle()
    expect(routeOf(store.getState())).toBe('app')
    expect(activeRider(store.getState())).toEqual(anna)
  })

  it('goes to the sign-in screen when the session cannot be read', async () => {
    backend.getSession = () => Promise.reject(new BackendError('network'))
    await store.start()
    expect(routeOf(store.getState())).toBe('signedOut')
  })

  it('shows the sign-in screen when it cannot tell whether the household exists', async () => {
    backend.failNext.set('hasHousehold', new BackendError('network'))
    await store.start()
    expect(store.getState().householdExists).toBe(true)
  })
})

describe('signing in', () => {
  beforeEach(() => store.start())

  it('signs in with the household password and lands in the app with one rider', async () => {
    backend.ridersByHousehold.set('household-1', [anna])
    expect(await store.signIn('correct horse')).toBe(true)
    await settle()
    expect(backend.calls).toContain('signInWithPassword')
    expect(routeOf(store.getState())).toBe('app')
    expect(store.getState().identity).toEqual({ id: 'household-1' })
  })

  it('checks that there is a password before sending anything', async () => {
    expect(await store.signIn('')).toBe(false)
    expect(store.getState().error).toBe('Enter the household password.')
    expect(backend.calls).not.toContain('signInWithPassword')
  })

  it('says the password is wrong without repeating anything the rider typed', async () => {
    expect(await store.signIn('wrong password')).toBe(false)
    expect(store.getState().error).toBe("That isn't the household password.")
    expect(store.getState().busy).toBe(false)
    expect(routeOf(store.getState())).toBe('signedOut')
  })

  it('explains a rate limit and a lost connection', async () => {
    backend.failNext.set('signInWithPassword', new BackendError('over_request_rate_limit'))
    await store.signIn('correct horse')
    expect(store.getState().error).toBe('Too many attempts. Wait a minute and try again.')
    backend.failNext.set('signInWithPassword', new BackendError('network'))
    await store.signIn('correct horse')
    expect(store.getState().error).toBe("openHammy can't be reached. Check your connection.")
  })
})

describe('creating the household password', () => {
  beforeEach(() => {
    backend.password = null
    return store.start()
  })

  it('refuses a short password locally', async () => {
    expect(await store.createHousehold('short', 'short')).toBe(false)
    expect(store.getState().error).toBe('Use a password of at least 8 characters.')
    expect(backend.calls).not.toContain('createHousehold')
  })

  it('refuses two different passwords locally', async () => {
    expect(await store.createHousehold('correct horse', 'correct hose')).toBe(false)
    expect(store.getState().error).toBe("The two passwords aren't the same.")
    expect(backend.calls).not.toContain('createHousehold')
  })

  it('sets the password, signs in and asks for the first rider', async () => {
    expect(await store.createHousehold('correct horse', 'correct horse')).toBe(true)
    await settle()
    expect(backend.password).toBe('correct horse')
    expect(store.getState().householdExists).toBe(true)
    expect(routeOf(store.getState())).toBe('createRider')
  })

  it('says so when another device created the household first', async () => {
    backend.password = 'already set'
    expect(await store.createHousehold('correct horse', 'correct horse')).toBe(false)
    expect(store.getState().error).toBe('This household already has a password. Sign in instead.')
    expect(backend.password).toBe('already set')
  })
})

describe('riders', () => {
  beforeEach(() => store.start())

  async function signIn(): Promise<void> {
    await store.signIn('correct horse')
    await settle()
  }

  it('creates the first rider in slot 1 with the app’s name rules, and remembers them', async () => {
    await signIn()
    expect(routeOf(store.getState())).toBe('createRider')

    expect(await store.createFirstRider('   ')).toBe(false)
    expect(store.getState().error).toBe('A rider needs a name.')
    expect(await store.createFirstRider('x'.repeat(41))).toBe(false)
    expect(store.getState().error).toContain('at most 40 characters')
    expect(backend.saved).toEqual([])

    expect(await store.createFirstRider('  Anna  ')).toBe(true)
    expect(backend.saved).toEqual([
      { id: 'new-rider', slot: 1, name: 'Anna', createdAt: new Date('2026-10-30T10:00:00Z') },
    ])
    expect(routeOf(store.getState())).toBe('app')
    expect(activeRider(store.getState())).toEqual({ id: 'new-rider', slot: 1, name: 'Anna' })
    expect(memory.get('household-1')).toBe('new-rider')
  })

  it('starts again from what the account has when another device took the slot first', async () => {
    await signIn()
    backend.failNext.set('saveRider', new BackendError(UNIQUE_VIOLATION))
    backend.ridersByHousehold.set('household-1', [anna, ben])
    expect(await store.createFirstRider('Cleo')).toBe(false)
    await settle()
    expect(store.getState().error).toBeNull()
    expect(routeOf(store.getState())).toBe('chooseRider')
  })

  it('says so when the rider cannot be saved', async () => {
    await signIn()
    backend.failNext.set('saveRider', new BackendError('rider_save_failed'))
    expect(await store.createFirstRider('Anna')).toBe(false)
    expect(store.getState().error).toBe("openHammy couldn't save the rider. Try again.")
    expect(routeOf(store.getState())).toBe('createRider')
  })

  it('saves the rider on a retry after the first save was written but its answer was lost', async () => {
    let minute = 0
    store = new AccountStore({
      backend,
      memory,
      newId: () => ids.shift() ?? 'generated-id',
      now: () => new Date(Date.UTC(2026, 9, 30, 10, minute++)),
    })
    await store.start()
    await signIn()
    backend.loseNextResponse.set('saveRider', new BackendError('rider_save_failed'))
    expect(await store.createFirstRider('Anna')).toBe(false)
    expect(store.getState().error).toBe("openHammy couldn't save the rider. Try again.")

    expect(await store.createFirstRider('Anne')).toBe(true)
    expect(store.getState().error).toBeNull()
    expect(routeOf(store.getState())).toBe('app')
    expect(backend.ridersByHousehold.get('household-1')).toEqual([{ id: 'new-rider', slot: 1, name: 'Anne' }])
    expect(activeRider(store.getState())).toEqual({ id: 'new-rider', slot: 1, name: 'Anne' })
  })

  it('asks "Who’s riding?" after sign-in when there are two riders', async () => {
    backend.ridersByHousehold.set('household-1', [anna, ben])
    await signIn()
    expect(routeOf(store.getState())).toBe('chooseRider')
    expect(store.getState().riders).toEqual([anna, ben])

    store.chooseRider('rider-b')
    expect(routeOf(store.getState())).toBe('app')
    expect(activeRider(store.getState())).toEqual(ben)
    expect(memory.get('household-1')).toBe('rider-b')
  })

  it('asks again after a fresh sign-in but preselects the remembered rider', async () => {
    backend.ridersByHousehold.set('household-1', [anna, ben])
    memory.set('household-1', 'rider-b')
    await signIn()
    expect(routeOf(store.getState())).toBe('chooseRider')
    expect(store.getState().preselectedRiderId).toBe('rider-b')
  })

  it('skips the question when a restored session has a remembered rider', async () => {
    backend.ridersByHousehold.set('household-1', [anna, ben])
    backend.session = { id: 'household-1' }
    memory.set('household-1', 'rider-b')
    const restored = makeStore()
    await restored.start()
    await settle()
    expect(routeOf(restored.getState())).toBe('app')
    expect(activeRider(restored.getState())).toEqual(ben)
  })

  it('remembers the choice per account', async () => {
    backend.ridersByHousehold.set('household-1', [anna, ben])
    await signIn()
    store.chooseRider('rider-a')
    expect(memory.get('household-1')).toBe('rider-a')
    expect(memory.get('household-2')).toBeNull()
  })

  it('ignores a rider that is not on the account', async () => {
    backend.ridersByHousehold.set('household-1', [anna])
    await signIn()
    store.chooseRider('someone-else')
    expect(activeRider(store.getState())).toEqual(anna)
  })

  it('switches rider from the shell, only when there are two', async () => {
    backend.ridersByHousehold.set('household-1', [anna])
    await signIn()
    store.requestSwitch()
    expect(store.getState().switching).toBe(false)

    store.chooseRider('rider-a')
    backend.ridersByHousehold.set('household-1', [anna, ben])
    await store.loadRiders()
    await settle()
    store.chooseRider('rider-a')
    store.requestSwitch()
    expect(store.getState().switching).toBe(true)
    expect(store.getState().preselectedRiderId).toBe('rider-a')
    store.cancelSwitch()
    expect(store.getState().switching).toBe(false)
    store.requestSwitch()
    store.chooseRider('rider-b')
    expect(store.getState().switching).toBe(false)
    expect(activeRider(store.getState())).toEqual(ben)
  })

  it('offers a retry when the riders cannot be loaded', async () => {
    backend.failNext.set('fetchRiders', new BackendError('riders_failed'))
    backend.ridersByHousehold.set('household-1', [anna])
    await signIn()
    expect(routeOf(store.getState())).toBe('ridersFailed')
    expect(store.getState().error).toBe("openHammy couldn't load your riders. Try again.")
    await store.retryRiders()
    expect(routeOf(store.getState())).toBe('app')
  })

  it('drops riders that arrive after the rider signed out', async () => {
    let release = (): void => {}
    backend.holdRiders = new Promise<void>((resolve) => {
      release = resolve
    })
    backend.ridersByHousehold.set('household-1', [anna])
    await store.signIn('correct horse')
    await settle()
    expect(routeOf(store.getState())).toBe('loadingRiders')
    await store.signOut()
    release()
    await settle()
    expect(routeOf(store.getState())).toBe('signedOut')
    expect(store.getState().riders).toEqual([])
  })
})

describe('signing out', () => {
  it('returns to the sign-in screen and forgets the account', async () => {
    backend.ridersByHousehold.set('household-1', [anna])
    await store.start()
    await store.signIn('correct horse')
    await settle()
    await store.signOut()
    expect(routeOf(store.getState())).toBe('signedOut')
    expect(store.getState().identity).toBeNull()
    expect(store.getState().riders).toEqual([])
    expect(backend.session).toBeNull()
  })

  it('leaves the screen even when the server cannot be reached', async () => {
    backend.ridersByHousehold.set('household-1', [anna])
    await store.start()
    await store.signIn('correct horse')
    await settle()
    backend.failNext.set('signOut', new BackendError('network'))
    await store.signOut()
    expect(routeOf(store.getState())).toBe('signedOut')
  })

  it('does not reload riders when the same account signs in again, as on a token refresh', async () => {
    backend.ridersByHousehold.set('household-1', [anna])
    await store.start()
    await store.signIn('correct horse')
    await settle()
    const loads = backend.calls.filter((call) => call.startsWith('fetchRiders')).length
    backend.emit('signedIn', { id: 'household-1' })
    await settle()
    expect(backend.calls.filter((call) => call.startsWith('fetchRiders'))).toHaveLength(loads)
  })

  it('tells subscribers about every change', async () => {
    let notified = 0
    const unsubscribe = store.subscribe(() => {
      notified += 1
    })
    await store.start()
    expect(notified).toBeGreaterThan(0)
    unsubscribe()
    const before = notified
    store.clearError()
    await store.signIn('x')
    expect(notified).toBe(before)
  })
})
