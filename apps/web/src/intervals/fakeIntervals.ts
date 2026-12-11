import type { IntervalsStatus, IntervalsUpload, PlanSyncSkip } from '@openhammy/domain'
import { type IntervalsBackend, IntervalsBackendError } from './backend'

/**
 * An in-memory server for tests: each rider's connection and the uploads. It records what was called and
 * never holds a key anywhere a screen could read it back.
 */
export class FakeIntervals implements IntervalsBackend {
  calls: string[] = []
  /** Riders connected, by profile id, with their athlete's name. */
  connected = new Map<string, string>()
  /** Riders whose key intervals.icu stopped accepting while rides were waiting. */
  reconnect = new Set<string>()
  /** The keys the screens sent; tests look here to be sure a key is only ever written. */
  keys = new Map<string, string>()
  uploadsByProfile = new Map<string, IntervalsUpload[]>()
  failNext = new Map<string, IntervalsBackendError>()
  /** What `uploadRide` leaves a ride as. */
  uploadResult: Partial<IntervalsUpload> = { state: 'queued' }
  /** What the Plan lists as not crossed, by profile id. */
  skipped = new Map<string, PlanSyncSkip[]>()
  /** The name intervals.icu gives the athlete a key belongs to. */
  athleteName = 'Ada Rider'

  private record(call: string): void {
    this.calls.push(call)
    const name = call.split(' ')[0] ?? call
    const error = this.failNext.get(name)
    if (error !== undefined) {
      this.failNext.delete(name)
      throw error
    }
  }

  private statusOf(profileId: string): IntervalsStatus {
    const name = this.connected.get(profileId)
    return { connected: name !== undefined, athleteName: name ?? null, connectedAt: name === undefined ? null : '2026-11-08T10:00:00.000000Z', reconnectNeeded: name === undefined && this.reconnect.has(profileId) }
  }

  status(profileId: string): Promise<IntervalsStatus> {
    this.record(`status ${profileId}`)
    return Promise.resolve(this.statusOf(profileId))
  }

  connect(profileId: string, apiKey: string): Promise<IntervalsStatus> {
    this.record(`connect ${profileId}`)
    this.keys.set(profileId, apiKey)
    this.connected.set(profileId, this.athleteName)
    this.reconnect.delete(profileId)
    return Promise.resolve(this.statusOf(profileId))
  }

  disconnect(profileId: string): Promise<IntervalsStatus> {
    this.record(`disconnect ${profileId}`)
    this.connected.delete(profileId)
    this.reconnect.delete(profileId)
    this.keys.delete(profileId)
    this.uploadsByProfile.delete(profileId)
    return Promise.resolve(this.statusOf(profileId))
  }

  uploads(profileId: string): Promise<IntervalsUpload[]> {
    this.record(`uploads ${profileId}`)
    return Promise.resolve([...(this.uploadsByProfile.get(profileId) ?? [])])
  }

  uploadRide(profileId: string, rideId: string): Promise<IntervalsUpload> {
    this.record(`uploadRide ${profileId} ${rideId}`)
    const upload: IntervalsUpload = { rideId, state: 'queued', activityId: null, attempts: 0, nextAttemptAt: null, detail: null, ...this.uploadResult }
    this.uploadsByProfile.set(profileId, [...(this.uploadsByProfile.get(profileId) ?? []).filter((candidate) => candidate.rideId !== rideId), upload])
    return Promise.resolve(upload)
  }

  notSynced(profileId: string): Promise<PlanSyncSkip[]> {
    this.record(`notSynced ${profileId}`)
    return Promise.resolve([...(this.skipped.get(profileId) ?? [])])
  }

  syncPlan(profileId: string): Promise<void> {
    this.record(`syncPlan ${profileId}`)
    return Promise.resolve()
  }
}
