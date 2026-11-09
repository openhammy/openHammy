import { BackendError, UNIQUE_VIOLATION } from '../auth/backend'
import { workoutToJSON } from '@openhammy/domain'
import type { CloudPlanEntry, PlanBackend, PlanPush, PlanPushResult } from './backend'

/**
 * An in-memory `PlanBackend` that behaves like the `plan_entries` table and `push_plan_entry`
 * (revisions assigned by the server, tombstones that never change again, one live entry per ride,
 * conflicts that hand back the current row), for tests.
 */
export class FakePlan implements PlanBackend {
  /** Every row, removed ones included, by profile and id, in the order they were created. */
  readonly rows = new Map<string, CloudPlanEntry>()
  /** Rides that are tombstones in `rides`. */
  readonly deletedRideIds = new Set<string>()
  goals: string[] = []
  calls: string[] = []
  failNext = new Map<string, BackendError>()
  /** Resolved by tests to hold a call open. */
  hold = new Map<string, Promise<void>>()

  private key = (profileId: string, id: string): string => `${profileId}/${id}`

  private async enter(call: string): Promise<void> {
    this.calls.push(call)
    const name = call.split(' ')[0] ?? call
    const gate = this.hold.get(name)
    if (gate !== undefined) await gate
    const error = this.failNext.get(name)
    if (error !== undefined) {
      this.failNext.delete(name)
      throw error
    }
  }

  /** Puts a row in as another device would have written it. */
  seed(profileId: string, row: Partial<CloudPlanEntry> & { id: string; day: string; document: unknown }): CloudPlanEntry {
    const full: CloudPlanEntry = {
      revision: 1,
      workoutSource: 'library',
      workoutId: 'seeded',
      name: 'Seeded',
      focus: 'Custom',
      detail: '',
      rideId: null,
      schemaVersion: 1,
      deletedAt: null,
      ...row,
    }
    this.rows.set(this.key(profileId, full.id), full)
    return full
  }

  row(profileId: string, id: string): CloudPlanEntry | undefined {
    return this.rows.get(this.key(profileId, id))
  }

  live(profileId: string): CloudPlanEntry[] {
    return [...this.rows.entries()].filter(([key, row]) => key.startsWith(`${profileId}/`) && row.deletedAt === null).map(([, row]) => row)
  }

  async fetchEntries(profileId: string): Promise<CloudPlanEntry[]> {
    await this.enter(`fetchEntries ${profileId}`)
    return this.live(profileId)
  }

  async push(profileId: string, push: PlanPush): Promise<PlanPushResult> {
    await this.enter(`push ${profileId} ${push.id} base ${push.baseRevision}${push.deleted ? ' delete' : ''}`)
    const key = this.key(profileId, push.id)
    const current = this.rows.get(key)
    const content = {
      day: push.day,
      workoutSource: push.workout.source,
      workoutId: push.workout.id,
      name: push.workout.name,
      focus: push.workout.focus,
      detail: push.workout.detail,
      document: workoutToJSON(push.workout.workout),
      rideId: push.rideId,
      collectionId: push.origin?.collectionId ?? null,
      collectionItemId: push.origin?.itemId ?? null,
    }
    // A ride rides at most one live entry (a unique key): refused, not a conflict.
    if (!push.deleted && push.rideId !== null) {
      const taken = this.live(profileId).some((row) => row.rideId === push.rideId && row.id !== push.id)
      if (taken) throw new BackendError(UNIQUE_VIOLATION)
    }
    if (current === undefined) {
      const row: CloudPlanEntry = { id: push.id, revision: 1, schemaVersion: 1, deletedAt: push.deleted ? new Date().toISOString() : null, ...content }
      this.rows.set(key, row)
      return { status: 'ok', revision: 1 }
    }
    if (current.deletedAt !== null) {
      return push.deleted ? { status: 'ok', revision: current.revision } : { status: 'conflict', current }
    }
    if (current.revision !== push.baseRevision) return { status: 'conflict', current }
    const next: CloudPlanEntry = { ...current, ...content, revision: current.revision + 1, deletedAt: push.deleted ? new Date().toISOString() : null }
    this.rows.set(key, next)
    return { status: 'ok', revision: next.revision }
  }

  async deletedRides(profileId: string, rideIds: readonly string[]): Promise<string[]> {
    await this.enter(`deletedRides ${profileId}`)
    return rideIds.filter((id) => this.deletedRideIds.has(id))
  }

  async fetchGoals(profileId: string): Promise<string[]> {
    await this.enter(`fetchGoals ${profileId}`)
    return this.goals
  }
}
