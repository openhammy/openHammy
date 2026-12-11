import { randomUUID } from 'node:crypto'
import {
  type CollectionItem,
  type CollectionItemSource,
  type CustomCollection,
  type LibraryWorkout,
  type Step,
  CustomCollectionError,
  GOALS,
  WorkoutError,
  addDays,
  addItem,
  collectionDocument,
  collectionFromRow,
  collectionSourceOf,
  flatten,
  isEditable,
  listingOf,
  makeCollection,
  makeSources,
  makeWorkout,
  maximumAboutLength,
  maximumItems,
  maximumNameLength,
  named,
  parsePlanDay,
  parseWorkout,
  planDayOf,
  resolvedItems,
  workoutToJSON,
} from '@openhammy/domain'
import { ApiError } from '../errors'
import { pushCollection, pushPlanEntry, pushWorkout } from '../sync/documents'
import type { CollectionDb, PlanEntryDb, ProfileDb, WorkoutDb } from '../sync/rows'
import { ID_PATTERN, isRecord } from '../validate'
import {
  type Tool,
  type ToolContext,
  ToolError,
  catalog,
  clean,
  currentFtpWatts,
  dayArgument,
  optionalDay,
  ownWorkouts,
  required,
  rider,
  riderOf,
  seconds,
  text,
  tool,
} from './tools'

// The tools that create. They only ever add: an AI app can make a workout, put a workout on the plan and make a
// custom collection. Changing or removing one of them later is editTools.ts, only for a row made here. A row made here
// is marked as made by an AI ('ai' in `made_by`) so the app shows it. They write through the same push the app uses
// (`pushWorkout`, `pushPlanEntry`, `pushCollection`), as a new row at revision 1, so sync, the changes feed and the rider's own edits and deletes
// work on it as on any other row. None of it touches a ride: a ride is recorded in the browser that rides it.

export const MAXIMUM_NAME = 200
export const MAXIMUM_FOCUS = 100
export const MAXIMUM_DETAIL = 2000
const MAXIMUM_STEP_NAME = 100
const MAXIMUM_TOP_STEPS = 100
const MAXIMUM_STEP_SECONDS = 6 * 60 * 60
export const MAXIMUM_WORKOUT_SECONDS = 8 * 60 * 60
/** Targets are fractions of FTP (0.75 is 75%); anything above three times FTP is a mistake of units, not a workout. */
const MAXIMUM_TARGET = 3
const MAXIMUM_OWN_WORKOUTS = 500
const MAXIMUM_OWN_COLLECTIONS = 100
export const MAXIMUM_ENTRIES_PER_DAY = 10
/** The most plan entries one plan_week call adds: enough for a whole plan put back in one call. */
const MAXIMUM_WEEK_ENTRIES = 100
const DAYS_BACK = 7
const DAYS_AHEAD = 366

// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/gu

const length = (value: string): number => Array.from(value).length

/** Words an AI typed, as the household will read them: trimmed, with no control or hidden characters, within a length. */
export function words(args: Record<string, unknown>, key: string, maximum: number, fallback?: string): string {
  const value = args[key]
  if (value === undefined || value === null) {
    if (fallback === undefined) throw new ToolError(`${key} is required.`)
    return fallback
  }
  if (typeof value !== 'string') throw new ToolError(`${key} must be text.`)
  const result = value.replace(HIDDEN, '').trim()
  if (length(result) > maximum) throw new ToolError(`${key} must be at most ${maximum} characters.`)
  if (fallback === undefined && result === '') throw new ToolError(`${key} is required.`)
  return result
}

/** The id a retry repeats: one the AI chose, or a new one. */
function idArgument(args: Record<string, unknown>): string {
  const value = text(args, 'id', 64)
  if (value === undefined || value === '') return randomUUID()
  if (!ID_PATTERN.test(value)) throw new ToolError('id must be 1 to 64 letters, digits, "-" or "_".')
  return value
}

export const quoted = (value: string): string => `“${clean(value, 80)}”`

/** The first few of a list in words, for the log, which keeps a few hundred characters: “A” on a day, “B” on a day and 47 more. */
export const firstFew = (lines: readonly string[]): string => (lines.length > 3 ? `${lines.slice(0, 3).join(', ')} and ${lines.length - 3} more` : lines.join(', '))

// MARK: A workout from steps

const MESSAGES: Record<string, string> = {
  invalidDuration: 'Every steady or ramp step needs "seconds" greater than 0.',
  invalidTarget: 'A target must be a number of at least 0: a fraction of FTP, where 0.75 is 75%.',
  invalidCadence: 'A cadence must be a number of rpm, or {"min": …, "max": …} with min no more than max.',
  arithmeticOverflow: 'The steps are too long to add up.',
  invalidStructure: 'The steps are not in the workout format: each is {"type":"steady","seconds":n,"target":x}, {"type":"ramp","seconds":n,"from":x,"to":y} or {"type":"repeat","times":n,"steps":[…]}.',
  unsupportedVersion: 'The workout format is not supported.',
  invalidFTP: 'The steps are not valid.',
  invalidPosition: 'The steps are not valid.',
}

/** Walks the steps the AI sent and refuses what the app would not ride or edit, with a message it can act on. */
function checkSteps(steps: readonly Step[], path: string): void {
  steps.forEach((step, index) => {
    const where = `${path}[${index}]`
    if (step.type === 'repeat') {
      if (!Number.isInteger(step.times) || step.times < 1 || step.times > 50) throw new ToolError(`${where}: "times" must be a whole number from 1 to 50.`)
      if (step.steps.length === 0) throw new ToolError(`${where}: a repeat needs at least one step in "steps".`)
      checkSteps(step.steps, `${where}.steps`)
      return
    }
    if (!Number.isInteger(step.seconds) || step.seconds < 1 || step.seconds > MAXIMUM_STEP_SECONDS) throw new ToolError(`${where}: "seconds" must be a whole number from 1 to ${MAXIMUM_STEP_SECONDS}.`)
    const targets = step.type === 'steady' ? [step.target] : [step.from, step.to]
    for (const target of targets) {
      if (!Number.isFinite(target) || target < 0 || target > MAXIMUM_TARGET) throw new ToolError(`${where}: targets are fractions of FTP from 0 to ${MAXIMUM_TARGET}, where 0.75 means 75% of FTP.`)
    }
    if (step.name !== undefined && length(step.name) > MAXIMUM_STEP_NAME) throw new ToolError(`${where}: "name" must be at most ${MAXIMUM_STEP_NAME} characters.`)
  })
}

/** Cleans the names of the steps, which are words an AI typed. */
function cleanedNames(steps: readonly Step[]): Step[] {
  return steps.map((step) => (step.type === 'repeat' ? { ...step, steps: cleanedNames(step.steps) } : named(step, step.name === undefined ? undefined : step.name.replace(HIDDEN, ''))))
}

/** The workout document for steps an AI sent: relative to FTP, as the app's editor makes them, or a refusal that says what to fix. */
export function workoutFrom(value: unknown) {
  if (!Array.isArray(value) || value.length === 0) throw new ToolError('steps is required: a list of at least one step.')
  if (value.length > MAXIMUM_TOP_STEPS) throw new ToolError(`steps can hold at most ${MAXIMUM_TOP_STEPS} steps at the top level; use a repeat for intervals.`)
  try {
    const parsed = parseWorkout({ schemaVersion: 1, structure: { targetMode: 'relative', tolerance: 0.05, steps: value } })
    checkSteps(parsed.structure.steps, 'steps')
    const steps = cleanedNames(parsed.structure.steps)
    flatten(makeWorkout(steps, 'relative'))
    if (!isEditable(steps)) throw new ToolError('These steps are too many or too deeply nested: use at most 8 levels and 10,000 blocks once repeats are counted.')
    return makeWorkout(steps, 'relative')
  } catch (error) {
    if (error instanceof WorkoutError) throw new ToolError(MESSAGES[error.kind] ?? 'The steps are not valid.')
    throw error
  }
}

const sameDocument = (row: WorkoutDb, name: string, focus: string, detail: string, document: string): boolean =>
  row.name === name && row.focus === focus && row.detail === detail && JSON.stringify(JSON.parse(row.document)) === document

export function workoutAnswer(context: ToolContext, row: WorkoutDb, ftp: number | null) {
  const workout = ownWorkouts(context, row.profile_id).find((candidate) => candidate.id === row.id)
  return {
    id: row.id,
    source: 'mine' as const,
    name: clean(row.name, 200),
    focus: clean(row.focus, 200),
    duration_seconds: workout === undefined ? null : seconds(workout),
    planned_training_stress: workout === undefined ? null : listingOf(workout, ftp).plannedTSS,
    revision: row.revision,
    made_by: row.made_by === 'ai' ? 'ai' : null,
  }
}

/** Raised for the one failure the push can have that the AI can act on: the app refused what the tool had checked. */
export function refused(error: unknown): never {
  if (error instanceof ApiError) throw new ToolError(`openHammy refused it (${error.code}).`)
  throw error
}

export const createWorkout = tool({
  name: 'create_workout',
  title: 'Create a workout',
  description:
    'Adds a new workout to a rider’s own workouts, marked in the app as made by an AI. It only adds; to change or delete a workout the AI made, there are update_workout and delete_workout. ' +
    'Steps are as get_workout shows them: {"type":"steady","seconds":n,"target":x}, {"type":"ramp","seconds":n,"from":x,"to":y} or {"type":"repeat","times":n,"steps":[…]}, ' +
    'with targets as fractions of FTP (0.75 is 75% of FTP). Send an "id" of your own choosing and a retry with the same id returns the workout already made instead of making a second one.',
  creates: true,
  idempotent: false,
  inputSchema: {
    type: 'object',
    properties: {
      rider,
      id: { type: 'string', maxLength: 64, pattern: '^[A-Za-z0-9_-]{1,64}$', description: 'Your own id for this workout (letters, digits, "-" and "_"), so that a retry does not make it twice. Left out, one is made.' },
      name: { type: 'string', minLength: 1, maxLength: MAXIMUM_NAME, description: 'The workout’s name.' },
      focus: { type: 'string', maxLength: MAXIMUM_FOCUS, description: 'What it trains, in a word or two, such as "Threshold". Default "Custom".' },
      detail: { type: 'string', maxLength: MAXIMUM_DETAIL, description: 'A sentence or two about the workout. Optional.' },
      steps: {
        type: 'array',
        minItems: 1,
        maxItems: MAXIMUM_TOP_STEPS,
        description: 'The workout’s steps, in order. A "repeat" step holds its own "steps" and runs them "times" times (1 to 50). Seconds are whole numbers; targets are fractions of FTP, 0 to 3.',
        items: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: ['steady', 'ramp', 'repeat'] },
            seconds: { type: 'integer', minimum: 1, maximum: MAXIMUM_STEP_SECONDS },
            target: { type: 'number', minimum: 0, maximum: MAXIMUM_TARGET, description: 'For "steady": the power as a fraction of FTP.' },
            from: { type: 'number', minimum: 0, maximum: MAXIMUM_TARGET, description: 'For "ramp": the power at the start, as a fraction of FTP.' },
            to: { type: 'number', minimum: 0, maximum: MAXIMUM_TARGET, description: 'For "ramp": the power at the end, as a fraction of FTP.' },
            times: { type: 'integer', minimum: 1, maximum: 50, description: 'For "repeat": how many times its steps run.' },
            steps: { type: 'array', items: { type: 'object' }, description: 'For "repeat": the steps it runs, in the same format.' },
            name: { type: 'string', maxLength: MAXIMUM_STEP_NAME, description: 'A name for a steady or ramp step, such as "Warm up".' },
            free: { type: 'boolean', description: 'For "steady": true makes it a free ride block. The trainer leaves ERG and the rider sets the resistance with virtual gears; "target" is then only an aim, counted in the planned load. Leave it out for an ordinary step.' },
            cadence: { description: 'A cadence hint in rpm: one number, or {"min": n, "max": n}.' },
          },
          required: ['type'],
          additionalProperties: false,
        },
      },
    },
    required: ['name', 'steps'],
    additionalProperties: false,
  },
  run: (context, args) => {
    const profile = riderOf(context, args)
    const name = words(args, 'name', MAXIMUM_NAME)
    const focus = words(args, 'focus', MAXIMUM_FOCUS, 'Custom') || 'Custom'
    const detail = words(args, 'detail', MAXIMUM_DETAIL, '')
    const workout = workoutFrom(args['steps'])
    const document = workoutToJSON(workout)
    const id = idArgument(args)
    const existing = context.db.prepare('SELECT * FROM workouts WHERE profile_id = ? AND id = ?').get(profile.id, id) as WorkoutDb | undefined
    const ftp = currentFtpWatts(context, profile.id)
    if (existing !== undefined) {
      // A retry: the same id with the same content is the same workout. Anything else on that id is not the AI's to touch.
      if (existing.made_by !== 'ai') throw new ToolError('That id is already used by another workout. Choose another id.')
      if (existing.deleted_at !== null) throw new ToolError('A workout with that id was made and then deleted by the rider. Choose another id to make it again.')
      if (!sameDocument(existing, name, focus, detail, JSON.stringify(document))) throw new ToolError('A workout with that id already exists with different content. To change a workout you made, use update_workout; or choose another id.')
      return {
        data: { rider: { id: profile.id, name: clean(profile.name, 80) }, created: false, workout: workoutAnswer(context, existing, ftp) },
        riderId: profile.id,
        detail: `Workout ${quoted(existing.name)} was already made`,
      }
    }
    const live = (context.db.prepare('SELECT COUNT(*) AS n FROM workouts WHERE profile_id = ? AND deleted_at IS NULL').get(profile.id) as { n: number }).n
    if (live >= MAXIMUM_OWN_WORKOUTS) throw new ToolError(`This rider already has ${MAXIMUM_OWN_WORKOUTS} workouts: the rider has to delete some before another can be made.`)
    if (durationOfSteps(workout) > MAXIMUM_WORKOUT_SECONDS) throw new ToolError(`A workout can last at most ${MAXIMUM_WORKOUT_SECONDS / 3600} hours.`)
    try {
      pushWorkout(context.db, context.now, profile.id, id, { base_revision: 0, name, focus, detail, document }, 'ai')
    } catch (error) {
      refused(error)
    }
    const row = context.db.prepare('SELECT * FROM workouts WHERE profile_id = ? AND id = ?').get(profile.id, id) as WorkoutDb
    return {
      data: { rider: { id: profile.id, name: clean(profile.name, 80) }, created: true, workout: workoutAnswer(context, row, ftp) },
      riderId: profile.id,
      detail: `Workout ${quoted(name)}`,
    }
  },
})

export function durationOfSteps(workout: ReturnType<typeof makeWorkout>): number {
  const total = (steps: readonly Step[]): number => steps.reduce((sum, step) => sum + (step.type === 'repeat' ? step.times * total(step.steps) : step.seconds), 0)
  return total(workout.structure.steps)
}

// MARK: A plan entry

/** The workout a plan entry stands for: one of the rider's own, or a curated one. */
function planned(context: ToolContext, profile: ProfileDb, id: string, source: string | undefined): { workout: LibraryWorkout; from: 'library' | 'mine' } {
  if (source !== undefined && source !== 'library' && source !== 'mine') throw new ToolError('source must be library or mine.')
  if (source !== 'library') {
    const own = ownWorkouts(context, profile.id).find((workout) => workout.id === id)
    if (own !== undefined) return { workout: own, from: 'mine' }
  }
  if (source !== 'mine') {
    const curated = catalog().library.find((workout) => workout.id === id)
    if (curated !== undefined) return { workout: curated, from: 'library' }
  }
  throw new ToolError('No such workout for this rider: use list_workouts for the ids, or create_workout first.')
}

export function dayWithin(context: ToolContext, args: Record<string, unknown>): string {
  const day = dayArgument(args, 'day')
  if (day === undefined) throw new ToolError('day is required, written YYYY-MM-DD.')
  if (parsePlanDay(day) !== day) throw new ToolError('day must be a real day, written YYYY-MM-DD.')
  const today = planDayOf(context.now)
  if (day < addDays(today, -DAYS_BACK) || day > addDays(today, DAYS_AHEAD)) throw new ToolError(`day must be from ${DAYS_BACK} days back to a year ahead of today (${today}).`)
  return day
}

export function planAnswer(row: PlanEntryDb) {
  return { id: row.id, day: row.day, workout_id: row.workout_id, workout_source: row.workout_source, workout_name: clean(row.name, 200), revision: row.revision, made_by: row.made_by === 'ai' ? 'ai' : null }
}

/** Puts one workout on one day. The same entry asked for again (by id, or the same workout on the same day that an AI already planned) is returned, not added again. */
function schedule(context: ToolContext, profile: ProfileDb, args: Record<string, unknown>): { created: boolean; row: PlanEntryDb } {
  const day = dayWithin(context, args)
  const workoutId = required(args, 'workout_id')
  const { workout, from } = planned(context, profile, workoutId, text(args, 'source', 10))
  const id = idArgument(args)
  const find = (sql: string, ...values: string[]) => context.db.prepare(sql).get(profile.id, ...values) as PlanEntryDb | undefined
  const byId = find('SELECT * FROM plan_entries WHERE profile_id = ? AND id = ?', id)
  if (byId !== undefined) {
    if (byId.made_by !== 'ai') throw new ToolError('That id is already used by another plan entry. Choose another id.')
    if (byId.deleted_at !== null) throw new ToolError('An entry with that id was made and then removed by the rider. Choose another id to plan it again.')
    if (byId.day !== day || byId.workout_id !== workoutId) throw new ToolError('An entry with that id already exists for another day or workout. To move an entry you added, use move_plan_entry; or choose another id.')
    return { created: false, row: byId }
  }
  const again = find("SELECT * FROM plan_entries WHERE profile_id = ? AND deleted_at IS NULL AND made_by = 'ai' AND day = ? AND workout_source = ? AND workout_id = ? ORDER BY created_at, id LIMIT 1", day, from, workoutId)
  if (again !== undefined) return { created: false, row: again }
  const onDay = (context.db.prepare('SELECT COUNT(*) AS n FROM plan_entries WHERE profile_id = ? AND deleted_at IS NULL AND day = ?').get(profile.id, day) as { n: number }).n
  if (onDay >= MAXIMUM_ENTRIES_PER_DAY) throw new ToolError(`${day} already has ${MAXIMUM_ENTRIES_PER_DAY} workouts planned.`)
  try {
    pushPlanEntry(
      context.db,
      context.now,
      profile.id,
      id,
      { base_revision: 0, day, workout_source: from, workout_id: workout.id, name: workout.name, focus: workout.focus, detail: workout.detail, document: workoutToJSON(workout.document), ride_id: null, deleted: false },
      'ai',
    )
  } catch (error) {
    refused(error)
  }
  return { created: true, row: find('SELECT * FROM plan_entries WHERE profile_id = ? AND id = ?', id) as PlanEntryDb }
}

const scheduleWorkout = tool({
  name: 'schedule_workout',
  title: 'Put a workout on the plan',
  description:
    'Adds a workout to a rider’s training plan on a day, marked in the app as made by an AI. The workout is a library workout or one of the rider’s own, including one just made with create_workout. ' +
    'It only adds; to move or remove an entry the AI added, there are move_plan_entry and remove_plan_entry. Asking again for the same workout on the same day returns the entry already there; an "id" of your own choosing makes a retry safe too. ' +
    'To add more than a couple of entries, use plan_week: one call for all of them.',
  creates: true,
  inputSchema: {
    type: 'object',
    properties: {
      rider,
      day: { ...optionalDay('The day, YYYY-MM-DD, from a week back to a year ahead.') },
      workout_id: { type: 'string', maxLength: 200, description: 'The workout’s id, from list_workouts or create_workout.' },
      source: { type: 'string', enum: ['library', 'mine'], description: 'Where the workout is; by default the rider’s own workouts first, then the library.' },
      id: { type: 'string', maxLength: 64, pattern: '^[A-Za-z0-9_-]{1,64}$', description: 'Your own id for this plan entry, so that a retry does not add it twice. Left out, one is made.' },
    },
    required: ['day', 'workout_id'],
    additionalProperties: false,
  },
  run: (context, args) => {
    const profile = riderOf(context, args)
    const { created, row } = schedule(context, profile, args)
    return {
      data: { rider: { id: profile.id, name: clean(profile.name, 80) }, created, entry: planAnswer(row) },
      riderId: profile.id,
      detail: `${quoted(row.name)} on ${row.day}${created ? '' : ' (already planned)'}`,
    }
  },
})

const planWeek = tool({
  name: 'plan_week',
  title: 'Put many workouts on the plan',
  description:
    `Adds up to ${MAXIMUM_WEEK_ENTRIES} workouts to a rider’s plan in one call, each as schedule_workout would, marked in the app as made by an AI. Despite its name it is not only for one week: the days can be any days from a week back to a year ahead, ` +
    'so a whole plan of many weeks goes in one call. Use this instead of many schedule_workout calls. Either all of them are added or none is: if one entry is refused, the answer says which and nothing was added. ' +
    'It only adds. The answer lists each entry and whether it was added now or was already there; an "id" of your own choosing on an entry makes a retry safe.',
  creates: true,
  inputSchema: {
    type: 'object',
    properties: {
      rider,
      entries: {
        type: 'array',
        minItems: 1,
        maxItems: MAXIMUM_WEEK_ENTRIES,
        items: {
          type: 'object',
          properties: {
            day: optionalDay('The day, YYYY-MM-DD.'),
            workout_id: { type: 'string', maxLength: 200 },
            source: { type: 'string', enum: ['library', 'mine'] },
            id: { type: 'string', maxLength: 64, pattern: '^[A-Za-z0-9_-]{1,64}$' },
          },
          required: ['day', 'workout_id'],
          additionalProperties: false,
        },
      },
    },
    required: ['entries'],
    additionalProperties: false,
  },
  run: (context, args) => {
    const profile = riderOf(context, args)
    const entries = args['entries']
    if (!Array.isArray(entries) || entries.length === 0) throw new ToolError('entries is required: a list of at least one entry.')
    if (entries.length > MAXIMUM_WEEK_ENTRIES) throw new ToolError(`entries can hold at most ${MAXIMUM_WEEK_ENTRIES} entries.`)
    const added = context.db
      .transaction(() =>
        entries.map((entry: unknown, index) => {
          if (!isRecord(entry)) throw new ToolError(`entries[${index}] must be an object with day and workout_id.`)
          try {
            return schedule(context, profile, entry)
          } catch (error) {
            if (error instanceof ToolError) throw new ToolError(`entries[${index}]: ${error.message} Nothing was added.`)
            throw error
          }
        }),
      )
      .immediate()
    const fresh = added.filter((entry) => entry.created).length
    return {
      data: { rider: { id: profile.id, name: clean(profile.name, 80) }, added: fresh, entries: added.map(({ created, row }) => ({ ...planAnswer(row), created })) },
      riderId: profile.id,
      detail: `${fresh} plan ${fresh === 1 ? 'entry' : 'entries'}: ${firstFew(added.map(({ row }) => `${quoted(row.name)} on ${row.day}`))}`,
    }
  },
})

// MARK: A custom collection

export const GOAL_KEYS = GOALS.map((goal) => goal.key)

interface Choice {
  readonly id: string
  readonly source: 'library' | 'mine' | undefined
}

/** The workouts an AI listed for a collection, in order: each is a workout id, with where to look if it matters. */
export function choicesFrom(value: unknown): Choice[] {
  if (!Array.isArray(value) || value.length === 0) throw new ToolError('workouts is required: a list of at least one workout.')
  if (value.length > maximumItems) throw new ToolError(`workouts can hold at most ${maximumItems} workouts.`)
  return value.map((entry: unknown, index): Choice => {
    if (!isRecord(entry)) throw new ToolError(`workouts[${index}] must be an object with workout_id.`)
    const id = entry['workout_id']
    if (typeof id !== 'string' || id === '' || id.length > 200) throw new ToolError(`workouts[${index}]: workout_id is required.`)
    const source = entry['source']
    if (source !== undefined && source !== 'library' && source !== 'mine') throw new ToolError(`workouts[${index}]: source must be library or mine.`)
    return { id, source }
  })
}

interface Asked {
  readonly name: string
  readonly about: string
  readonly goal: string | null
  readonly choices: readonly Choice[]
}

/** What the AI asked for, by the rules of the app's own editor: a name of up to 60 characters, a description of up to 500, up to 100 workouts. */
function askedOf(args: Record<string, unknown>): Asked {
  const name = words(args, 'name', maximumNameLength)
  const about = words(args, 'description', maximumAboutLength, '')
  const goal = words(args, 'goal', 40, '')
  if (goal !== '' && !GOAL_KEYS.includes(goal)) throw new ToolError(`goal must be one of ${GOAL_KEYS.join(', ')}, or left out.`)
  return { name, about, goal: goal === '' ? null : goal, choices: choicesFrom(args['workouts']) }
}

/** The collection the AI asked for, with each workout found among the rider's own and the library's. */
export function collectionOf(id: string, asked: Asked, mine: readonly LibraryWorkout[]): CustomCollection {
  const curated = catalog().library
  const sources = makeSources({ mine, curated, catalog: catalog().collections })
  try {
    let collection = makeCollection({ id, name: asked.name, about: asked.about, goal: asked.goal })
    asked.choices.forEach((choice, index) => {
      const found: LibraryWorkout | undefined =
        (choice.source === 'library' ? undefined : mine.find((workout) => workout.id === choice.id)) ?? (choice.source === 'mine' ? undefined : curated.find((workout) => workout.id === choice.id))
      if (found === undefined) throw new ToolError(`workouts[${index}]: no such workout for this rider: use list_workouts for the ids, or create_workout first.`)
      // Item ids follow from the collection's id and the place in the list, so a retry builds the very same collection.
      collection = addItem(collection, collectionSourceOf(found), sources, { id: `${id}-${index + 1}` }).collection
    })
    return collection
  } catch (error) {
    if (error instanceof CustomCollectionError) throw new ToolError(error.message)
    throw error
  }
}

/** Whether an item was made from this choice, read from the item's own reference so a workout deleted since does not matter. */
function madeFrom(source: CollectionItemSource, choice: Choice): boolean {
  switch (source.kind) {
    case 'mine':
      return choice.source !== 'library' && choice.id === source.id
    case 'curated':
      return choice.source !== 'mine' && choice.id === source.id
    case 'test':
      return choice.source !== 'mine' && catalog().library.find((workout) => workout.id === choice.id)?.test === source.test
    case 'catalog':
      return false
  }
}

/** Whether a collection is the one asked for: the same name, description, goal and workouts in the same order. Its saved copies of the workouts are the app's to keep. */
function sameChoice(held: CustomCollection, asked: Asked): boolean {
  return (
    held.name === asked.name &&
    held.about === asked.about &&
    held.goal === asked.goal &&
    held.items.length === asked.choices.length &&
    held.items.every((item: CollectionItem, index) => madeFrom(item.source, asked.choices[index]!))
  )
}

export function collectionAnswer(collection: CustomCollection, sources: ReturnType<typeof makeSources>, revision: number) {
  const items = resolvedItems(collection, sources)
  return {
    id: collection.id,
    revision,
    name: clean(collection.name, 200),
    description: clean(collection.about),
    goal: collection.goal,
    workout_count: items.length,
    duration_seconds: items.reduce((sum, item) => sum + durationOfSteps(item.workout.workout), 0),
    workouts: items.map((item) => ({ workout_id: item.workout.id, source: item.workout.source, name: clean(item.workout.name, 200) })),
    made_by: collection.madeBy === 'ai' ? 'ai' : null,
  }
}

const createCollection = tool({
  name: 'create_collection',
  title: 'Create a collection',
  description:
    'Adds a new custom collection to a rider’s own collections, marked in the app as made by an AI: a named list of workouts in order, with an optional description and goal, that the rider can put on their plan from the app, ' +
    'where it is split into weeks to fit the days they train. The workouts are library workouts or the rider’s own, including ones just made with create_workout. ' +
    'It only adds; to change or delete a collection the AI made, there are update_collection and delete_collection. Send an "id" of your own choosing and a retry with the same id returns the collection already made instead of making a second one.',
  creates: true,
  idempotent: false,
  inputSchema: {
    type: 'object',
    properties: {
      rider,
      id: { type: 'string', maxLength: 64, pattern: '^[A-Za-z0-9_-]{1,64}$', description: 'Your own id for this collection (letters, digits, "-" and "_"), so that a retry does not make it twice. Left out, one is made.' },
      name: { type: 'string', minLength: 1, maxLength: maximumNameLength, description: 'The collection’s name.' },
      description: { type: 'string', maxLength: maximumAboutLength, description: 'A sentence or two about the collection. Optional.' },
      goal: { type: 'string', enum: GOAL_KEYS, description: 'What the collection is for, if it is for one of the rider’s goals. Optional.' },
      workouts: {
        type: 'array',
        minItems: 1,
        maxItems: maximumItems,
        description: 'The workouts, in the order they are ridden. The same workout may appear more than once.',
        items: {
          type: 'object',
          properties: {
            workout_id: { type: 'string', maxLength: 200, description: 'The workout’s id, from list_workouts or create_workout.' },
            source: { type: 'string', enum: ['library', 'mine'], description: 'Where the workout is; by default the rider’s own workouts first, then the library.' },
          },
          required: ['workout_id'],
          additionalProperties: false,
        },
      },
    },
    required: ['name', 'workouts'],
    additionalProperties: false,
  },
  run: (context, args) => {
    const profile = riderOf(context, args)
    const id = idArgument(args)
    const asked = askedOf(args)
    const mine = ownWorkouts(context, profile.id)
    const sources = makeSources({ mine, curated: catalog().library, catalog: catalog().collections })
    const existing = context.db.prepare('SELECT * FROM collections WHERE profile_id = ? AND id = ?').get(profile.id, id) as CollectionDb | undefined
    if (existing !== undefined) {
      // A retry: the same id with the same content is the same collection. Anything else on that id is not the AI's to touch.
      if (existing.made_by !== 'ai') throw new ToolError('That id is already used by another collection. Choose another id.')
      if (existing.deleted_at !== null) throw new ToolError('A collection with that id was made and then deleted by the rider. Choose another id to make it again.')
      const held = collectionFromRow({ id: existing.id, name: existing.name, goal: existing.goal, document: JSON.parse(existing.document), madeBy: existing.made_by })
      if (held === null || !sameChoice(held, asked)) throw new ToolError('A collection with that id already exists with different content. To change a collection you made, use update_collection; or choose another id.')
      return {
        data: { rider: { id: profile.id, name: clean(profile.name, 80) }, created: false, collection: collectionAnswer(held, sources, existing.revision) },
        riderId: profile.id,
        detail: `Collection ${quoted(existing.name)} was already made`,
      }
    }
    const live = (context.db.prepare('SELECT COUNT(*) AS n FROM collections WHERE profile_id = ? AND deleted_at IS NULL').get(profile.id) as { n: number }).n
    if (live >= MAXIMUM_OWN_COLLECTIONS) throw new ToolError(`This rider already has ${MAXIMUM_OWN_COLLECTIONS} collections: the rider has to delete some before another can be made.`)
    const collection = collectionOf(id, asked, mine)
    try {
      pushCollection(context.db, context.now, profile.id, id, { base_revision: 0, name: collection.name, goal: collection.goal, document: collectionDocument(collection) }, 'ai')
    } catch (error) {
      refused(error)
    }
    const row = context.db.prepare('SELECT * FROM collections WHERE profile_id = ? AND id = ?').get(profile.id, id) as CollectionDb
    const made = collectionFromRow({ id: row.id, name: row.name, goal: row.goal, document: JSON.parse(row.document), madeBy: row.made_by })
    if (made === null) throw new ToolError('openHammy could not keep that collection.')
    return {
      data: { rider: { id: profile.id, name: clean(profile.name, 80) }, created: true, collection: collectionAnswer(made, sources, row.revision) },
      riderId: profile.id,
      detail: `Collection ${quoted(made.name)} with ${made.items.length} ${made.items.length === 1 ? 'workout' : 'workouts'}`,
    }
  },
})

/** The tools that create, and nothing else that writes. */
export const WRITE_TOOLS: readonly Tool[] = [createWorkout, scheduleWorkout, planWeek, createCollection]
