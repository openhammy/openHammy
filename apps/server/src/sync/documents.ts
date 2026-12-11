import { WorkoutError, collectionDocumentVersion, collectionFromRow, isWellFormedGoal, maximumPlannedIdLength, parseWorkout, workoutToJSON } from '@openhammy/domain'
import { type Db, nextSeq } from '../db'
import { badRequest, conflict, forbidden } from '../errors'
import { timestamp } from '../time'
import { type Json, ID_PATTERN, baseRevision, boolean, day, documentText, idParam, isRecord, optionalText, text } from '../validate'
import { type CollectionDb, type PlanEntryDb, type PushOutcome, type WorkoutDb, wireCollection, wirePlanEntry, wireWorkout } from './rows'

// The three kinds of revisioned document a profile owns: saved workouts, plan entries and custom
// collections. They share the rules the client already follows (docs/ride-sync.md):
//
//  - A write names the revision the device last saw (`base_revision`, 0 for a document it made).
//    It is applied only if that is the stored revision, and then the server stores revision + 1.
//    Otherwise nothing is written and the answer is a conflict carrying the stored row. The server
//    assigns every revision, so a client can't forge one.
//  - A delete is a tombstone: the row stays, stamped with the server's time. A tombstone never
//    changes again. A write to one is a conflict that hands the tombstone back, and deleting it
//    twice is a no-op. A document the server never had can be created already deleted (plan
//    entries) or is simply not stored (workouts and collections).
//  - A document the server doesn't have is created whatever `base_revision` says (a server restored
//    from a backup meets a device as at a first meeting, and nothing the device has is dropped).

/** A canonical document: the workout as the app writes one, or a refusal. */
function workoutDocument(value: unknown): string {
  try {
    return documentText(workoutToJSON(parseWorkout(value)))
  } catch (error) {
    if (error instanceof WorkoutError) throw badRequest('invalid_document')
    throw error
  }
}

// MARK: Saved workouts

interface WorkoutContent {
  name: string
  focus: string
  detail: string
  document: string
}

function readWorkoutContent(body: Json): WorkoutContent {
  return {
    name: text(body, 'name', { min: 1, max: 200, trim: false }),
    focus: text(body, 'focus', { max: 100, trim: false }),
    detail: text(body, 'detail', { max: 2000, trim: false }),
    document: workoutDocument(body['document']),
  }
}

/**
 * `push_workout`. `madeBy` is only ever given by the AI connection, for a workout it creates: it is stored
 * with a new row and never changed afterwards, so a rider's edit of the workout keeps it.
 */
export function pushWorkout(db: Db, now: Date, profileId: string, idValue: string | undefined, body: Json, madeBy: 'ai' | null = null): PushOutcome<ReturnType<typeof wireWorkout>> {
  const id = idParam(idValue)
  const base = baseRevision(body)
  const deleted = boolean(body, 'deleted', false)
  const content = deleted ? null : readWorkoutContent(body)
  const at = timestamp(now)
  return db
    .transaction((): PushOutcome<ReturnType<typeof wireWorkout>> => {
      const current = db.prepare('SELECT * FROM workouts WHERE profile_id = ? AND id = ?').get(profileId, id) as WorkoutDb | undefined
      if (current === undefined) {
        if (content === null) return { status: 'ok', revision: 0 }
        db.prepare(
          `INSERT INTO workouts (profile_id, id, revision, name, focus, detail, document, made_by, created_at, updated_at, deleted_at, seq)
           VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
        ).run(profileId, id, content.name, content.focus, content.detail, content.document, madeBy, at, at, nextSeq(db))
        return { status: 'ok', revision: 1 }
      }
      if (current.deleted_at !== null) return content === null ? { status: 'ok', revision: current.revision } : { status: 'conflict', current: wireWorkout(current) }
      if (current.revision !== base) return { status: 'conflict', current: wireWorkout(current) }
      const revision = current.revision + 1
      if (content === null) {
        db.prepare('UPDATE workouts SET revision = ?, deleted_at = ?, updated_at = ?, seq = ? WHERE profile_id = ? AND id = ?').run(revision, at, at, nextSeq(db), profileId, id)
      } else {
        db.prepare('UPDATE workouts SET revision = ?, name = ?, focus = ?, detail = ?, document = ?, updated_at = ?, seq = ? WHERE profile_id = ? AND id = ?').run(
          revision,
          content.name,
          content.focus,
          content.detail,
          content.document,
          at,
          nextSeq(db),
          profileId,
          id,
        )
      }
      return { status: 'ok', revision }
    })
    .immediate()
}

// MARK: Plan entries

interface PlanContent {
  day: string
  workoutSource: 'library' | 'mine'
  workoutId: string
  name: string
  focus: string
  detail: string
  document: string
  rideId: string | null
  /** undefined: keep the stored origin while the workout stays; null: clear it; otherwise set it. */
  origin: { collectionId: string; itemId: string | null } | null | undefined
}

function readOrigin(value: unknown): PlanContent['origin'] {
  if (value === undefined) return undefined
  if (!isRecord(value)) throw badRequest('invalid_origin')
  if (Object.keys(value).length === 0) return null
  const collectionId = value['collection_id']
  const itemId = value['item_id'] ?? null
  if (typeof collectionId !== 'string' || !ID_PATTERN.test(collectionId)) throw badRequest('invalid_origin')
  if (itemId !== null && (typeof itemId !== 'string' || [...itemId].length > maximumPlannedIdLength)) throw badRequest('invalid_origin')
  return { collectionId, itemId }
}

function readPlanContent(body: Json): PlanContent {
  const source = body['workout_source']
  if (source !== 'library' && source !== 'mine') throw badRequest('invalid_workout_source')
  const rideId = optionalText(body, 'ride_id', { max: 64, pattern: ID_PATTERN })
  return {
    day: day(body, 'day'),
    workoutSource: source,
    workoutId: text(body, 'workout_id', { min: 1, max: maximumPlannedIdLength, trim: false }),
    name: text(body, 'name', { min: 1, max: 200, trim: false }),
    focus: text(body, 'focus', { max: 100, trim: false }),
    detail: text(body, 'detail', { max: 2000, trim: false }),
    document: workoutDocument(body['document']),
    rideId,
    origin: readOrigin(body['origin']),
  }
}

const changesWorkout = (row: PlanEntryDb, content: PlanContent): boolean =>
  row.day !== content.day ||
  row.workout_source !== content.workoutSource ||
  row.workout_id !== content.workoutId ||
  row.name !== content.name ||
  row.focus !== content.focus ||
  row.detail !== content.detail ||
  row.document !== content.document

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'SQLITE_CONSTRAINT_UNIQUE'
}

/**
 * `push_plan_entry`: the whole entry is sent each time, a removal included (`deleted`, with the
 * content kept). A ride rides at most one live entry; a second one is refused as `ride_already_planned`.
 * `madeBy` is only ever given by the AI connection or the intervals.icu sync, for an entry it creates; it is stored with a new row
 * and changed only when the rider disconnects intervals.icu, which makes what was ridden their own. `bySync` is the intervals.icu sync changing an entry it made.
 */
export function pushPlanEntry(db: Db, now: Date, profileId: string, idValue: string | undefined, body: Json, madeBy: 'ai' | 'intervals' | null = null, bySync = false): PushOutcome<ReturnType<typeof wirePlanEntry>> {
  const id = idParam(idValue)
  const base = baseRevision(body)
  const deleted = boolean(body, 'deleted', false)
  const content = readPlanContent(body)
  const at = timestamp(now)
  try {
    return db
      .transaction((): PushOutcome<ReturnType<typeof wirePlanEntry>> => {
        const current = db.prepare('SELECT * FROM plan_entries WHERE profile_id = ? AND id = ?').get(profileId, id) as PlanEntryDb | undefined
        if (!deleted && content.rideId !== null) {
          const taken = db.prepare('SELECT 1 FROM plan_entries WHERE profile_id = ? AND ride_id = ? AND deleted_at IS NULL AND id <> ?').get(profileId, content.rideId, id)
          if (taken !== undefined) throw conflict('ride_already_planned')
        }
        if (current === undefined) {
          db.prepare(
            `INSERT INTO plan_entries (profile_id, id, revision, day, workout_source, workout_id, name, focus, detail, document, ride_id, schema_version,
               collection_id, collection_item_id, made_by, created_at, updated_at, deleted_at, seq)
             VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            profileId,
            id,
            content.day,
            content.workoutSource,
            content.workoutId,
            content.name,
            content.focus,
            content.detail,
            content.document,
            content.rideId,
            content.origin?.collectionId ?? null,
            content.origin?.itemId ?? null,
            madeBy,
            at,
            at,
            deleted ? at : null,
            nextSeq(db),
          )
          return { status: 'ok', revision: 1 }
        }
        if (current.deleted_at !== null) return deleted ? { status: 'ok', revision: current.revision } : { status: 'conflict', current: wirePlanEntry(current) }
        // An entry intervals.icu made is changed only by the intervals.icu sync; the rider rides it, which only links a ride.
        if (!bySync && current.made_by === 'intervals' && (deleted || changesWorkout(current, content))) throw forbidden('owned_by_intervals')
        if (current.revision !== base) return { status: 'conflict', current: wirePlanEntry(current) }
        const revision = current.revision + 1
        // The origin stays while the entry's workout is the same one, goes when another workout replaces it, and `{}` clears it.
        const sameWorkout = current.workout_source === content.workoutSource && current.workout_id === content.workoutId
        const origin =
          content.origin === undefined
            ? sameWorkout
              ? { collectionId: current.collection_id, itemId: current.collection_item_id }
              : { collectionId: null, itemId: null }
            : { collectionId: content.origin?.collectionId ?? null, itemId: content.origin?.itemId ?? null }
        db.prepare(
          `UPDATE plan_entries SET revision = ?, day = ?, workout_source = ?, workout_id = ?, name = ?, focus = ?, detail = ?, document = ?, ride_id = ?,
             collection_id = ?, collection_item_id = ?, updated_at = ?, deleted_at = ?, seq = ? WHERE profile_id = ? AND id = ?`,
        ).run(
          revision,
          content.day,
          content.workoutSource,
          content.workoutId,
          content.name,
          content.focus,
          content.detail,
          content.document,
          content.rideId,
          origin.collectionId,
          origin.itemId,
          at,
          deleted ? at : null,
          nextSeq(db),
          profileId,
          id,
        )
        return { status: 'ok', revision }
      })
      .immediate()
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict('ride_already_planned')
    throw error
  }
}

/**
 * Links a ride the server has just stored to the plan entry it was ridden from, which makes the entry
 * Done. Called inside the ride's own transaction, so the link is there before anything reads the new
 * ride (the intervals.icu upload pairs by it). Only a live entry of the same rider that has no ride, or
 * only a ride the rider deleted, takes it: an entry ridden before keeps its first ride, as two devices'
 * links are joined (`mergeEntries`), and a ride rides at most one live entry. An entry it can't link
 * leaves the ride stored all the same. A new revision, so a device's write from before the link is a
 * conflict that joins the link in rather than undoing it.
 */
export function linkRideToEntry(db: Db, now: Date, profileId: string, entryId: string, rideId: string): void {
  const entry = db.prepare('SELECT ride_id, deleted_at FROM plan_entries WHERE profile_id = ? AND id = ?').get(profileId, entryId) as Pick<PlanEntryDb, 'ride_id' | 'deleted_at'> | undefined
  if (entry === undefined || entry.deleted_at !== null) return
  if (entry.ride_id !== null) {
    const linked = db.prepare('SELECT deleted_at FROM rides WHERE profile_id = ? AND id = ?').get(profileId, entry.ride_id) as { deleted_at: string | null } | undefined
    // A linked ride the server doesn't have yet (another device linked it before uploading it) counts as ridden.
    if (linked === undefined || linked.deleted_at === null) return
  }
  if (db.prepare('SELECT 1 FROM plan_entries WHERE profile_id = ? AND ride_id = ? AND deleted_at IS NULL').get(profileId, rideId) !== undefined) return
  db.prepare('UPDATE plan_entries SET ride_id = ?, revision = revision + 1, updated_at = ?, seq = ? WHERE profile_id = ? AND id = ?').run(rideId, timestamp(now), nextSeq(db), profileId, entryId)
}

// MARK: Custom collections

interface CollectionContent {
  name: string
  goal: string | null
  document: string
}

/**
 * A collection's `document` is an object under 1 MB with its own layout version inside. A layout this server
 * knows (version 1, or none) has to be one the app can read: a description, and up to 100 items that each
 * name where their workout comes from and hold a copy of it. A newer layout is stored as it came, so a newer
 * app's collections survive a server that is behind it.
 */
function readCollectionContent(id: string, body: Json): CollectionContent {
  const goal = optionalText(body, 'goal', { max: 40 })
  if (goal !== null && !isWellFormedGoal(goal)) throw badRequest('invalid_goal')
  const document = body['document']
  if (!isRecord(document)) throw badRequest('invalid_document')
  const name = text(body, 'name', { min: 1, max: 60, trim: false })
  const version = document['schemaVersion'] ?? 1
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) throw badRequest('invalid_document')
  if (version <= collectionDocumentVersion && collectionFromRow({ id, name, goal, document }) === null) throw badRequest('invalid_document')
  return { name, goal, document: documentText(document) }
}

/** `push_collection`. `madeBy` is only ever given by the AI connection, for a collection it creates: stored with a new row, never changed afterwards. */
export function pushCollection(db: Db, now: Date, profileId: string, idValue: string | undefined, body: Json, madeBy: 'ai' | null = null): PushOutcome<ReturnType<typeof wireCollection>> {
  const id = idParam(idValue)
  const base = baseRevision(body)
  const deleted = boolean(body, 'deleted', false)
  const content = deleted ? null : readCollectionContent(id, body)
  const at = timestamp(now)
  return db
    .transaction((): PushOutcome<ReturnType<typeof wireCollection>> => {
      const current = db.prepare('SELECT * FROM collections WHERE profile_id = ? AND id = ?').get(profileId, id) as CollectionDb | undefined
      if (current === undefined) {
        if (content === null) return { status: 'ok', revision: 0 }
        db.prepare(
          `INSERT INTO collections (profile_id, id, revision, name, goal, document, made_by, created_at, updated_at, deleted_at, seq)
           VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, NULL, ?)`,
        ).run(profileId, id, content.name, content.goal, content.document, madeBy, at, at, nextSeq(db))
        return { status: 'ok', revision: 1 }
      }
      if (current.deleted_at !== null) return content === null ? { status: 'ok', revision: current.revision } : { status: 'conflict', current: wireCollection(current) }
      if (current.revision !== base) return { status: 'conflict', current: wireCollection(current) }
      const revision = current.revision + 1
      if (content === null) {
        db.prepare('UPDATE collections SET revision = ?, deleted_at = ?, updated_at = ?, seq = ? WHERE profile_id = ? AND id = ?').run(revision, at, at, nextSeq(db), profileId, id)
      } else {
        db.prepare('UPDATE collections SET revision = ?, name = ?, goal = ?, document = ?, updated_at = ?, seq = ? WHERE profile_id = ? AND id = ?').run(
          revision,
          content.name,
          content.goal,
          content.document,
          at,
          nextSeq(db),
          profileId,
          id,
        )
      }
      return { status: 'ok', revision }
    })
    .immediate()
}
