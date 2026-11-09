import type { StravaAppStatus, StravaStatus, StravaUpload } from '@openhammy/domain'

/** What a failed call carries: a machine-readable code, never anything the rider typed. */
export class StravaBackendError extends Error {
  readonly code: string

  constructor(code: string) {
    super(code)
    this.name = 'StravaBackendError'
    this.code = code
  }
}

/**
 * Everything the screens need from the server about Strava, so they can be tested without a network. The
 * browser never talks to Strava and never holds a Strava token or the app's secret: the server does all of
 * that. The app runs on `HttpStrava`; `FakeStrava` is for tests.
 */
export interface StravaBackend {
  /** Whether the household has entered its Strava app, and the callback domain Strava has to be told. */
  app(): Promise<StravaAppStatus>
  /** Saves the app's client id and secret on the server. The secret is never read back. */
  saveApp(clientId: string, clientSecret: string): Promise<StravaAppStatus>
  /** Forgets the app's id and secret (not while a rider is connected). */
  removeApp(): Promise<StravaAppStatus>
  /** One rider's standing. */
  status(profileId: string): Promise<StravaStatus>
  /** Starts a sign-in to Strava and returns the address the browser goes to. */
  authorize(profileId: string): Promise<string>
  /** Revokes the rider's authorization at Strava and deletes their tokens and receipts. */
  disconnect(profileId: string): Promise<StravaStatus>
  /** Where each of the rider's rides stands with Strava; a ride that is not listed was never sent. */
  uploads(profileId: string): Promise<StravaUpload[]>
  /** Upload to Strava, or Retry. */
  uploadRide(profileId: string, rideId: string): Promise<StravaUpload>
}
