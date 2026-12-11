import { isWellFormedGoal } from '@openhammy/domain'
import { BackendError, UNIQUE_VIOLATION } from '../auth/backend'
import type { Http } from '../http'
import type { WirePlanEntry } from '../http/changes'
import { HttpError } from '../http/client'
import { toBackendError } from '../http/errors'
import { oldestFirst } from '../http/ftp'
import { workoutToJSON } from '@openhammy/domain'
import type { CloudPlanEntry, PlanBackend, PlanPush, PlanPushResult } from './backend'

const cloudEntry = (row: WirePlanEntry): CloudPlanEntry => ({
  id: row.id,
  revision: row.revision,
  day: row.day,
  workoutSource: row.workout_source,
  workoutId: row.workout_id,
  name: row.name,
  focus: row.focus,
  detail: row.detail,
  document: row.document,
  rideId: row.ride_id,
  schemaVersion: row.schema_version,
  collectionId: row.collection_id,
  collectionItemId: row.collection_item_id,
  madeBy: row.made_by === 'ai' || row.made_by === 'intervals' ? row.made_by : null,
  deletedAt: row.deleted_at,
})

type Answer = { status: 'ok'; revision: number } | { status: 'conflict'; current: WirePlanEntry }

/** The Plan port over the openHammy server. */
export class HttpPlan implements PlanBackend {
  constructor(private readonly http: Http) {}

  async fetchEntries(profileId: string): Promise<CloudPlanEntry[]> {
    try {
      const snapshot = await this.http.changes.sync(profileId)
      return oldestFirst([...snapshot.planEntries.values()].filter((row) => row.deleted_at === null)).map(cloudEntry)
    } catch (error) {
      throw toBackendError(error)
    }
  }

  async push(profileId: string, push: PlanPush): Promise<PlanPushResult> {
    const body = {
      base_revision: push.baseRevision,
      day: push.day,
      workout_source: push.workout.source,
      workout_id: push.workout.id,
      name: push.workout.name,
      focus: push.workout.focus,
      detail: push.workout.detail,
      document: workoutToJSON(push.workout.workout),
      ride_id: push.rideId,
      deleted: push.deleted,
      // The origin as the server takes it: the collection and item the entry came from, or an empty object that clears it, because this app holds the origin and the server stores what it holds.
      origin: push.origin == null ? {} : { collection_id: push.origin.collectionId, item_id: push.origin.itemId },
    }
    try {
      const { body: answer } = await this.http.client.request<Answer>('PUT', `/api/profiles/${encodeURIComponent(profileId)}/plan-entries/${encodeURIComponent(push.id)}`, body, { accept: [409] })
      return answer.status === 'ok' ? { status: 'ok', revision: answer.revision } : { status: 'conflict', current: cloudEntry(answer.current) }
    } catch (error) {
      // A ride rides at most one live entry: refused, as the app's unique-key rule says.
      if (error instanceof HttpError && error.code === 'ride_already_planned') throw new BackendError(UNIQUE_VIOLATION)
      throw toBackendError(error)
    }
  }

  /** Which of these rides the rider deleted: the server keeps a tombstone for each. */
  async deletedRides(profileId: string, rideIds: readonly string[]): Promise<string[]> {
    try {
      const { rides } = await this.http.changes.sync(profileId)
      return rideIds.filter((id) => typeof rides.get(id)?.deleted_at === 'string')
    } catch (error) {
      throw toBackendError(error)
    }
  }

  async fetchGoals(profileId: string): Promise<string[]> {
    try {
      const goals = (await this.http.changes.sync(profileId)).details?.['goals']
      return Array.isArray(goals) ? goals.filter((goal): goal is string => typeof goal === 'string' && isWellFormedGoal(goal)) : []
    } catch (error) {
      throw toBackendError(error)
    }
  }
}
