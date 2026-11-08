import {
  type AccountIdentity,
  type Rider,
  checkedName,
  newRider,
  requirePassword,
  selectRider,
  validateNewPassword,
} from '@openhammy/domain'
import { type RiderMemory } from '../riders/memory'
import { type AccountBackend, BackendError, UNIQUE_VIOLATION } from './backend'
import { describeError } from './errors'

export type RidersStatus = 'idle' | 'loading' | 'failed' | 'loaded'

export interface AccountState {
  readonly status: 'starting' | 'signedOut' | 'signedIn'
  readonly identity: AccountIdentity | null
  /** Whether the household password exists yet. False on first run (the screen asks to create it); null until known. */
  readonly householdExists: boolean | null
  readonly ridersStatus: RidersStatus
  readonly riders: readonly Rider[]
  readonly activeRiderId: string | null
  /** The rider chosen last in this browser, preselected on "Who's riding?". */
  readonly preselectedRiderId: string | null
  /** "Who's riding?" was opened from the shell to switch rider. */
  readonly switching: boolean
  readonly busy: boolean
  readonly error: string | null
}

/** Which screen the account is on. */
export type Route =
  | 'starting'
  | 'signedOut'
  | 'loadingRiders'
  | 'ridersFailed'
  | 'createRider'
  | 'chooseRider'
  | 'app'

export function routeOf(state: AccountState): Route {
  if (state.status === 'starting') return 'starting'
  if (state.status === 'signedOut') return 'signedOut'
  switch (state.ridersStatus) {
    case 'idle':
    case 'loading':
      return 'loadingRiders'
    case 'failed':
      return 'ridersFailed'
    case 'loaded':
      if (state.activeRiderId === null) return state.riders.length === 0 ? 'createRider' : 'chooseRider'
      return 'app'
  }
}

export function activeRider(state: AccountState): Rider | null {
  return state.riders.find((rider) => rider.id === state.activeRiderId) ?? null
}

export interface AccountStoreDeps {
  readonly backend: AccountBackend
  readonly memory: RiderMemory
  readonly newId?: () => string
  readonly now?: () => Date
}

const signedOutState: AccountState = {
  status: 'signedOut',
  identity: null,
  householdExists: null,
  ridersStatus: 'idle',
  riders: [],
  activeRiderId: null,
  preselectedRiderId: null,
  switching: false,
  busy: false,
  error: null,
}

/**
 * The signed-in household and its riders, in one place the screens read from. It owns the session
 * (through the backend), loads the account's riders after sign-in the way the app does, and
 * remembers which rider is riding in this browser. Screens call its methods and render its state.
 */
export class AccountStore {
  private state: AccountState = { ...signedOutState, status: 'starting' }
  private readonly listeners = new Set<() => void>()
  private readonly backend: AccountBackend
  private readonly memory: RiderMemory
  private readonly newId: () => string
  private readonly now: () => Date
  private stopListening: (() => void) | null = null
  /** The next rider load follows a fresh sign-in, so two riders are asked "Who's riding?". */
  private freshSignIn = false
  /** The id and creation time of the rider being created, kept across retries so a repeated save is the same row, not a second rider. */
  private pendingRider: { id: string; createdAt: Date } | null = null

  constructor(deps: AccountStoreDeps) {
    this.backend = deps.backend
    this.memory = deps.memory
    this.newId = deps.newId ?? (() => crypto.randomUUID())
    this.now = deps.now ?? (() => new Date())
  }

  // MARK: Subscription (for useSyncExternalStore)

  getState = (): AccountState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private set(patch: Partial<AccountState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of [...this.listeners]) listener()
  }

  // MARK: Session

  /** Restores the session and starts following sign-in and sign-out. Safe to call once. */
  async start(): Promise<void> {
    this.stopListening ??= this.backend.onAuthChange((event, identity) => {
      if (event === 'signedIn' && identity) this.adopt(identity)
      else if (event === 'signedOut') this.dropSession()
    })
    try {
      const identity = await this.backend.getSession()
      if (this.state.status !== 'starting') return
      if (identity) this.adopt(identity)
      else this.set({ ...signedOutState, householdExists: await this.householdExists() })
    } catch {
      if (this.state.status === 'starting') this.set({ ...signedOutState })
    }
  }

  /** Whether the household has a password; when that can't be read, the sign-in screen (the one that can say why) is the safer guess. */
  private async householdExists(): Promise<boolean> {
    try {
      return await this.backend.hasHousehold()
    } catch {
      return true
    }
  }

  stop(): void {
    this.stopListening?.()
    this.stopListening = null
  }

  private adopt(identity: AccountIdentity): void {
    // The same account again (a refreshed token, the tab coming back): nothing changes.
    if (this.state.identity?.id === identity.id && this.state.status === 'signedIn') return
    this.set({ status: 'signedIn', identity, ridersStatus: 'idle', riders: [], activeRiderId: null })
    void this.loadRiders()
  }

  private dropSession(): void {
    this.freshSignIn = false
    this.pendingRider = null
    this.set({ ...signedOutState, householdExists: this.state.householdExists, error: this.state.error })
  }

  // MARK: The household password

  /** First run: sets the household password (typed twice) and signs in. */
  async createHousehold(password: string, again: string): Promise<boolean> {
    const created = await this.perform(async () => {
      validateNewPassword(password)
      if (password !== again) throw new BackendError('passwords_differ')
      this.freshSignIn = true
      await this.backend.createHousehold(password)
      this.set({ householdExists: true })
      return true
    })
    return created === true
  }

  async signIn(password: string): Promise<boolean> {
    const signedIn = await this.perform(async () => {
      requirePassword(password)
      this.freshSignIn = true
      await this.backend.signInWithPassword(password)
      return true
    })
    return signedIn === true
  }

  async signOut(): Promise<void> {
    await this.perform(async () => {
      await this.backend.signOut()
      return true
    })
    // Signing out only ends this browser's session; if the call failed the rider still leaves this screen.
    this.dropSession()
  }

  /** Ends every browser's sign-in, this one included. */
  async signOutEverywhere(): Promise<boolean> {
    const ended = await this.perform(async () => {
      await this.backend.signOutEverywhere()
      return true
    })
    if (ended === true) this.dropSession()
    return ended === true
  }

  /** Sets a new household password; the server checks the current one. */
  async changePassword(current: string, next: string): Promise<boolean> {
    const changed = await this.perform(async () => {
      if (this.state.identity === null) throw new BackendError('not_signed_in')
      requirePassword(current)
      validateNewPassword(next)
      if (current === next) throw new BackendError('same_password')
      await this.backend.changePassword(current, next)
      return true
    })
    return changed === true
  }

  clearError(): void {
    if (this.state.error !== null) this.set({ error: null })
  }

  // MARK: Riders

  /** Loads the household's riders and decides which screen follows. */
  async loadRiders(): Promise<void> {
    const identity = this.state.identity
    if (!identity) return
    const askWithTwo = this.freshSignIn
    this.freshSignIn = false
    this.set({ ridersStatus: 'loading', error: null })
    let riders: Rider[]
    try {
      riders = await this.backend.fetchRiders(identity.id)
    } catch (error) {
      if (this.state.identity?.id !== identity.id) return
      this.set({ ridersStatus: 'failed', error: describeError(error) })
      return
    }
    // The rider signed out, or into another account, while the riders were loading.
    if (this.state.identity?.id !== identity.id) return
    this.applySelection(identity.id, riders, askWithTwo)
  }

  private applySelection(accountId: string, riders: readonly Rider[], askWithTwo: boolean): void {
    const selection = selectRider(riders, this.memory.get(accountId), askWithTwo)
    switch (selection.kind) {
      case 'createFirst':
        this.set({ ridersStatus: 'loaded', riders: [], activeRiderId: null, preselectedRiderId: null, switching: false })
        break
      case 'choose':
        this.set({
          ridersStatus: 'loaded',
          riders: selection.riders,
          activeRiderId: null,
          preselectedRiderId: selection.preselected,
          switching: false,
        })
        break
      case 'ready':
        this.memory.set(accountId, selection.active.id)
        this.set({
          ridersStatus: 'loaded',
          riders: selection.riders,
          activeRiderId: selection.active.id,
          preselectedRiderId: null,
          switching: false,
        })
        break
    }
  }

  retryRiders(): Promise<void> {
    return this.loadRiders()
  }

  /** Creates the household's first rider, in the free slot, with the app's name rules. */
  async createFirstRider(name: string): Promise<boolean> {
    return (await this.createRider(name, true)) !== null
  }

  /** Adds a rider in the free slot without switching to them (the app's Add Rider); null when it was refused or failed, with the reason in `error`. */
  addRider(name: string): Promise<Rider | null> {
    return this.createRider(name, false)
  }

  private async createRider(name: string, activate: boolean): Promise<Rider | null> {
    const identity = this.state.identity
    if (!identity) return null
    return this.perform(async () => {
      this.pendingRider ??= { id: this.newId(), createdAt: this.now() }
      const rider = newRider(name, this.state.riders, this.pendingRider.id)
      try {
        await this.backend.saveRider(identity.id, { ...rider, createdAt: this.pendingRider.createdAt })
      } catch (error) {
        if (error instanceof BackendError && error.code === UNIQUE_VIOLATION) {
          // Another device added a rider while this form was open: start from what the household has now.
          await this.loadRiders()
          return null
        }
        throw error
      }
      if (this.state.identity?.id !== identity.id) return null
      this.pendingRider = null
      if (activate) {
        this.memory.set(identity.id, rider.id)
        this.set({
          riders: [...this.state.riders, rider],
          activeRiderId: rider.id,
          preselectedRiderId: null,
          switching: false,
        })
      } else {
        this.set({ riders: [...this.state.riders, rider] })
      }
      return rider
    })
  }

  /** Renames a rider with the app's name rules (1 to 40 characters, not another rider's name). */
  async renameRider(riderId: string, name: string): Promise<boolean> {
    const renamed = await this.perform(async () => {
      const valid = checkedName(name, this.state.riders, riderId)
      const rider = this.state.riders.find((item) => item.id === riderId)
      if (rider === undefined) return false
      if (valid !== rider.name) await this.backend.renameRider(riderId, valid)
      this.set({ riders: this.state.riders.map((item) => (item.id === riderId ? { ...item, name: valid } : item)) })
      return true
    })
    return renamed === true
  }

  /** Makes `riderId` the rider riding now and remembers it in this browser. */
  chooseRider(riderId: string): void {
    const identity = this.state.identity
    if (!identity || !this.state.riders.some((rider) => rider.id === riderId)) return
    this.memory.set(identity.id, riderId)
    this.set({ activeRiderId: riderId, preselectedRiderId: null, switching: false })
  }

  /** Opens "Who's riding?" over the app, from the shell. */
  requestSwitch(): void {
    if (this.state.riders.length > 1) this.set({ switching: true, preselectedRiderId: this.state.activeRiderId })
  }

  cancelSwitch(): void {
    this.set({ switching: false })
  }

  // MARK: Plumbing

  /** Runs one household action with the busy flag and the error message handled in one place. */
  private async perform<T>(work: () => Promise<T>): Promise<T | null> {
    this.set({ busy: true, error: null })
    try {
      return await work()
    } catch (error) {
      this.freshSignIn = false
      this.set({ error: describeError(error) })
      return null
    } finally {
      this.set({ busy: false })
    }
  }
}
