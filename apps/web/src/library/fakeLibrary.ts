import { BackendError } from '../auth/backend'
import { workoutToJSON } from '@openhammy/domain'
import type { CloudCollection, CloudWorkout, CollectionContent, CollectionPushResult, LibraryBackend, PushResult, WorkoutContent } from './backend'

/** An in-memory `LibraryBackend` that behaves like the `workouts` table and `push_workout` (revisions, tombstones, conflicts), for tests. */
export class FakeLibrary implements LibraryBackend {
  /** Every row, deleted ones included, by profile and id. */
  readonly rows = new Map<string, CloudWorkout>()
  /** Every collection row, deleted ones included, by profile and id. */
  readonly collectionRows = new Map<string, CloudCollection>()
  ftpWatts: number | null = null
  calls: string[] = []
  failNext = new Map<string, BackendError>()
  private clock = 0

  private key = (profileId: string, id: string): string => `${profileId}/${id}`

  private record(call: string): void {
    this.calls.push(call)
    const name = call.split(' ')[0] ?? call
    const error = this.failNext.get(name)
    if (error !== undefined) {
      this.failNext.delete(name)
      throw error
    }
  }

  /** Puts a row in as another device would have. */
  seed(profileId: string, row: Partial<CloudWorkout> & { id: string; document: unknown }): CloudWorkout {
    this.clock += 1
    const full: CloudWorkout = {
      revision: 1,
      name: 'Seeded',
      focus: 'Custom',
      detail: 'A workout built by you.',
      createdAt: new Date(Date.UTC(2026, 9, 1, 0, 0, this.clock)).toISOString(),
      deletedAt: null,
      ...row,
    }
    this.rows.set(this.key(profileId, full.id), full)
    return full
  }

  row(profileId: string, id: string): CloudWorkout | undefined {
    return this.rows.get(this.key(profileId, id))
  }

  async fetchWorkouts(profileId: string): Promise<CloudWorkout[]> {
    this.record(`fetchWorkouts ${profileId}`)
    const live = [...this.rows.entries()]
      .filter(([key, row]) => key.startsWith(`${profileId}/`) && row.deletedAt === null)
      .map(([, row]) => row)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    return live
  }

  async pushWorkout(profileId: string, id: string, baseRevision: number, content: WorkoutContent | null): Promise<PushResult> {
    this.record(`pushWorkout ${profileId} ${id} base ${baseRevision}${content === null ? ' delete' : ''}`)
    const key = this.key(profileId, id)
    const current = this.rows.get(key)
    if (current === undefined) {
      if (content === null) return { status: 'ok', revision: 0 }
      this.clock += 1
      this.rows.set(key, {
        id,
        revision: 1,
        name: content.name,
        focus: content.focus,
        detail: content.detail,
        document: workoutToJSON(content.document),
        createdAt: new Date(Date.UTC(2026, 9, 30, 0, 0, this.clock)).toISOString(),
        deletedAt: null,
      })
      return { status: 'ok', revision: 1 }
    }
    if (current.revision !== baseRevision) return { status: 'conflict', current }
    const next: CloudWorkout =
      content === null
        ? { ...current, revision: current.revision + 1, deletedAt: current.deletedAt ?? new Date(Date.UTC(2026, 9, 30, 1, 0, 0)).toISOString() }
        : {
            ...current,
            revision: current.revision + 1,
            name: content.name,
            focus: content.focus,
            detail: content.detail,
            document: workoutToJSON(content.document),
            deletedAt: null,
          }
    this.rows.set(key, next)
    return { status: 'ok', revision: next.revision }
  }

  async fetchFtp(profileId: string): Promise<number | null> {
    this.record(`fetchFtp ${profileId}`)
    return this.ftpWatts
  }

  /** Puts a collection row in as another device would have. */
  seedCollection(profileId: string, row: Partial<CloudCollection> & { id: string }): CloudCollection {
    this.clock += 1
    const full: CloudCollection = {
      revision: 1,
      name: 'Seeded',
      goal: null,
      document: { schemaVersion: 1, about: '', items: [] },
      createdAt: new Date(Date.UTC(2026, 9, 1, 0, 0, this.clock)).toISOString(),
      deletedAt: null,
      ...row,
    }
    this.collectionRows.set(this.key(profileId, full.id), full)
    return full
  }

  collectionRow(profileId: string, id: string): CloudCollection | undefined {
    return this.collectionRows.get(this.key(profileId, id))
  }

  async fetchCollections(profileId: string): Promise<CloudCollection[]> {
    this.record(`fetchCollections ${profileId}`)
    return [...this.collectionRows.entries()]
      .filter(([key, row]) => key.startsWith(`${profileId}/`) && row.deletedAt === null)
      .map(([, row]) => row)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  }

  async pushCollection(profileId: string, id: string, baseRevision: number, content: CollectionContent | null): Promise<CollectionPushResult> {
    this.record(`pushCollection ${profileId} ${id} base ${baseRevision}${content === null ? ' delete' : ''}`)
    const key = this.key(profileId, id)
    const current = this.collectionRows.get(key)
    if (current === undefined) {
      if (content === null) return { status: 'ok', revision: 0 }
      this.clock += 1
      this.collectionRows.set(key, {
        id,
        revision: 1,
        name: content.name,
        goal: content.goal,
        document: content.document,
        createdAt: new Date(Date.UTC(2026, 9, 30, 0, 0, this.clock)).toISOString(),
        deletedAt: null,
      })
      return { status: 'ok', revision: 1 }
    }
    // A tombstone never changes again: a delete of it is a no-op, a write to it is refused.
    if (current.deletedAt !== null) return content === null ? { status: 'ok', revision: current.revision } : { status: 'conflict', current }
    if (current.revision !== baseRevision) return { status: 'conflict', current }
    const next: CloudCollection =
      content === null
        ? { ...current, revision: current.revision + 1, deletedAt: new Date(Date.UTC(2026, 9, 30, 1, 0, 0)).toISOString() }
        : { ...current, revision: current.revision + 1, name: content.name, goal: content.goal, document: content.document }
    this.collectionRows.set(key, next)
    return { status: 'ok', revision: next.revision }
  }
}
