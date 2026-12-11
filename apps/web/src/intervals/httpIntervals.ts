import type { IntervalsStatus, IntervalsUpload, IntervalsUploadState, PlanSyncSkip } from '@openhammy/domain'
import { HttpError } from '../http/client'
import type { Http } from '../http'
import { type IntervalsBackend, IntervalsBackendError } from './backend'

interface WireStatus {
  connected: boolean
  athlete_name: string | null
  connected_at: string | null
  reconnect_needed: boolean
}

interface WireUpload {
  ride_id: string
  state: IntervalsUploadState
  activity_id: string | null
  attempts: number
  next_attempt_at: string | null
  detail: string | null
}

const statusOf = (wire: WireStatus): IntervalsStatus => ({ connected: wire.connected, athleteName: wire.athlete_name, connectedAt: wire.connected_at, reconnectNeeded: wire.reconnect_needed })

const uploadOf = (wire: WireUpload): IntervalsUpload => ({
  rideId: wire.ride_id,
  state: wire.state,
  activityId: wire.activity_id,
  attempts: wire.attempts,
  nextAttemptAt: wire.next_attempt_at,
  detail: wire.detail,
})

/** Where the rider is, so the server can give an activity its local time. */
function timeZoneBody(): { time_zone?: string } {
  try {
    return { time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone }
  } catch {
    return {}
  }
}

async function asIntervals<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw error instanceof HttpError ? new IntervalsBackendError(error.code) : error
  }
}

const profilePath = (profileId: string): string => `/api/intervals/profiles/${encodeURIComponent(profileId)}`

/** The intervals.icu port over the openHammy server. Every call is to this site's own /api/intervals. */
export class HttpIntervals implements IntervalsBackend {
  constructor(private readonly http: Http) {}

  status(profileId: string): Promise<IntervalsStatus> {
    return asIntervals(async () => statusOf((await this.http.client.get<WireStatus>(profilePath(profileId))).body))
  }

  connect(profileId: string, apiKey: string): Promise<IntervalsStatus> {
    return asIntervals(async () => statusOf((await this.http.client.request<WireStatus>('PUT', `${profilePath(profileId)}/connection`, { api_key: apiKey, ...timeZoneBody() })).body))
  }

  disconnect(profileId: string): Promise<IntervalsStatus> {
    return asIntervals(async () => statusOf((await this.http.client.request<WireStatus>('DELETE', `${profilePath(profileId)}/connection`)).body))
  }

  uploads(profileId: string): Promise<IntervalsUpload[]> {
    return asIntervals(async () => (await this.http.client.get<{ uploads: WireUpload[] }>(`${profilePath(profileId)}/uploads`)).body.uploads.map(uploadOf))
  }

  uploadRide(profileId: string, rideId: string): Promise<IntervalsUpload> {
    return asIntervals(async () => uploadOf((await this.http.client.request<{ upload: WireUpload }>('POST', `${profilePath(profileId)}/rides/${encodeURIComponent(rideId)}/upload`, timeZoneBody())).body.upload))
  }

  notSynced(profileId: string): Promise<PlanSyncSkip[]> {
    return asIntervals(async () => (await this.http.client.get<{ not_synced: PlanSyncSkip[] }>(`${profilePath(profileId)}/plan`)).body.not_synced)
  }

  async syncPlan(profileId: string): Promise<void> {
    await asIntervals(() => this.http.client.request('POST', `${profilePath(profileId)}/plan/sync`, {}))
  }
}
