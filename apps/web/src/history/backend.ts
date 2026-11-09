import type { RideDetail, RideListItem } from '@openhammy/domain/rideRows'

/** The rider's answer to an FTP test ride's suggestion (`ftp_test_decisions`). */
export interface FtpTestDecision {
  readonly choice: 'accepted' | 'dismissed'
  readonly watts: number
  readonly decidedAt: Date
}

export interface RideList {
  readonly rides: readonly RideListItem[]
  /** Rows written by a newer version of openHammy, which History skips. */
  readonly unreadable: number
  /** Rides finished on this device that the server doesn't have yet (they upload when it answers). */
  readonly waiting: number
}

/**
 * Everything History and the ride page need from the server, so they can be tested without a network.
 * A delete writes a tombstone, so the ride disappears on the rider's other devices too. The app
 * runs on `HttpHistory`; `FakeHistory` is for tests.
 */
export interface HistoryBackend {
  /** Every live ride of the profile, newest first. */
  listRides(profileId: string): Promise<RideList>
  /** One ride with its interval results and events; null when it is not there (deleted, here or on another device). */
  loadRide(profileId: string, rideId: string): Promise<RideDetail | null>
  /** The samples object's bytes. */
  downloadSamples(path: string): Promise<Uint8Array>
  /** The answer recorded for a test ride, or null. */
  ftpTestDecision(profileId: string, rideId: string): Promise<FtpTestDecision | null>
  /** Deletes the ride through the tombstone path the app uses, so it disappears on the rider's other devices. */
  deleteRide(profileId: string, rideId: string): Promise<void>
}
