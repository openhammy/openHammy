import {
  type DetailsRow,
  type FtpEntry,
  type ProfileDetails,
  type Timestamp,
  compareTimestamps,
  pushArguments,
  storedConsentAfterPush,
} from '@openhammy/domain'
import {
  type DecisionRow,
  EXPORT_PAGE_SIZE,
  type ExportRow,
  type ExportTable,
  type ProfileBackend,
  ProfileBackendError,
  type PushResult,
  type RideToStrip,
} from './backend'
import { type SamplesDocument, packSamples, readSamples, samplesPath } from './samples'

export interface FakeRide {
  id: string
  startedAt: Timestamp
  samples: SamplesDocument | null
  summary: Record<string, unknown>
  /** Set once the ride's heart rate was erased. */
  erasedAt: string | null
}

/**
 * An in-memory server for tests: the profile_details row with its compare-and-set and the server's
 * rules for the heart rate answer (an older answer is ignored, the boundary only moves later), FTP
 * entries, rides with samples objects and export rows. It records what was called.
 */
export class FakeProfileBackend implements ProfileBackend {
  calls: string[] = []
  rows = new Map<string, { revision: number; details: ProfileDetails }>()
  ftp = new Map<string, FtpEntry[]>()
  /** The answers to FTP test suggestions, by profile and then by ride. */
  decisions = new Map<string, Map<string, DecisionRow>>()
  rides = new Map<string, FakeRide[]>()
  /** The stored samples objects by path. */
  objects = new Map<string, Uint8Array>()
  tables = new Map<string, ExportRow[]>()
  failNext = new Map<string, ProfileBackendError>()
  /** Runs before each push: lets a test make "another device" write first. */
  beforePush: ((profileId: string) => void) | null = null
  /** Fails the erasure of this ride id (once). */
  failEraseOf: string | null = null

  private record(call: string): void {
    this.calls.push(call)
    const name = call.split(' ')[0] ?? call
    const error = this.failNext.get(name)
    if (error) {
      this.failNext.delete(name)
      throw error
    }
  }

  /** Writes the row as another device would, bumping the revision. */
  writeElsewhere(profileId: string, details: ProfileDetails): void {
    const current = this.rows.get(profileId)
    this.rows.set(profileId, { revision: (current?.revision ?? 0) + 1, details })
  }

  fetchDetails(profileId: string): Promise<DetailsRow | null> {
    this.record(`fetchDetails ${profileId}`)
    const row = this.rows.get(profileId)
    return Promise.resolve(row ? { revision: row.revision, details: row.details } : null)
  }

  pushDetails(profileId: string, baseRevision: number, details: ProfileDetails): Promise<PushResult> {
    this.record(`pushDetails ${profileId} ${baseRevision}`)
    this.beforePush?.(profileId)
    const current = this.rows.get(profileId)
    // What the server would be handed: validate the shape the way the RPC's arguments are built.
    const args = pushArguments(profileId, baseRevision, details)
    if (args['p_profile'] !== profileId) return Promise.reject(new ProfileBackendError('details_save_failed'))
    if (current === undefined) {
      this.rows.set(profileId, { revision: 1, details })
      return Promise.resolve({ status: 'ok', revision: 1 })
    }
    if (current.revision !== baseRevision) return Promise.resolve({ status: 'conflict', current: { revision: current.revision, details: current.details } })
    const stored = this.applyServerRules(current.details, details)
    this.rows.set(profileId, { revision: current.revision + 1, details: stored })
    return Promise.resolve({ status: 'ok', revision: current.revision + 1 })
  }

  /** push_profile_details' rules for the heart rate answer. */
  private applyServerRules(cur: ProfileDetails, next: ProfileDetails): ProfileDetails {
    return { ...next, heartRateConsent: storedConsentAfterPush(cur.heartRateConsent, next.heartRateConsent) }
  }

  fetchFtp(profileId: string): Promise<FtpEntry[]> {
    this.record(`fetchFtp ${profileId}`)
    return Promise.resolve([...(this.ftp.get(profileId) ?? [])])
  }

  addFtp(profileId: string, entry: FtpEntry): Promise<void> {
    this.record(`addFtp ${profileId}`)
    const entries = this.ftp.get(profileId) ?? []
    if (!entries.some((existing) => existing.id === entry.id)) entries.push(entry)
    this.ftp.set(profileId, entries)
    return Promise.resolve()
  }

  fetchDecisions(profileId: string): Promise<DecisionRow[]> {
    this.record(`fetchDecisions ${profileId}`)
    return Promise.resolve([...(this.decisions.get(profileId)?.values() ?? [])])
  }

  /** The server's rule: the first answer to a ride wins; a missing entry id is filled in later. */
  pushDecision(profileId: string, decision: DecisionRow): Promise<DecisionRow> {
    this.record(`pushDecision ${profileId} ${decision.rideId}`)
    const rides = this.decisions.get(profileId) ?? new Map<string, DecisionRow>()
    this.decisions.set(profileId, rides)
    const existing = rides.get(decision.rideId)
    if (existing === undefined) {
      rides.set(decision.rideId, decision)
      return Promise.resolve(decision)
    }
    if (existing.entryId === null && decision.entryId !== null) {
      const filled = { ...existing, entryId: decision.entryId }
      rides.set(decision.rideId, filled)
      return Promise.resolve(filled)
    }
    return Promise.resolve(existing)
  }

  ridesToStrip(profileId: string, through: Timestamp): Promise<RideToStrip[]> {
    this.record(`ridesToStrip ${profileId}`)
    return Promise.resolve(
      (this.rides.get(profileId) ?? [])
        .filter((ride) => ride.erasedAt === null && ride.samples !== null && compareTimestamps(ride.startedAt, through) <= 0)
        .map((ride) => ({ id: ride.id, startedAt: ride.startedAt, samplesPath: this.pathOf(ride) })),
    )
  }

  private pathOf(ride: FakeRide): string {
    return `stored/${ride.id}`
  }

  /** Stores a ride's samples object the way the phone does and registers the ride. */
  async addRide(accountId: string, profileId: string, ride: Omit<FakeRide, 'erasedAt'>): Promise<void> {
    const rides = this.rides.get(profileId) ?? []
    rides.push({ ...ride, erasedAt: null })
    this.rides.set(profileId, rides)
    if (ride.samples !== null) {
      const { object, sha256 } = await packSamples(ride.samples)
      const path = samplesPath(accountId, profileId, ride.id, sha256)
      this.objects.set(this.pathOf({ ...ride, erasedAt: null }), object)
      this.objects.set(path, object)
    }
  }

  downloadSamples(path: string): Promise<Uint8Array> {
    this.record(`downloadSamples ${path}`)
    const object = this.objects.get(path)
    return object ? Promise.resolve(object) : Promise.reject(new ProfileBackendError('samples_download_failed'))
  }

  uploadSamples(path: string, object: Uint8Array): Promise<void> {
    this.record(`uploadSamples ${path}`)
    this.objects.set(path, object)
    return Promise.resolve()
  }

  async eraseRideHeartRate(profileId: string, rideId: string, path: string, _sha256: string, bytes: number): Promise<void> {
    this.record(`eraseRideHeartRate ${rideId}`)
    if (this.failEraseOf === rideId) {
      this.failEraseOf = null
      throw new ProfileBackendError('erase_failed')
    }
    const object = this.objects.get(path)
    if (object === undefined || object.length !== bytes) throw new ProfileBackendError('erase_failed')
    const ride = (this.rides.get(profileId) ?? []).find((candidate) => candidate.id === rideId)
    if (ride === undefined || ride.erasedAt !== null) return
    const document = await readSamples(object)
    ride.samples = document
    ride.erasedAt = 'now'
    const { averageHeartRate: _a, maximumHeartRate: _m, ...summary } = ride.summary
    ride.summary = summary
    this.objects.set(this.pathOf(ride), object)
  }

  fetchExportPage(table: ExportTable, profileId: string, page: number): Promise<ExportRow[]> {
    this.record(`fetchExportPage ${table} ${profileId} ${page}`)
    const rows = this.tables.get(`${table}:${profileId}`) ?? []
    return Promise.resolve(rows.slice(page * EXPORT_PAGE_SIZE, (page + 1) * EXPORT_PAGE_SIZE))
  }
}
