import type { StravaAppStatus, StravaStatus, StravaUpload } from '@openhammy/domain'
import { type StravaBackend, StravaBackendError } from './backend'

/**
 * An in-memory server for tests: the household's Strava app, each rider's connection and the uploads. It
 * records what was called and what the browser was asked to send the rider to, and never holds a secret
 * anywhere a screen could read it.
 */
export class FakeStrava implements StravaBackend {
  calls: string[] = []
  clientId: string | null = null
  /** The secret the screens saved; tests look here to be sure it is only ever written. */
  secret: string | null = null
  callbackDomain = 'openhammy.tail1234.ts.net'
  /** Riders connected, by profile id, with their athlete's name. */
  connected = new Map<string, string>()
  /** Riders whose connection Strava ended while rides were waiting. */
  reconnect = new Set<string>()
  uploadsByProfile = new Map<string, StravaUpload[]>()
  failNext = new Map<string, StravaBackendError>()
  /** What `uploadRide` leaves a ride as. */
  uploadResult: Partial<StravaUpload> = { state: 'queued' }

  private record(call: string): void {
    this.calls.push(call)
    const name = call.split(' ')[0] ?? call
    const error = this.failNext.get(name)
    if (error !== undefined) {
      this.failNext.delete(name)
      throw error
    }
  }

  /** A household that already has its app, with `riders` connected. */
  setUp(connected: Record<string, string> = {}): void {
    this.clientId = '123456'
    this.secret = 'f'.repeat(40)
    for (const [profile, name] of Object.entries(connected)) this.connected.set(profile, name)
  }

  private appStatus(): StravaAppStatus {
    return { configured: this.clientId !== null, clientId: this.clientId, callbackDomain: this.callbackDomain, redirectUri: `https://${this.callbackDomain}/strava/callback` }
  }

  private statusOf(profileId: string): StravaStatus {
    const name = this.connected.get(profileId)
    return {
      configured: this.clientId !== null,
      connected: name !== undefined,
      athleteName: name ?? null,
      connectedAt: name === undefined ? null : '2026-11-08T10:00:00.000000Z',
      reconnectNeeded: name === undefined && this.reconnect.has(profileId),
      othersConnected: [...this.connected.keys()].filter((id) => id !== profileId).length,
    }
  }

  app(): Promise<StravaAppStatus> {
    this.record('app')
    return Promise.resolve(this.appStatus())
  }

  saveApp(clientId: string, clientSecret: string): Promise<StravaAppStatus> {
    this.record(`saveApp ${clientId}`)
    if (this.clientId !== null && this.clientId !== clientId && this.connected.size > 0) return Promise.reject(new StravaBackendError('riders_connected'))
    this.clientId = clientId
    this.secret = clientSecret
    return Promise.resolve(this.appStatus())
  }

  removeApp(): Promise<StravaAppStatus> {
    this.record('removeApp')
    if (this.connected.size > 0) return Promise.reject(new StravaBackendError('riders_connected'))
    this.clientId = null
    this.secret = null
    return Promise.resolve(this.appStatus())
  }

  status(profileId: string): Promise<StravaStatus> {
    this.record(`status ${profileId}`)
    return Promise.resolve(this.statusOf(profileId))
  }

  authorize(profileId: string): Promise<string> {
    this.record(`authorize ${profileId}`)
    if (this.clientId === null) return Promise.reject(new StravaBackendError('strava_not_set_up'))
    return Promise.resolve(`https://www.strava.com/oauth/authorize?client_id=${this.clientId}&state=fake-state`)
  }

  disconnect(profileId: string): Promise<StravaStatus> {
    this.record(`disconnect ${profileId}`)
    this.connected.delete(profileId)
    this.reconnect.delete(profileId)
    this.uploadsByProfile.delete(profileId)
    return Promise.resolve(this.statusOf(profileId))
  }

  uploads(profileId: string): Promise<StravaUpload[]> {
    this.record(`uploads ${profileId}`)
    return Promise.resolve([...(this.uploadsByProfile.get(profileId) ?? [])])
  }

  uploadRide(profileId: string, rideId: string): Promise<StravaUpload> {
    this.record(`uploadRide ${profileId} ${rideId}`)
    const upload: StravaUpload = { rideId, state: 'queued', activityId: null, attempts: 0, nextAttemptAt: null, detail: null, ...this.uploadResult }
    this.uploadsByProfile.set(profileId, [...(this.uploadsByProfile.get(profileId) ?? []).filter((candidate) => candidate.rideId !== rideId), upload])
    return Promise.resolve(upload)
  }
}
