import { RowError, type RideDetail, parseRideDetail } from '@openhammy/domain/rideRows'
import { BackendError } from '../auth/backend'
import type { Http } from '../http'
import { HttpError } from '../http/client'
import { toBackendError } from '../http/errors'
import type { FtpTestDecision, HistoryBackend, RideList } from './backend'
import type { LocalRides } from './localRides'

/**
 * The History port over the openHammy server. Rides arrive in the changes feed like every other
 * document (a deleted one as a tombstone), so listing and opening a ride are reads of what was pulled;
 * the samples are fetched from the path the ride's row names; deleting asks the server, which turns
 * the ride into a tombstone for the rider's other devices too.
 */
export class HttpHistory implements HistoryBackend {
  constructor(
    private readonly http: Http,
    private readonly local?: LocalRides,
  ) {}

  async listRides(profileId: string): Promise<RideList> {
    let snapshot
    try {
      snapshot = await this.http.changes.sync(profileId)
    } catch (error) {
      throw toBackendError(error)
    }
    const rides: RideDetail[] = []
    let unreadable = 0
    for (const row of snapshot.rides.values()) {
      if (typeof row.deleted_at === 'string') continue
      try {
        rides.push(parseRideDetail(row))
      } catch (error) {
        if (!(error instanceof RowError)) throw error
        unreadable += 1
      }
    }
    rides.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime() || (a.id < b.id ? 1 : -1))
    return { rides, unreadable, waiting: (await this.local?.waiting(profileId).catch(() => 0)) ?? 0 }
  }

  async loadRide(profileId: string, rideId: string): Promise<RideDetail | null> {
    let row
    try {
      row = (await this.http.changes.sync(profileId)).rides.get(rideId)
    } catch (error) {
      throw toBackendError(error)
    }
    if (row === undefined || typeof row.deleted_at === 'string') return null
    try {
      return parseRideDetail(row)
    } catch (error) {
      if (error instanceof RowError) throw new BackendError('ride_unreadable')
      throw error
    }
  }

  async downloadSamples(path: string): Promise<Uint8Array> {
    // Only the server's own samples path is fetched, whatever a row says.
    if (!path.startsWith('/api/')) throw new BackendError('samples_failed')
    try {
      return await this.http.client.getBytes(path)
    } catch (error) {
      if (error instanceof HttpError && (error.status === 0 || error.status === 401)) throw toBackendError(error)
      throw new BackendError('samples_failed')
    }
  }

  async ftpTestDecision(profileId: string, rideId: string): Promise<FtpTestDecision | null> {
    try {
      const row = (await this.http.changes.sync(profileId)).decisions.get(rideId)
      return row === undefined ? null : { choice: row.choice, watts: row.watts, decidedAt: new Date(row.decided_at) }
    } catch (error) {
      throw toBackendError(error)
    }
  }

  async deleteRide(profileId: string, rideId: string): Promise<void> {
    try {
      await this.http.client.request('DELETE', `/api/profiles/${encodeURIComponent(profileId)}/rides/${encodeURIComponent(rideId)}`)
    } catch (error) {
      if (error instanceof HttpError && error.status !== 0 && error.status !== 401) throw new BackendError('delete_failed')
      throw toBackendError(error)
    }
    // The ride is gone from the server; this browser's copy goes too. The next pull brings the tombstone.
    await this.local?.forget(profileId, rideId).catch(() => undefined)
  }
}
