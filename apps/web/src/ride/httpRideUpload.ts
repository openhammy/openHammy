import type { HttpClient } from '../http/client'
import type { RideUploadApi, UploadAnswer } from './rideUploader'
import type { UploadRow } from './rideOutbox'

interface Answer {
  readonly status: 'ok' | 'deleted'
}

const rides = (profileId: string, rideId: string): string => `/api/profiles/${encodeURIComponent(profileId)}/rides/${encodeURIComponent(rideId)}`

/** The two uploads of a finished ride over the openHammy server's API (`docs/server-api.md`). */
export class HttpRideUpload implements RideUploadApi {
  constructor(private readonly client: HttpClient) {}

  async putSamples(profileId: string, rideId: string, bytes: Uint8Array, sha256: string): Promise<UploadAnswer> {
    const { body } = await this.client.request<Answer>('PUT', `${rides(profileId, rideId)}/samples`, undefined, { bytes, headers: { 'X-Content-SHA256': sha256 } })
    return body.status
  }

  async putRide(profileId: string, rideId: string, row: UploadRow): Promise<UploadAnswer> {
    const { body } = await this.client.request<Answer>('PUT', rides(profileId, rideId), row)
    return body.status
  }
}
