import type { AccountIdentity, Rider } from '@openhammy/domain'
import { type AccountBackend, type AuthEvent, BackendError, type RiderRecord } from './backend'

type Listener = (event: AuthEvent, identity: AccountIdentity | null) => void

/**
 * An in-memory backend: one household with one password, its riders, a session and a log of what was
 * called. The tests use it: nothing survives, and the household password is whatever
 * the first visitor typed.
 */
export class FakeBackend implements AccountBackend {
  session: AccountIdentity | null = null
  /** The household's id, which the riders belong to. */
  readonly householdId = 'household-1'
  /** The household password; null until the first-run screen sets it. */
  password: string | null = null
  ridersByHousehold = new Map<string, Rider[]>()
  calls: string[] = []
  failNext = new Map<string, BackendError>()
  /** Resolved by tests to hold `fetchRiders` open. */
  holdRiders: Promise<void> | null = null
  saved: RiderRecord[] = []
  /** Calls that commit, then fail as if the response was lost on the way back. */
  loseNextResponse = new Map<string, BackendError>()
  private listeners = new Set<Listener>()

  private record(call: string): void {
    this.calls.push(call)
    const error = this.failNext.get(call.split(' ')[0] ?? call)
    if (error) {
      this.failNext.delete(call.split(' ')[0] ?? call)
      throw error
    }
  }

  emit(event: AuthEvent, identity: AccountIdentity | null): void {
    for (const listener of this.listeners) listener(event, identity)
  }

  private signIn(): void {
    this.session = { id: this.householdId }
    this.emit('signedIn', this.session)
  }

  getSession(): Promise<AccountIdentity | null> {
    return Promise.resolve(this.session)
  }

  onAuthChange(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  hasHousehold(): Promise<boolean> {
    this.record('hasHousehold')
    return Promise.resolve(this.password !== null)
  }

  createHousehold(password: string): Promise<void> {
    this.record('createHousehold')
    if (this.password !== null) return Promise.reject(new BackendError('household_exists'))
    this.password = password
    this.signIn()
    return Promise.resolve()
  }

  signInWithPassword(password: string): Promise<void> {
    this.record('signInWithPassword')
    if (this.password === null || this.password !== password) return Promise.reject(new BackendError('invalid_credentials'))
    this.signIn()
    return Promise.resolve()
  }

  changePassword(current: string, next: string): Promise<void> {
    this.record('changePassword')
    if (this.session === null) return Promise.reject(new BackendError('not_signed_in'))
    if (this.password !== current) return Promise.reject(new BackendError('wrong_current_password'))
    this.password = next
    return Promise.resolve()
  }

  renameRider(riderId: string, name: string): Promise<void> {
    this.record(`renameRider ${riderId}`)
    for (const [household, riders] of this.ridersByHousehold) {
      this.ridersByHousehold.set(
        household,
        riders.map((rider) => (rider.id === riderId ? { ...rider, name } : rider)),
      )
    }
    return Promise.resolve()
  }

  signOut(): Promise<void> {
    this.record('signOut')
    this.session = null
    this.emit('signedOut', null)
    return Promise.resolve()
  }

  signOutEverywhere(): Promise<void> {
    this.record('signOutEverywhere')
    this.session = null
    this.emit('signedOut', null)
    return Promise.resolve()
  }

  async fetchRiders(householdId: string): Promise<Rider[]> {
    this.record(`fetchRiders ${householdId}`)
    if (this.holdRiders) await this.holdRiders
    return [...(this.ridersByHousehold.get(householdId) ?? [])]
  }

  saveRider(householdId: string, rider: RiderRecord): Promise<void> {
    this.record(`saveRider ${householdId}`)
    const existing = this.saved.findIndex((saved) => saved.id === rider.id)
    const riders = (this.ridersByHousehold.get(householdId) ?? []).filter((saved) => saved.id !== rider.id)
    if (existing >= 0) {
      // Like the server's guard: a retry may rename the rider but never move or re-date it.
      const before = this.saved[existing]
      if (before?.slot !== rider.slot || before.createdAt.getTime() !== rider.createdAt.getTime()) {
        return Promise.reject(new BackendError('rider_save_failed'))
      }
      this.saved[existing] = rider
    } else {
      this.saved.push(rider)
    }
    riders.push({ id: rider.id, slot: rider.slot, name: rider.name })
    this.ridersByHousehold.set(householdId, riders)
    const lost = this.loseNextResponse.get('saveRider')
    if (lost) {
      this.loseNextResponse.delete('saveRider')
      return Promise.reject(lost)
    }
    return Promise.resolve()
  }
}
