import type { AccountIdentity, Rider, Slot } from '@openhammy/domain'

/** What a failed backend call carries: a machine-readable code, never anything the rider typed. */
export class BackendError extends Error {
  readonly code: string

  constructor(code: string, message = code) {
    super(message)
    this.name = 'BackendError'
    this.code = code
  }
}

/** The code of a write refused because the rider's slot (or id) is already taken, as when another device added a rider first. */
export const UNIQUE_VIOLATION = 'slot_taken'

/** The auth events the account store reacts to. */
export type AuthEvent = 'signedIn' | 'signedOut' | 'other'

export interface RiderRecord {
  readonly id: string
  readonly slot: Slot
  readonly name: string
  readonly createdAt: Date
}

/**
 * Everything the account store needs from the server, so the store can be tested without a network.
 * One household has one login, a password; the riders in it ("profiles") have none of their own.
 * The running app uses `HttpAccountBackend`; the tests use `FakeBackend`.
 */
export interface AccountBackend {
  /** The restored session's household, or null when signed out. */
  getSession(): Promise<AccountIdentity | null>
  /** Listens for sign-in and sign-out; returns the unsubscribe function. */
  onAuthChange(listener: (event: AuthEvent, identity: AccountIdentity | null) => void): () => void
  /** Whether the household password was ever set. False on a server's first run, when nothing else is reachable yet. */
  hasHousehold(): Promise<boolean>
  /** First run: sets the household password and signs in. Refused once a password exists. */
  createHousehold(password: string): Promise<void>
  signInWithPassword(password: string): Promise<void>
  /** Sets a new household password; the server checks `current` first. */
  changePassword(current: string, next: string): Promise<void>
  signOut(): Promise<void>
  /** Ends every browser's sign-in, this one included ("Sign out everywhere"). */
  signOutEverywhere(): Promise<void>
  /** Renames a rider: only the name is sent, so the slot and creation time stay as they are. */
  renameRider(riderId: string, name: string): Promise<void>
  fetchRiders(householdId: string): Promise<Rider[]>
  /** Inserts the rider; a retry with the same id and creation time updates that row (its name) instead of adding a second rider. */
  saveRider(householdId: string, rider: RiderRecord): Promise<void>
}
