import type { RideDetail } from '@openhammy/domain/rideRows'
import { BackendError } from '../auth/backend'
import type { Http } from '../http'
import { toBackendError } from '../http/errors'
import type { FtpTestDecision, HistoryBackend, RideList } from './backend'

/**
 * The History port over the openHammy server. Rides are recorded in the riding phase, so for now no
 * ride exists: the list is empty and there is nothing to open, download or delete. The rider's
 * answers to FTP test rides are real already.
 */
export class HttpHistory implements HistoryBackend {
  constructor(private readonly http: Http) {}

  listRides(_profileId: string): Promise<RideList> {
    return Promise.resolve({ rides: [], unreadable: 0 })
  }

  loadRide(_profileId: string, _rideId: string): Promise<RideDetail | null> {
    return Promise.resolve(null)
  }

  downloadSamples(_path: string): Promise<Uint8Array> {
    return Promise.reject(new BackendError('samples_failed'))
  }

  async ftpTestDecision(profileId: string, rideId: string): Promise<FtpTestDecision | null> {
    try {
      const row = (await this.http.changes.sync(profileId)).decisions.get(rideId)
      return row === undefined ? null : { choice: row.choice, watts: row.watts, decidedAt: new Date(row.decided_at) }
    } catch (error) {
      throw toBackendError(error)
    }
  }

  deleteRide(_profileId: string, _rideId: string): Promise<void> {
    return Promise.reject(new BackendError('rides_unavailable'))
  }
}
