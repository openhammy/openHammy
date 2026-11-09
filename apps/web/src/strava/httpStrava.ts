import type { StravaAppStatus, StravaStatus, StravaUpload, StravaUploadState } from '@openhammy/domain'
import { HttpError } from '../http/client'
import type { Http } from '../http'
import { type StravaBackend, StravaBackendError } from './backend'

interface WireApp {
  configured: boolean
  client_id: string | null
  callback_domain: string
  redirect_uri: string
}

interface WireStatus {
  configured: boolean
  connected: boolean
  athlete_name: string | null
  connected_at: string | null
  reconnect_needed: boolean
  others_connected: number
}

interface WireUpload {
  ride_id: string
  state: StravaUploadState
  activity_id: number | null
  attempts: number
  next_attempt_at: string | null
  detail: string | null
}

const appOf = (wire: WireApp): StravaAppStatus => ({ configured: wire.configured, clientId: wire.client_id, callbackDomain: wire.callback_domain, redirectUri: wire.redirect_uri })

const statusOf = (wire: WireStatus): StravaStatus => ({
  configured: wire.configured,
  connected: wire.connected,
  athleteName: wire.athlete_name,
  connectedAt: wire.connected_at,
  reconnectNeeded: wire.reconnect_needed,
  othersConnected: wire.others_connected,
})

const uploadOf = (wire: WireUpload): StravaUpload => ({
  rideId: wire.ride_id,
  state: wire.state,
  activityId: wire.activity_id,
  attempts: wire.attempts,
  nextAttemptAt: wire.next_attempt_at,
  detail: wire.detail,
})

/** Where the rider is, so the server can give an activity its local time. */
function timeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return undefined
  }
}

const zoneBody = (): { time_zone?: string } => {
  const zone = timeZone()
  return zone === undefined ? {} : { time_zone: zone }
}

async function asStrava<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw error instanceof HttpError ? new StravaBackendError(error.code) : error
  }
}

const profilePath = (profileId: string): string => `/api/strava/profiles/${encodeURIComponent(profileId)}`

/** The Strava port over the openHammy server. Every call is to this site's own /api/strava. */
export class HttpStrava implements StravaBackend {
  constructor(private readonly http: Http) {}

  app(): Promise<StravaAppStatus> {
    return asStrava(async () => appOf((await this.http.client.get<WireApp>('/api/strava/app')).body))
  }

  saveApp(clientId: string, clientSecret: string): Promise<StravaAppStatus> {
    return asStrava(async () => appOf((await this.http.client.request<WireApp>('PUT', '/api/strava/app', { client_id: clientId, client_secret: clientSecret })).body))
  }

  removeApp(): Promise<StravaAppStatus> {
    return asStrava(async () => appOf((await this.http.client.request<WireApp>('DELETE', '/api/strava/app')).body))
  }

  status(profileId: string): Promise<StravaStatus> {
    return asStrava(async () => statusOf((await this.http.client.get<WireStatus>(profilePath(profileId))).body))
  }

  authorize(profileId: string): Promise<string> {
    return asStrava(async () => (await this.http.client.request<{ url: string }>('POST', `${profilePath(profileId)}/authorize`, zoneBody())).body.url)
  }

  disconnect(profileId: string): Promise<StravaStatus> {
    return asStrava(async () => statusOf((await this.http.client.request<WireStatus>('DELETE', `${profilePath(profileId)}/connection`)).body))
  }

  uploads(profileId: string): Promise<StravaUpload[]> {
    return asStrava(async () => (await this.http.client.get<{ uploads: WireUpload[] }>(`${profilePath(profileId)}/uploads`)).body.uploads.map(uploadOf))
  }

  uploadRide(profileId: string, rideId: string): Promise<StravaUpload> {
    return asStrava(async () => uploadOf((await this.http.client.request<{ upload: WireUpload }>('POST', `${profilePath(profileId)}/rides/${encodeURIComponent(rideId)}/upload`, zoneBody())).body.upload))
  }
}
