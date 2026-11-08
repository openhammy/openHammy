import type { AccountIdentity, Rider } from '@openhammy/domain'
import { riderFromRow } from '@openhammy/domain'
import type { Http } from '../http'
import { HttpError } from '../http/client'
import { asBackend } from '../http/errors'
import { type AccountBackend, type AuthEvent, BackendError, type RiderRecord, UNIQUE_VIOLATION } from './backend'

type Listener = (event: AuthEvent, identity: AccountIdentity | null) => void

interface SessionBody {
  readonly household_exists: boolean
  readonly signed_in: boolean
  readonly household: { readonly id: string } | null
}

/**
 * The account port over the openHammy server: the household password and its riders ("profiles").
 * The session is the server's HttpOnly cookie, so the browser never holds a token; this class only
 * tells the account store when it became signed in or out. Whatever the browser had pulled for the
 * previous sign-in is dropped at every change.
 */
export class HttpAccountBackend implements AccountBackend {
  private readonly listeners = new Set<Listener>()

  constructor(private readonly http: Http) {
    // The server says "not signed in" from any call (the session ended on another device, or the server's data was replaced).
    http.client.onSignedOut(() => this.emit('signedOut', null))
  }

  private emit(event: AuthEvent, identity: AccountIdentity | null): void {
    this.http.changes.reset()
    for (const listener of [...this.listeners]) listener(event, identity)
  }

  onAuthChange(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private async session(): Promise<SessionBody> {
    return (await this.http.client.get<SessionBody>('/api/session')).body
  }

  getSession(): Promise<AccountIdentity | null> {
    return asBackend(async () => {
      const session = await this.session()
      return session.signed_in && session.household !== null ? { id: session.household.id } : null
    })
  }

  hasHousehold(): Promise<boolean> {
    return asBackend(async () => (await this.session()).household_exists)
  }

  createHousehold(password: string): Promise<void> {
    return asBackend(async () => {
      const { body } = await this.http.client.request<{ household: { id: string } }>('POST', '/api/auth/household', { password })
      this.emit('signedIn', { id: body.household.id })
    })
  }

  signInWithPassword(password: string): Promise<void> {
    return asBackend(async () => {
      const { body } = await this.http.client.request<{ household: { id: string } }>('POST', '/api/auth/sign-in', { password })
      this.emit('signedIn', { id: body.household.id })
    })
  }

  changePassword(current: string, next: string): Promise<void> {
    return asBackend(async () => {
      await this.http.client.request('POST', '/api/auth/password', { current, next })
    })
  }

  signOut(): Promise<void> {
    return asBackend(async () => {
      try {
        await this.http.client.request('POST', '/api/auth/sign-out')
      } finally {
        this.emit('signedOut', null)
      }
    })
  }

  signOutEverywhere(): Promise<void> {
    return asBackend(async () => {
      await this.http.client.request('POST', '/api/auth/sign-out-everywhere')
      this.emit('signedOut', null)
    })
  }

  fetchRiders(_householdId: string): Promise<Rider[]> {
    return asBackend(async () => {
      const { body } = await this.http.client.get<{ profiles: unknown[] }>('/api/profiles')
      return body.profiles.flatMap((row) => {
        const rider = riderFromRow(row)
        return rider === null ? [] : [rider]
      })
    })
  }

  async saveRider(_householdId: string, rider: RiderRecord): Promise<void> {
    try {
      await this.http.client.request('POST', '/api/profiles', {
        id: rider.id,
        name: rider.name,
        slot: rider.slot,
        created_at: rider.createdAt.toISOString(),
      })
    } catch (error) {
      if (error instanceof HttpError) {
        if (error.code === 'slot_taken') throw new BackendError(UNIQUE_VIOLATION)
        if (error.code === 'profile_changed' || error.code === 'name_taken' || error.code === 'profiles_full' || error.code.startsWith('invalid_')) throw new BackendError('rider_save_failed')
        throw new BackendError(error.code)
      }
      throw error
    }
  }

  async renameRider(riderId: string, name: string): Promise<void> {
    try {
      await this.http.client.request('PATCH', `/api/profiles/${encodeURIComponent(riderId)}`, { name })
    } catch (error) {
      if (error instanceof HttpError && (error.code === 'name_taken' || error.code.startsWith('invalid_'))) throw new BackendError('rider_save_failed')
      throw error instanceof HttpError ? new BackendError(error.code) : error
    }
  }
}
