import type { IntervalsStatus, IntervalsUpload, PlanSyncSkip } from '@openhammy/domain'

/** What a failed call carries: a machine-readable code, never anything the rider typed. */
export class IntervalsBackendError extends Error {
  readonly code: string

  constructor(code: string) {
    super(code)
    this.name = 'IntervalsBackendError'
    this.code = code
  }
}

/**
 * Everything the screens need from the server about intervals.icu, so they can be tested without a network.
 * The browser never talks to intervals.icu: the rider's API key goes to the server once, and the server
 * holds it and never sends it back. The app runs on `HttpIntervals`; `FakeIntervals` is for tests.
 */
export interface IntervalsBackend {
  /** One rider's standing. */
  status(profileId: string): Promise<IntervalsStatus>
  /** Checks the rider's own API key at intervals.icu and keeps it on the server. */
  connect(profileId: string, apiKey: string): Promise<IntervalsStatus>
  /** Deletes the rider's key and receipts from the server. */
  disconnect(profileId: string): Promise<IntervalsStatus>
  /** Where each of the rider's rides stands with intervals.icu; a ride that is not listed was never sent. */
  uploads(profileId: string): Promise<IntervalsUpload[]>
  /** Upload to intervals.icu, or Retry. */
  uploadRide(profileId: string, rideId: string): Promise<IntervalsUpload>
  /** The planned workouts that did not cross between openHammy's Plan and the rider's calendar, with the reason. */
  notSynced(profileId: string): Promise<PlanSyncSkip[]>
  /** The Plan was opened: the server looks at the calendar now, not at its next turn. */
  syncPlan(profileId: string): Promise<void>
}
