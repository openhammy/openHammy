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

/** The rider's answer to one FTP test ride's suggestion, as the account holds it (`ftp_test_decisions`). */
export interface DecisionRow {
  readonly rideId: string
  readonly choice: 'accepted' | 'dismissed'
  /** The suggested value the rider saw. */
  readonly watts: number
  readonly decidedAt: Timestamp
  /** The FTP entry an acceptance created; null until it is known. */
  readonly entryId: string | null
}

/** An FTP an AI app suggested for the rider. Nothing changes until the rider accepts it, which is answered like an FTP test's suggestion under this id. */
export interface AiFtpSuggestion {
  readonly id: string
  readonly watts: number
  /** The AI's words for why, as the rider reads them next to the suggestion. */
  readonly reason: string
  readonly createdAt: Timestamp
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

  /** The FTPs an AI app suggested for the rider, answered or not, in no particular order. A server that has none says so with an empty list. */
  fetchAiSuggestions(profileId: string): Promise<AiFtpSuggestion[]>

  /** The rider's answers to FTP test suggestions (`ftp_test_decisions`), in no particular order. */
  fetchDecisions(profileId: string): Promise<DecisionRow[]>
  /**
   * `push_ftp_decision`: the first answer to a test ride wins. Returns the answer the account holds
   * afterwards, which is another device's when it answered first; only a missing entry id is filled in later.
   */
  pushDecision(profileId: string, decision: DecisionRow): Promise<DecisionRow>

  /** The rider's saved rides up to `through` that may still hold heart rate. */
  ridesToStrip(profileId: string, through: Timestamp): Promise<RideToStrip[]>
  downloadSamples(path: string): Promise<Uint8Array>
  /** Stores a samples object under its own name; storing the same name again is a no-op. */
  uploadSamples(path: string, object: Uint8Array): Promise<void>
  /** `erase_ride_heart_rate`: swaps the ride over to the new object and takes the heart rate out of its summary. */
  eraseRideHeartRate(profileId: string, rideId: string, path: string, sha256: string, bytes: number): Promise<void>
}
