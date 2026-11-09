import type { StoredRide } from '@openhammy/ride/journal'

/** A ride that has ended, handed over once with the plan entry it was ridden from (when it was). */
export interface FinishedRide {
  readonly ride: StoredRide
  readonly planEntryId: string | undefined
}

/**
 * Where a ride goes when it is finished and saved on this device: the one seam between riding and
 * everything that happens to a ride afterwards (uploading it, History listing it). The ride itself is
 * already kept in the ride journal in this browser; `add` is told about it. Nothing is sent anywhere:
 * the server has no rides storage yet, so the implementation below only remembers the rides finished in
 * this session. Uploading, the outbox and History's listing of recorded rides replace it.
 */
export interface FinishedRides {
  add(finished: FinishedRide): void
}

/** Remembers the rides finished since the page was opened, for whoever wants to list them. */
export class LocalFinishedRides implements FinishedRides {
  private readonly rides: FinishedRide[] = []
  private readonly listeners = new Set<() => void>()

  add(finished: FinishedRide): void {
    this.rides.push(finished)
    for (const listener of [...this.listeners]) listener()
  }

  /** The rides finished this session, oldest first. */
  list(): readonly FinishedRide[] {
    return this.rides
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}

/** The one the app uses. */
export const finishedRides = new LocalFinishedRides()
