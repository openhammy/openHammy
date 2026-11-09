import { BackendError } from '../auth/backend'
import type { RideDetail } from '@openhammy/domain/rideRows'
import type { FtpTestDecision, HistoryBackend, RideList } from './backend'

/** An in-memory History backend for tests: rides by profile, their sample objects, and a log of what was called. */
export class FakeHistory implements HistoryBackend {
  rides = new Map<string, RideDetail[]>()
  objects = new Map<string, Uint8Array>()
  decisions = new Map<string, FtpTestDecision>()
  unreadable = 0
  waiting = 0
  calls: string[] = []
  failNext = new Map<string, BackendError>()
  /** Resolved by tests to hold a call open. */
  hold = new Map<string, Promise<void>>()

  private async enter(call: string): Promise<void> {
    this.calls.push(call)
    const name = call.split(' ')[0]!
    const gate = this.hold.get(name)
    if (gate) await gate
    const error = this.failNext.get(name)
    if (error) {
      this.failNext.delete(name)
      throw error
    }
  }

  add(profileId: string, ...rides: RideDetail[]): void {
    this.rides.set(profileId, [...(this.rides.get(profileId) ?? []), ...rides])
  }

  async listRides(profileId: string): Promise<RideList> {
    await this.enter(`listRides ${profileId}`)
    const rides = [...(this.rides.get(profileId) ?? [])].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
    return { rides, unreadable: this.unreadable, waiting: this.waiting }
  }

  async loadRide(profileId: string, rideId: string): Promise<RideDetail | null> {
    await this.enter(`loadRide ${profileId} ${rideId}`)
    return this.rides.get(profileId)?.find((ride) => ride.id === rideId) ?? null
  }

  async downloadSamples(path: string): Promise<Uint8Array> {
    await this.enter(`downloadSamples ${path}`)
    const bytes = this.objects.get(path)
    if (!bytes) throw new BackendError('samples_failed')
    return bytes
  }

  async ftpTestDecision(profileId: string, rideId: string): Promise<FtpTestDecision | null> {
    await this.enter(`ftpTestDecision ${profileId} ${rideId}`)
    return this.decisions.get(`${profileId}/${rideId}`) ?? null
  }

  async deleteRide(profileId: string, rideId: string): Promise<void> {
    await this.enter(`deleteRide ${profileId} ${rideId}`)
    this.rides.set(profileId, (this.rides.get(profileId) ?? []).filter((ride) => ride.id !== rideId))
  }
}
