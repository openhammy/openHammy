import { type DetailsRow, type FtpEntry, type ProfileDetails, type Timestamp, detailsFromRow, pushArguments } from '@openhammy/domain'
import type { Http } from '../http'
import type { WireDecision } from '../http/changes'
import { oldestFirst, ftpEntriesOf } from '../http/ftp'
import { asProfile } from '../http/errors'
import { type DecisionRow, EXPORT_PAGE_SIZE, type ExportRow, type ExportTable, type ProfileBackend, ProfileBackendError, type PushResult, type RideToStrip } from './backend'

type Answer = { status: 'ok'; revision: number } | { status: 'conflict'; current: unknown }

/** Reads a details row; one written by a newer version is not misread. */
function rowOf(value: unknown): DetailsRow {
  const row = detailsFromRow(value)
  if (row === null) throw new ProfileBackendError('details_newer')
  return row
}

const decisionOf = (row: WireDecision): DecisionRow => ({ rideId: row.ride_id, choice: row.choice, watts: row.watts, decidedAt: row.decided_at, entryId: row.entry_id })

/** The Profile port over the openHammy server. Ride samples belong to the riding phase; until then Profile finds no ride to strip. */
export class HttpProfileBackend implements ProfileBackend {
  constructor(private readonly http: Http) {}

  fetchDetails(profileId: string): Promise<DetailsRow | null> {
    return asProfile(async () => {
      const row = (await this.http.changes.sync(profileId)).details
      return row === null ? null : rowOf(row)
    })
  }

  pushDetails(profileId: string, baseRevision: number, details: ProfileDetails): Promise<PushResult> {
    return asProfile(async () => {
      // The fields are the ones of the push arguments, without their "p_" and with the revision named as the API names it.
      const { p_profile: _profile, p_base: _base, ...fields } = pushArguments(profileId, baseRevision, details)
      const body = { base_revision: baseRevision, ...Object.fromEntries(Object.entries(fields).map(([name, value]) => [name.replace(/^p_/u, ''), value])) }
      const { body: answer } = await this.http.client.request<Answer>('PUT', `/api/profiles/${encodeURIComponent(profileId)}/details`, body, { accept: [409] })
      return answer.status === 'ok' ? { status: 'ok', revision: answer.revision } : { status: 'conflict', current: rowOf(answer.current) }
    })
  }

  fetchFtp(profileId: string): Promise<FtpEntry[]> {
    return asProfile(async () => ftpEntriesOf(await this.http.changes.sync(profileId)))
  }

  addFtp(profileId: string, entry: FtpEntry): Promise<void> {
    return asProfile(async () => {
      await this.http.client.request('POST', `/api/profiles/${encodeURIComponent(profileId)}/ftp-entries`, { id: entry.id, entry_date: entry.date, watts: entry.watts })
    })
  }

  fetchDecisions(profileId: string): Promise<DecisionRow[]> {
    return asProfile(async () => [...(await this.http.changes.sync(profileId)).decisions.values()].map(decisionOf))
  }

  pushDecision(profileId: string, decision: DecisionRow): Promise<DecisionRow> {
    return asProfile(async () => {
      const { body } = await this.http.client.request<{ decision: WireDecision }>(
        'POST',
        `/api/profiles/${encodeURIComponent(profileId)}/ftp-test-decisions/${encodeURIComponent(decision.rideId)}`,
        { choice: decision.choice, watts: decision.watts, decided_at: decision.decidedAt, entry_id: decision.entryId },
      )
      return decisionOf(body.decision)
    })
  }

  ridesToStrip(_profileId: string, _through: Timestamp): Promise<RideToStrip[]> {
    return Promise.resolve([])
  }

  downloadSamples(_path: string): Promise<Uint8Array> {
    return Promise.reject(new ProfileBackendError('rides_unavailable'))
  }

  uploadSamples(_path: string, _object: Uint8Array): Promise<void> {
    return Promise.reject(new ProfileBackendError('rides_unavailable'))
  }

  eraseRideHeartRate(_profileId: string, _rideId: string, _path: string, _sha256: string, _bytes: number): Promise<void> {
    return Promise.reject(new ProfileBackendError('rides_unavailable'))
  }

  fetchExportPage(table: ExportTable, profileId: string, page: number): Promise<ExportRow[]> {
    return asProfile(async () => {
      const snapshot = await this.http.changes.sync(profileId)
      const live = (rows: Iterable<{ created_at: string; id: string; deleted_at: string | null }>): ExportRow[] =>
        oldestFirst([...rows].filter((row) => row.deleted_at === null)) as unknown as ExportRow[]
      const rows = table === 'workouts' ? live(snapshot.workouts.values()) : table === 'plan_entries' ? live(snapshot.planEntries.values()) : []
      // The feed's own bookkeeping (the kind of change and its seq) is not the rider's data.
      return rows.slice(page * EXPORT_PAGE_SIZE, (page + 1) * EXPORT_PAGE_SIZE).map(({ kind: _kind, seq: _seq, ...row }) => row)
    })
  }
}
