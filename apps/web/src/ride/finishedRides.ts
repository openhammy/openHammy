import type { StoredRide } from '@openhammy/ride/journal'

/** A ride that has ended, handed over once with the plan entry it was ridden from (when it was). */
export interface FinishedRide {
  /** The rider who rode it: the profile it belongs to on the server. */
  readonly riderId: string
  readonly ride: StoredRide
  readonly planEntryId: string | undefined
}

/**
 * Where a ride goes when it is finished and saved on this device: the one seam between riding and
 * everything that happens to a ride afterwards. The ride itself is already kept in the ride journal in
 * this browser; `add` is told about it, and the app's implementation (`RideUploader`) keeps it in the
 * outbox and uploads it to the server, which is where History reads it from.
 */
export interface FinishedRides {
  add(finished: FinishedRide): void
}

/** Does nothing with a finished ride. For a host that has nowhere to send rides (tests of the ride screens). */
export const noFinishedRides: FinishedRides = { add: () => undefined }
