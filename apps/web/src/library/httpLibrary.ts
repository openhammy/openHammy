import type { Http } from '../http'
import type { WireCollection, WireWorkout } from '../http/changes'
import { toBackendError } from '../http/errors'
import { currentWatts, oldestFirst } from '../http/ftp'
import { workoutToJSON } from '@openhammy/domain'
import type { CloudCollection, CloudWorkout, CollectionContent, CollectionPushResult, LibraryBackend, PushResult, WorkoutContent } from './backend'

const cloudWorkout = (row: WireWorkout): CloudWorkout => ({
  id: row.id,
  revision: row.revision,
  name: row.name,
  focus: row.focus,
  detail: row.detail,
  document: row.document,
  madeBy: row.made_by === 'ai' ? 'ai' : null,
  createdAt: row.created_at,
  deletedAt: row.deleted_at,
})

const cloudCollection = (row: WireCollection): CloudCollection => ({
  id: row.id,
  revision: row.revision,
  name: row.name,
  goal: row.goal,
  document: row.document,
  madeBy: row.made_by === 'ai' ? 'ai' : null,
  createdAt: row.created_at,
  deletedAt: row.deleted_at,
})

type Answer = { status: 'ok'; revision: number } | { status: 'conflict'; current: WireWorkout }
type CollectionAnswer = { status: 'ok'; revision: number } | { status: 'conflict'; current: WireCollection }

/** The Library port over the openHammy server: workouts are read from the changes feed and written with a compare-and-set. */
export class HttpLibrary implements LibraryBackend {
  constructor(private readonly http: Http) {}

  async fetchWorkouts(profileId: string): Promise<CloudWorkout[]> {
    try {
      const snapshot = await this.http.changes.sync(profileId)
      return oldestFirst([...snapshot.workouts.values()].filter((row) => row.deleted_at === null)).map(cloudWorkout)
    } catch (error) {
      throw toBackendError(error)
    }
  }

  async pushWorkout(profileId: string, id: string, baseRevision: number, content: WorkoutContent | null): Promise<PushResult> {
    const body =
      content === null
        ? { base_revision: baseRevision, deleted: true }
        : { base_revision: baseRevision, name: content.name, focus: content.focus, detail: content.detail, document: workoutToJSON(content.document) }
    try {
      const { body: answer } = await this.http.client.request<Answer>('PUT', `/api/profiles/${encodeURIComponent(profileId)}/workouts/${encodeURIComponent(id)}`, body, { accept: [409] })
      return answer.status === 'ok' ? { status: 'ok', revision: answer.revision } : { status: 'conflict', current: cloudWorkout(answer.current) }
    } catch (error) {
      throw toBackendError(error)
    }
  }

  async fetchFtp(profileId: string): Promise<number | null> {
    try {
      return currentWatts(await this.http.changes.sync(profileId))
    } catch (error) {
      throw toBackendError(error)
    }
  }

  async fetchCollections(profileId: string): Promise<CloudCollection[]> {
    try {
      const snapshot = await this.http.changes.sync(profileId)
      return oldestFirst([...snapshot.collections.values()].filter((row) => row.deleted_at === null)).map(cloudCollection)
    } catch (error) {
      throw toBackendError(error)
    }
  }

  async pushCollection(profileId: string, id: string, baseRevision: number, content: CollectionContent | null): Promise<CollectionPushResult> {
    const body = content === null ? { base_revision: baseRevision, deleted: true } : { base_revision: baseRevision, name: content.name, goal: content.goal, document: content.document }
    try {
      const { body: answer } = await this.http.client.request<CollectionAnswer>('PUT', `/api/profiles/${encodeURIComponent(profileId)}/collections/${encodeURIComponent(id)}`, body, { accept: [409] })
      return answer.status === 'ok' ? { status: 'ok', revision: answer.revision } : { status: 'conflict', current: cloudCollection(answer.current) }
    } catch (error) {
      throw toBackendError(error)
    }
  }
}
