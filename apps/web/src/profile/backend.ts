import type { DetailsRow, FtpEntry, ProfileDetails, Timestamp } from '@openhammy/domain'

/** What a failed call carries: a machine-readable code, never anything the rider typed. */
export class ProfileBackendError extends Error {
  readonly code: string

  constructor(code: string) {
    super(code)
    this.name = 'ProfileBackendError'
    this.code = code
  }
}

export type PushResult =
  /** The details were written; `revision` is the server's new one. */
  | { readonly status: 'ok'; readonly revision: number }
  /** Another device wrote first. Nothing was written; `current` is the server's row to merge with. */
  | { readonly status: 'conflict'; readonly current: DetailsRow }

/** A stored ride whose samples may still carry heart rate. */
export interface RideToStrip {
  readonly id: string
  readonly startedAt: Timestamp
  readonly samplesPath: string
}

/** One row of the account's data as the server holds it, for the export. */
export type ExportRow = Record<string, unknown>

export type ExportTable = 'workouts' | 'plan_entries' | 'rides'

/** Everything Profile needs from the server, so it can be tested without a network. The app runs on `HttpProfileBackend`; `FakeProfileBackend` is for tests. */
export interface ProfileBackend {
  /** The rider's details row, or null when the rider has none yet (the app creates it on first change). */
  fetchDetails(profileId: string): Promise<DetailsRow | null>
  /** `push_profile_details`: a compare-and-set against `baseRevision` (0 when no row has been seen). */
  pushDetails(profileId: string, baseRevision: number, details: ProfileDetails): Promise<PushResult>
  /** The rider's FTP entries (`ftp_entries`), in no particular order. */
  fetchFtp(profileId: string): Promise<FtpEntry[]>
  /** Adds an entry; the same id again is the same entry, not a second one. */
  addFtp(profileId: string, entry: FtpEntry): Promise<void>

  /** The rider's saved rides up to `through` that may still hold heart rate. */
  ridesToStrip(profileId: string, through: Timestamp): Promise<RideToStrip[]>
  downloadSamples(path: string): Promise<Uint8Array>
  /** Stores a samples object under its own name; storing the same name again is a no-op. */
  uploadSamples(path: string, object: Uint8Array): Promise<void>
  /** `erase_ride_heart_rate`: swaps the ride over to the new object and takes the heart rate out of its summary. */
  eraseRideHeartRate(profileId: string, rideId: string, path: string, sha256: string, bytes: number): Promise<void>

  /** The rider's non-deleted rows of `table`, a page at a time (`page` from 0); an empty page ends it. */
  fetchExportPage(table: ExportTable, profileId: string, page: number): Promise<ExportRow[]>
}

export const EXPORT_PAGE_SIZE = 200
