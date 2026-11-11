import { randomUUID } from 'node:crypto'
import type { Db } from '../db'
import { ApiError, notFound } from '../errors'
import { pushCollection, pushPlanEntry, pushWorkout } from '../sync/documents'
import type { CollectionDb, PlanEntryDb, WorkoutDb } from '../sync/rows'
import { timestamp } from '../time'
import { isRecord } from '../validate'
import { AUDIT_SHOWN } from './tokens'

// What an AI app changed in an item it had created (a workout, a plan entry), kept so the rider can undo it
// in one tap on the token's Activity sheet. A change is made through the same push the app uses; undoing it is
// the same push again with what the item was before. Nothing here can touch an item the AI did not create.

export type ChangeKind = 'workout' | 'plan_entry' | 'collection'
export type ChangeAction = 'update' | 'move' | 'remove'

export interface ChangeRecord {
  readonly tokenId: string
  readonly tool: string
  readonly profileId: string
  readonly kind: ChangeKind
  readonly action: ChangeAction
  readonly itemId: string
  /** In a few words, such as `Changed workout “Sweet spot”`. */
  readonly summary: string
  /** The item's content before the change, as the push for that kind takes it. */
  readonly previous: Record<string, unknown>
  readonly revisionBefore: number
  readonly revisionAfter: number
}

/** The longest summary the list keeps. */
export const MAXIMUM_SUMMARY = 300

interface ChangeRow {
  id: number
  token_id: string
  at: string
  tool: string
  profile_id: string
  kind: ChangeKind
  action: ChangeAction
  item_id: string
  summary: string
  previous: string
  revision_before: number
  revision_after: number
  undone_at: string | null
  restored_id: string | null
}

/** Keeps one change. Call it in the transaction that made the change, so a change that did not happen is never listed. */
export function recordChange(db: Db, now: Date, change: ChangeRecord): void {
  db.prepare(
    `INSERT INTO ai_changes (token_id, at, tool, profile_id, kind, action, item_id, summary, previous, revision_before, revision_after)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    change.tokenId,
    timestamp(now),
    change.tool.slice(0, 64),
    change.profileId,
    change.kind,
    change.action,
    change.itemId,
    Array.from(change.summary).slice(0, MAXIMUM_SUMMARY).join(''),
    JSON.stringify(change.previous),
    change.revisionBefore,
    change.revisionAfter,
  )
}

/** `available`: it can be undone. `undone`: it was. `changed`: the item was changed since (by the rider, or by the AI again), so undoing would lose that. */
export type ChangeState = 'available' | 'undone' | 'changed'

export interface ChangeEntry {
  readonly id: number
  readonly at: string
  readonly tool: string
  readonly riderId: string
  readonly kind: ChangeKind
  readonly action: ChangeAction
  readonly summary: string
  readonly state: ChangeState
}

const liveWorkout = (db: Db, row: ChangeRow): WorkoutDb | undefined =>
  db.prepare('SELECT * FROM workouts WHERE profile_id = ? AND id = ?').get(row.profile_id, row.item_id) as WorkoutDb | undefined

const livePlanEntry = (db: Db, row: ChangeRow): PlanEntryDb | undefined =>
  db.prepare('SELECT * FROM plan_entries WHERE profile_id = ? AND id = ?').get(row.profile_id, row.item_id) as PlanEntryDb | undefined

const liveCollection = (db: Db, row: ChangeRow): CollectionDb | undefined =>
  db.prepare('SELECT * FROM collections WHERE profile_id = ? AND id = ?').get(row.profile_id, row.item_id) as CollectionDb | undefined

/** The item as it is now, when it is still the one the change left: not changed or removed since. */
function untouched(db: Db, row: ChangeRow): boolean {
  if (row.action === 'remove') return true
  const current = undoers[row.kind]?.current(db, row)
  return current !== undefined && current.deleted_at === null && current.revision === row.revision_after
}

export function stateOf(db: Db, row: ChangeRow): ChangeState {
  if (row.undone_at !== null) return 'undone'
  return untouched(db, row) ? 'available' : 'changed'
}

/** The newest changes a token made, newest first. */
export function recentChanges(db: Db, tokenId: string): ChangeEntry[] {
  const rows = db.prepare('SELECT * FROM ai_changes WHERE token_id = ? ORDER BY id DESC LIMIT ?').all(tokenId, AUDIT_SHOWN) as ChangeRow[]
  return rows.map((row) => ({ id: row.id, at: row.at, tool: row.tool, riderId: row.profile_id, kind: row.kind, action: row.action, summary: row.summary, state: stateOf(db, row) }))
}

/** How a kind of item is put back: given the change and what the item was, it makes the push that undoes it. */
interface Undoer {
  /** The item as it is now. */
  readonly current: (db: Db, row: ChangeRow) => { revision: number; deleted_at: string | null } | undefined
  /** Puts the item back the way it was, at the revision it has now. */
  readonly update: (db: Db, now: Date, row: ChangeRow, previous: Record<string, unknown>) => void
  /** Makes a copy of an item that was removed, under a new id. */
  readonly restore: (db: Db, now: Date, row: ChangeRow, previous: Record<string, unknown>, newId: string) => void
}

const undoers: Partial<Record<ChangeKind, Undoer>> = {
  workout: {
    current: (db, row) => liveWorkout(db, row),
    update: (db, now, row, previous) => {
      const current = liveWorkout(db, row)!
      pushWorkout(db, now, row.profile_id, row.item_id, { ...previous, base_revision: current.revision, deleted: false })
    },
    restore: (db, now, row, previous, newId) => {
      pushWorkout(db, now, row.profile_id, newId, { ...previous, base_revision: 0, deleted: false }, 'ai')
    },
  },
  collection: {
    current: (db, row) => liveCollection(db, row),
    update: (db, now, row, previous) => {
      const current = liveCollection(db, row)!
      pushCollection(db, now, row.profile_id, row.item_id, { ...previous, base_revision: current.revision, deleted: false })
    },
    restore: (db, now, row, previous, newId) => {
      pushCollection(db, now, row.profile_id, newId, { ...previous, base_revision: 0, deleted: false }, 'ai')
    },
  },
  plan_entry: {
    current: (db, row) => livePlanEntry(db, row),
    update: (db, now, row, previous) => {
      const current = livePlanEntry(db, row)!
      pushPlanEntry(db, now, row.profile_id, row.item_id, { ...previous, base_revision: current.revision, deleted: false })
    },
    restore: (db, now, row, previous, newId) => {
      pushPlanEntry(db, now, row.profile_id, newId, { ...previous, base_revision: 0, deleted: false }, 'ai')
    },
  },
}

export interface Undone {
  /** For the removal of an item: the id of the copy that was made, since a removed item's own id stays removed. */
  readonly restoredId: string | null
}

/**
 * Puts an item back the way it was before a change. A change is undone once, and only while the item is still
 * as the change left it: if the rider (or the AI again) changed it since, nothing is written and the answer is
 * `409 changed_since`. An item that was removed comes back as a copy under a new id, because a removed item's id
 * is a tombstone that never changes (docs/ride-sync.md).
 */
export function undoChange(db: Db, now: Date, tokenId: string, changeId: number): Undone {
  return db
    .transaction((): Undone => {
      const row = db.prepare('SELECT * FROM ai_changes WHERE id = ? AND token_id = ?').get(changeId, tokenId) as ChangeRow | undefined
      if (row === undefined) throw notFound('unknown_change')
      if (row.undone_at !== null) throw new ApiError(409, 'already_undone')
      const undoer = undoers[row.kind]
      if (undoer === undefined) throw new ApiError(409, 'cannot_undo')
      if (!untouched(db, row)) throw new ApiError(409, 'changed_since')
      const parsed: unknown = JSON.parse(row.previous)
      if (!isRecord(parsed)) throw new ApiError(409, 'cannot_undo')
      let restoredId: string | null = null
      if (row.action === 'remove') {
        restoredId = randomUUID()
        undoer.restore(db, now, row, parsed, restoredId)
      } else {
        undoer.update(db, now, row, parsed)
      }
      db.prepare('UPDATE ai_changes SET undone_at = ?, restored_id = ? WHERE id = ?').run(timestamp(now), restoredId, row.id)
      return { restoredId }
    })
    .immediate()
}
