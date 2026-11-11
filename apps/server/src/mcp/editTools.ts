import {
  CustomCollectionError,
  collectionDocument,
  collectionFromRow,
  makeSources,
  maximumAboutLength,
  maximumNameLength,
  renameCollection,
  sameCollection,
  setCollectionAbout,
  setCollectionGoal,
  workoutToJSON,
} from '@openhammy/domain'
import { recordChange } from '../ai/changes'
import { pushCollection, pushPlanEntry, pushWorkout } from '../sync/documents'
import type { CollectionDb, PlanEntryDb, ProfileDb, WorkoutDb } from '../sync/rows'
import {
  GOAL_KEYS,
  MAXIMUM_DETAIL,
  MAXIMUM_ENTRIES_PER_DAY,
  MAXIMUM_FOCUS,
  MAXIMUM_NAME,
  MAXIMUM_WORKOUT_SECONDS,
  choicesFrom,
  collectionAnswer,
  collectionOf,
  createWorkout,
  dayWithin,
  durationOfSteps,
  planAnswer,
  quoted,
  refused,
  workoutAnswer,
  workoutFrom,
  words,
} from './writeTools'
import { type Tool, type ToolContext, ToolError, catalog, clean, currentFtpWatts, optionalDay, ownWorkouts, required, rider, riderOf, tool } from './tools'

// The tools that change or remove an item the AI created itself. They are the only ones that do, and the AI's
// own items are the only ones they can reach: a row is the AI's if `made_by` is 'ai' (set when an AI app created
// it, never by anything else), and every other workout, plan entry and ride is refused. Each tool names the
// revision it read (`base_revision`) and is refused if the item changed since. A change is written through the
// same push the app uses and, in the same transaction, kept with what the item was before, so the rider can undo
// it from the token's Activity sheet (ai/changes.ts). Nothing here reaches a ride, FTP or setting.

const WHERE_TO_UNDO = 'The rider can undo it from Settings, AI connection, Activity.'

const baseRevision = {
  type: 'integer',
  minimum: 1,
  description: 'The "revision" you last read for this item (get_workout, get_plan, or the answer that made it). If the item changed since, the call is refused so nothing is overwritten.',
}

/** The revision the AI says it read. */
function baseRevisionOf(args: Record<string, unknown>): number {
  const value = args['base_revision']
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw new ToolError('base_revision is required: the revision you last read, as a whole number from 1.')
  return value
}

function checkRevision(kind: string, current: number, base: number): void {
  if (current !== base) throw new ToolError(`The ${kind} is at revision ${current} now, not ${base}: it changed since you read it. Read it again and decide again.`)
}

// MARK: Workouts

/** One of the rider's own workouts that an AI made, including one already deleted; refuses the rider's own. */
function aiWorkoutRow(context: ToolContext, profile: ProfileDb, id: string): WorkoutDb {
  const row = context.db.prepare('SELECT * FROM workouts WHERE profile_id = ? AND id = ?').get(profile.id, id) as WorkoutDb | undefined
  if (row === undefined) throw new ToolError('No such workout of this rider’s own: use list_workouts for the ids.')
  if (row.made_by !== 'ai') throw new ToolError('This workout is not one an AI made, so it is not yours to change: only the rider can change it. Make a new workout with create_workout instead.')
  return row
}

const workoutBody = (row: WorkoutDb) => ({ name: row.name, focus: row.focus, detail: row.detail, document: JSON.parse(row.document) as unknown })

const stepsProperty = (createWorkout.inputSchema['properties'] as Record<string, unknown>)['steps']

const updateWorkout = tool({
  name: 'update_workout',
  title: 'Change a workout you made',
  description:
    'Changes the name, focus, notes or steps of a workout in the rider’s own workouts that an AI made (marked "ai" in made_by). A workout the rider made, and any library workout, cannot be changed: make a new one with create_workout. ' +
    'Send base_revision, the revision you read; if the workout changed since, the call is refused. Send only what changes; "steps" replaces all the steps. ' +
    'Plan entries already made from the workout keep their own copy and do not change. The change is logged with what the workout was, and the rider can undo it in one tap.',
  edits: true,
  inputSchema: {
    type: 'object',
    properties: {
      rider,
      workout_id: { type: 'string', maxLength: 200, description: 'The workout’s id, from list_workouts.' },
      base_revision: baseRevision,
      name: { type: 'string', minLength: 1, maxLength: MAXIMUM_NAME, description: 'The new name.' },
      focus: { type: 'string', maxLength: MAXIMUM_FOCUS, description: 'The new focus.' },
      detail: { type: 'string', maxLength: MAXIMUM_DETAIL, description: 'The new notes.' },
      steps: stepsProperty,
    },
    required: ['workout_id', 'base_revision'],
    additionalProperties: false,
  },
  run: (context, args) => {
    const profile = riderOf(context, args)
    const id = required(args, 'workout_id')
    const base = baseRevisionOf(args)
    if (['name', 'focus', 'detail', 'steps'].every((key) => args[key] === undefined)) throw new ToolError('Send at least one of name, focus, detail or steps to change.')
    const row = aiWorkoutRow(context, profile, id)
    if (row.deleted_at !== null) throw new ToolError('The rider deleted this workout, so it cannot be changed. Make a new one with create_workout.')
    checkRevision('workout', row.revision, base)
    const name = args['name'] === undefined ? row.name : words(args, 'name', MAXIMUM_NAME)
    const focus = args['focus'] === undefined ? row.focus : words(args, 'focus', MAXIMUM_FOCUS, 'Custom') || 'Custom'
    const detail = args['detail'] === undefined ? row.detail : words(args, 'detail', MAXIMUM_DETAIL, '')
    let document: unknown = JSON.parse(row.document)
    if (args['steps'] !== undefined) {
      const workout = workoutFrom(args['steps'])
      if (durationOfSteps(workout) > MAXIMUM_WORKOUT_SECONDS) throw new ToolError(`A workout can last at most ${MAXIMUM_WORKOUT_SECONDS / 3600} hours.`)
      document = workoutToJSON(workout)
    }
    const ftp = currentFtpWatts(context, profile.id)
    const answer = (changed: boolean, current: WorkoutDb) => ({
      rider: { id: profile.id, name: clean(profile.name, 80) },
      changed,
      workout: workoutAnswer(context, current, ftp),
      ...(changed ? { note: WHERE_TO_UNDO } : { note: 'Nothing differed, so nothing was changed.' }),
    })
    if (name === row.name && focus === row.focus && detail === row.detail && JSON.stringify(document) === JSON.stringify(JSON.parse(row.document))) {
      return { data: answer(false, row), riderId: profile.id }
    }
    context.db
      .transaction(() => {
        try {
          const outcome = pushWorkout(context.db, context.now, profile.id, id, { base_revision: base, name, focus, detail, document })
          if (outcome.status === 'conflict') throw new ToolError('The workout changed while you were editing it. Read it again and decide again.')
          recordChange(context.db, context.now, {
            tokenId: context.tokenId,
            tool: 'update_workout',
            profileId: profile.id,
            kind: 'workout',
            action: 'update',
            itemId: id,
            summary: `Changed workout ${quoted(row.name)}`,
            previous: workoutBody(row),
            revisionBefore: row.revision,
            revisionAfter: outcome.revision,
          })
        } catch (error) {
          refused(error)
        }
      })
      .immediate()
    const updated = context.db.prepare('SELECT * FROM workouts WHERE profile_id = ? AND id = ?').get(profile.id, id) as WorkoutDb
    return { data: answer(true, updated), riderId: profile.id, detail: `Changed workout ${quoted(row.name)} (revision ${row.revision} → ${updated.revision})` }
  },
})

const deleteWorkout = tool({
  name: 'delete_workout',
  title: 'Delete a workout you made',
  description:
    'Deletes a workout in the rider’s own workouts that an AI made. A workout the rider made, and any library workout, cannot be deleted. Send base_revision, the revision you read. ' +
    'Plan entries already made from it keep their own copy. The rider can undo it in one tap, and it then comes back as a copy.',
  edits: true,
  inputSchema: {
    type: 'object',
    properties: { rider, workout_id: { type: 'string', maxLength: 200, description: 'The workout’s id, from list_workouts.' }, base_revision: baseRevision },
    required: ['workout_id', 'base_revision'],
    additionalProperties: false,
  },
  run: (context, args) => {
    const profile = riderOf(context, args)
    const id = required(args, 'workout_id')
    const base = baseRevisionOf(args)
    const row = aiWorkoutRow(context, profile, id)
    const answer = (deleted: boolean, note: string) => ({ rider: { id: profile.id, name: clean(profile.name, 80) }, deleted, workout_id: id, note })
    if (row.deleted_at !== null) return { data: answer(false, 'It is deleted already.'), riderId: profile.id }
    checkRevision('workout', row.revision, base)
    context.db
      .transaction(() => {
        try {
          const outcome = pushWorkout(context.db, context.now, profile.id, id, { base_revision: base, deleted: true })
          if (outcome.status === 'conflict') throw new ToolError('The workout changed while you were deleting it. Read it again and decide again.')
          recordChange(context.db, context.now, {
            tokenId: context.tokenId,
            tool: 'delete_workout',
            profileId: profile.id,
            kind: 'workout',
            action: 'remove',
            itemId: id,
            summary: `Deleted workout ${quoted(row.name)}`,
            previous: workoutBody(row),
            revisionBefore: row.revision,
            revisionAfter: outcome.revision,
          })
        } catch (error) {
          refused(error)
        }
      })
      .immediate()
    return { data: answer(true, WHERE_TO_UNDO), riderId: profile.id, detail: `Deleted workout ${quoted(row.name)} (was revision ${row.revision})` }
  },
})

// MARK: Plan entries

/** One plan entry of the rider's that an AI made, including one already removed; refuses the rider's own and any that was ridden. */
function aiEntryRow(context: ToolContext, profile: ProfileDb, id: string): PlanEntryDb {
  const row = context.db.prepare('SELECT * FROM plan_entries WHERE profile_id = ? AND id = ?').get(profile.id, id) as PlanEntryDb | undefined
  if (row === undefined) throw new ToolError('No such plan entry of this rider’s: use get_plan for the ids.')
  if (row.made_by !== 'ai') throw new ToolError('This plan entry is not one an AI made, so it is not yours to move or remove: only the rider can. Ask the rider, or add a new entry with schedule_workout.')
  return row
}

function livingEntry(context: ToolContext, profile: ProfileDb, args: Record<string, unknown>): { row: PlanEntryDb; base: number } {
  const row = aiEntryRow(context, profile, required(args, 'entry_id'))
  const base = baseRevisionOf(args)
  if (row.deleted_at !== null) throw new ToolError('This plan entry was removed already.')
  if (row.ride_id !== null) throw new ToolError('This plan entry was ridden: it is part of the rider’s history and cannot be moved or removed.')
  checkRevision('plan entry', row.revision, base)
  return { row, base }
}

const entryBody = (row: PlanEntryDb) => ({
  day: row.day,
  workout_source: row.workout_source,
  workout_id: row.workout_id,
  name: row.name,
  focus: row.focus,
  detail: row.detail,
  document: JSON.parse(row.document) as unknown,
  ride_id: row.ride_id,
  ...(row.collection_id === null ? {} : { origin: { collection_id: row.collection_id, item_id: row.collection_item_id } }),
})

const entryProperties = {
  rider,
  entry_id: { type: 'string', maxLength: 64, description: 'The plan entry’s id, from get_plan or the answer that added it.' },
  base_revision: baseRevision,
}

const movePlanEntry = tool({
  name: 'move_plan_entry',
  title: 'Move a plan entry you added',
  description:
    'Moves a plan entry that an AI added (marked "ai" in made_by) to another day. An entry the rider added, or one they have ridden, cannot be moved. Send base_revision, the revision you read. ' +
    'The day is from a week back to a year ahead. The change is logged with the day it was on, and the rider can undo it in one tap.',
  edits: true,
  inputSchema: {
    type: 'object',
    properties: { ...entryProperties, day: { ...optionalDay('The new day, YYYY-MM-DD, from a week back to a year ahead.') } },
    required: ['entry_id', 'base_revision', 'day'],
    additionalProperties: false,
  },
  run: (context, args) => {
    const profile = riderOf(context, args)
    const { row, base } = livingEntry(context, profile, args)
    const day = dayWithin(context, args)
    const answer = (moved: boolean, current: PlanEntryDb, note: string) => ({ rider: { id: profile.id, name: clean(profile.name, 80) }, moved, entry: planAnswer(current), note })
    if (day === row.day) return { data: answer(false, row, `It is on ${day} already.`), riderId: profile.id }
    const onDay = (context.db.prepare('SELECT COUNT(*) AS n FROM plan_entries WHERE profile_id = ? AND deleted_at IS NULL AND day = ?').get(profile.id, day) as { n: number }).n
    if (onDay >= MAXIMUM_ENTRIES_PER_DAY) throw new ToolError(`${day} already has ${MAXIMUM_ENTRIES_PER_DAY} workouts planned.`)
    context.db
      .transaction(() => {
        try {
          const outcome = pushPlanEntry(context.db, context.now, profile.id, row.id, { ...entryBody(row), day, base_revision: base, deleted: false })
          if (outcome.status === 'conflict') throw new ToolError('The plan entry changed while you were moving it. Read the plan again and decide again.')
          recordChange(context.db, context.now, {
            tokenId: context.tokenId,
            tool: 'move_plan_entry',
            profileId: profile.id,
            kind: 'plan_entry',
            action: 'move',
            itemId: row.id,
            summary: `Moved ${quoted(row.name)} from ${row.day} to ${day}`,
            previous: entryBody(row),
            revisionBefore: row.revision,
            revisionAfter: outcome.revision,
          })
        } catch (error) {
          refused(error)
        }
      })
      .immediate()
    const moved = context.db.prepare('SELECT * FROM plan_entries WHERE profile_id = ? AND id = ?').get(profile.id, row.id) as PlanEntryDb
    return { data: answer(true, moved, WHERE_TO_UNDO), riderId: profile.id, detail: `Moved ${quoted(row.name)} from ${row.day} to ${day} (revision ${row.revision} → ${moved.revision})` }
  },
})

const removePlanEntry = tool({
  name: 'remove_plan_entry',
  title: 'Remove a plan entry you added',
  description:
    'Removes a plan entry that an AI added (marked "ai" in made_by) from the plan. An entry the rider added, or one they have ridden, cannot be removed. Send base_revision, the revision you read. ' +
    'The rider can undo it in one tap, and it then comes back as a new entry on the same day.',
  edits: true,
  inputSchema: { type: 'object', properties: entryProperties, required: ['entry_id', 'base_revision'], additionalProperties: false },
  run: (context, args) => {
    const profile = riderOf(context, args)
    const entryId = required(args, 'entry_id')
    const early = aiEntryRow(context, profile, entryId)
    if (early.deleted_at !== null) {
      return { data: { rider: { id: profile.id, name: clean(profile.name, 80) }, removed: false, entry_id: entryId, note: 'It is removed already.' }, riderId: profile.id }
    }
    const { row, base } = livingEntry(context, profile, args)
    context.db
      .transaction(() => {
        try {
          const outcome = pushPlanEntry(context.db, context.now, profile.id, row.id, { ...entryBody(row), base_revision: base, deleted: true })
          if (outcome.status === 'conflict') throw new ToolError('The plan entry changed while you were removing it. Read the plan again and decide again.')
          recordChange(context.db, context.now, {
            tokenId: context.tokenId,
            tool: 'remove_plan_entry',
            profileId: profile.id,
            kind: 'plan_entry',
            action: 'remove',
            itemId: row.id,
            summary: `Removed ${quoted(row.name)} on ${row.day}`,
            previous: entryBody(row),
            revisionBefore: row.revision,
            revisionAfter: outcome.revision,
          })
        } catch (error) {
          refused(error)
        }
      })
      .immediate()
    return {
      data: { rider: { id: profile.id, name: clean(profile.name, 80) }, removed: true, entry_id: row.id, note: WHERE_TO_UNDO },
      riderId: profile.id,
      detail: `Removed ${quoted(row.name)} on ${row.day} (was revision ${row.revision})`,
    }
  },
})

// MARK: Collections

/** One of the rider's custom collections that an AI made, including one already deleted; refuses the rider's own. */
function aiCollectionRow(context: ToolContext, profile: ProfileDb, id: string): CollectionDb {
  const row = context.db.prepare('SELECT * FROM collections WHERE profile_id = ? AND id = ?').get(profile.id, id) as CollectionDb | undefined
  if (row === undefined) throw new ToolError('No such collection of this rider’s own: use list_collections for the ids.')
  if (row.made_by !== 'ai') throw new ToolError('This collection is not one an AI made, so it is not yours to change: only the rider can change it. Make a new collection with create_collection instead.')
  return row
}

const collectionBody = (row: CollectionDb) => ({ name: row.name, goal: row.goal, document: JSON.parse(row.document) as unknown })

const collectionProperties = {
  rider,
  collection_id: { type: 'string', maxLength: 64, description: 'The collection’s id, from list_collections.' },
  base_revision: baseRevision,
}

const updateCollection = tool({
  name: 'update_collection',
  title: 'Change a collection you made',
  description:
    'Changes the name, description, goal or workouts of a custom collection that an AI made (marked "ai" in made_by). A collection the rider made, and any premade one, cannot be changed: make a new one with create_collection. ' +
    'Send base_revision, the revision you read; if the collection changed since, the call is refused. Send only what changes; "workouts" replaces the whole list (the same format as create_collection) and an empty "goal" clears it. ' +
    'Plans already made from the collection keep their entries. The change is logged with what the collection was, and the rider can undo it in one tap.',
  edits: true,
  inputSchema: {
    type: 'object',
    properties: {
      ...collectionProperties,
      name: { type: 'string', minLength: 1, maxLength: maximumNameLength, description: 'The new name.' },
      description: { type: 'string', maxLength: maximumAboutLength, description: 'The new description.' },
      goal: { type: 'string', enum: [...GOAL_KEYS, ''], description: 'The new goal; an empty text clears it.' },
      workouts: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          properties: { workout_id: { type: 'string', maxLength: 200 }, source: { type: 'string', enum: ['library', 'mine'] } },
          required: ['workout_id'],
          additionalProperties: false,
        },
        description: 'All of the collection’s workouts, in order, replacing the list it has.',
      },
    },
    required: ['collection_id', 'base_revision'],
    additionalProperties: false,
  },
  run: (context, args) => {
    const profile = riderOf(context, args)
    const id = required(args, 'collection_id')
    const base = baseRevisionOf(args)
    if (['name', 'description', 'goal', 'workouts'].every((key) => args[key] === undefined)) throw new ToolError('Send at least one of name, description, goal or workouts to change.')
    const row = aiCollectionRow(context, profile, id)
    if (row.deleted_at !== null) throw new ToolError('The rider deleted this collection, so it cannot be changed. Make a new one with create_collection.')
    checkRevision('collection', row.revision, base)
    const held = collectionFromRow({ id: row.id, name: row.name, goal: row.goal, document: JSON.parse(row.document), madeBy: row.made_by })
    if (held === null) throw new ToolError('openHammy cannot read this collection, so it cannot be changed.')
    const mine = ownWorkouts(context, profile.id)
    let next = held
    try {
      if (args['name'] !== undefined) next = renameCollection(next, words(args, 'name', maximumNameLength))
      if (args['description'] !== undefined) next = setCollectionAbout(next, words(args, 'description', maximumAboutLength, ''))
      if (args['goal'] !== undefined) {
        const goal = words(args, 'goal', 40, '')
        if (goal !== '' && !GOAL_KEYS.includes(goal)) throw new ToolError(`goal must be one of ${GOAL_KEYS.join(', ')}, or empty to clear it.`)
        next = setCollectionGoal(next, goal === '' ? null : goal)
      }
      if (args['workouts'] !== undefined) next = { ...collectionOf(id, { name: next.name, about: next.about, goal: next.goal, choices: choicesFrom(args['workouts']) }, mine), madeBy: 'ai' }
    } catch (error) {
      if (error instanceof CustomCollectionError) throw new ToolError(error.message)
      throw error
    }
    const sources = makeSources({ mine, curated: catalog().library, catalog: catalog().collections })
    const answer = (changed: boolean, revision: number, note: string) => ({ rider: { id: profile.id, name: clean(profile.name, 80) }, changed, collection: collectionAnswer(changed ? next : held, sources, revision), note })
    if (sameCollection(held, next)) return { data: answer(false, row.revision, 'Nothing differed, so nothing was changed.'), riderId: profile.id }
    const revisionAfter = context.db
      .transaction(() => {
        try {
          const outcome = pushCollection(context.db, context.now, profile.id, id, { base_revision: base, name: next.name, goal: next.goal, document: collectionDocument(next) })
          if (outcome.status === 'conflict') throw new ToolError('The collection changed while you were editing it. Read it again and decide again.')
          recordChange(context.db, context.now, {
            tokenId: context.tokenId,
            tool: 'update_collection',
            profileId: profile.id,
            kind: 'collection',
            action: 'update',
            itemId: id,
            summary: `Changed collection ${quoted(row.name)}`,
            previous: collectionBody(row),
            revisionBefore: row.revision,
            revisionAfter: outcome.revision,
          })
          return outcome.revision
        } catch (error) {
          return refused(error)
        }
      })
      .immediate()
    return { data: answer(true, revisionAfter, WHERE_TO_UNDO), riderId: profile.id, detail: `Changed collection ${quoted(row.name)} (revision ${row.revision} → ${revisionAfter})` }
  },
})

const deleteCollection = tool({
  name: 'delete_collection',
  title: 'Delete a collection you made',
  description:
    'Deletes a custom collection that an AI made. A collection the rider made, and any premade one, cannot be deleted. Send base_revision, the revision you read. ' +
    'Plan entries already made from it stay on the plan. The rider can undo it in one tap, and it then comes back as a copy.',
  edits: true,
  inputSchema: { type: 'object', properties: collectionProperties, required: ['collection_id', 'base_revision'], additionalProperties: false },
  run: (context, args) => {
    const profile = riderOf(context, args)
    const id = required(args, 'collection_id')
    const base = baseRevisionOf(args)
    const row = aiCollectionRow(context, profile, id)
    const answer = (deleted: boolean, note: string) => ({ rider: { id: profile.id, name: clean(profile.name, 80) }, deleted, collection_id: id, note })
    if (row.deleted_at !== null) return { data: answer(false, 'It is deleted already.'), riderId: profile.id }
    checkRevision('collection', row.revision, base)
    context.db
      .transaction(() => {
        try {
          const outcome = pushCollection(context.db, context.now, profile.id, id, { base_revision: base, deleted: true })
          if (outcome.status === 'conflict') throw new ToolError('The collection changed while you were deleting it. Read it again and decide again.')
          recordChange(context.db, context.now, {
            tokenId: context.tokenId,
            tool: 'delete_collection',
            profileId: profile.id,
            kind: 'collection',
            action: 'remove',
            itemId: id,
            summary: `Deleted collection ${quoted(row.name)}`,
            previous: collectionBody(row),
            revisionBefore: row.revision,
            revisionAfter: outcome.revision,
          })
        } catch (error) {
          refused(error)
        }
      })
      .immediate()
    return { data: answer(true, WHERE_TO_UNDO), riderId: profile.id, detail: `Deleted collection ${quoted(row.name)} (was revision ${row.revision})` }
  },
})

/** The tools that change or remove what the AI itself made. */
export const EDIT_TOOLS: readonly Tool[] = [updateWorkout, deleteWorkout, movePlanEntry, removePlanEntry, updateCollection, deleteCollection]
