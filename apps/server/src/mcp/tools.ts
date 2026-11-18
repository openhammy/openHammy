import catalogFile from '@openhammy/catalog/catalog.json'
import {
  type Catalog,
  type CustomCollection,
  type FtpEntry,
  type HeartRateConsent,
  type LibraryWorkout,
  type PlanEntry,
  type ProfileDetails,
  type Timestamp,
  addDays,
  collectionFromRow,
  currentFtp,
  detailsFromRow,
  durationOf,
  ftpHistory,
  goalInfo,
  keepsHeartRate,
  listingOf,
  makeSources,
  makeWorkout,
  metricsOf,
  resolvedItems,
  nameKey,
  normalizeTimestamp,
  parseCatalog,
  parsePlanDay,
  parseWorkout,
  planDayOf,
  plannedMetrics,
  statusOf,
  steady,
  weekStartOf,
  workoutToJSON,
} from '@openhammy/domain'
import { weeklyLoad } from '@openhammy/domain/weeklyLoad'
import { pendingSuggestions } from '../ai/suggestions'
import type { Db } from '../db'
import { type CollectionDb, type DetailsDb, type PlanEntryDb, type ProfileDb, type RideDb, type WorkoutDb, wireDetails } from '../sync/rows'
import { isRecord } from '../validate'

/** What a tool call works with: the database and the time. */
export interface ToolContext {
  readonly db: Db
  readonly now: Date
  /** The access token the call came with, for the log of what it changed. */
  readonly tokenId: string
}

/** A refusal the AI can read and act on (a rider that does not exist, a date that is not one). It is a tool result with `isError`, not a protocol error. */
export class ToolError extends Error {}

export interface ToolResult {
  /** What the tool answers, as JSON. */
  readonly data: unknown
  /** The rider the call was about, for the log. */
  readonly riderId: string | null
  /** For a tool that created something: what it made, in a few words, for the log. */
  readonly detail?: string
}

export interface Tool {
  readonly name: string
  readonly title: string
  readonly description: string
  readonly inputSchema: Record<string, unknown>
  /** True for a tool that adds something to openHammy. Such a tool only ever creates: nothing is changed or deleted. */
  readonly creates?: boolean
  /** True for a tool that changes or removes an item the AI created itself. It is logged with what the item was before, so the rider can undo it. */
  readonly edits?: boolean
  /** False for a tool where asking again can add a second thing. Every other tool is idempotent. */
  readonly idempotent?: boolean
  readonly run: (context: ToolContext, args: Record<string, unknown>) => ToolResult
}

// MARK: Text that riders typed

const MAXIMUM_TEXT = 2000
// Control characters, and the invisible and direction-changing characters that can hide text from a person reading it.
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/gu

/**
 * Words a household typed (a workout's name, its notes) as they go to the AI: without control or hidden
 * characters, and at most 2,000 characters. They are only ever returned as the value of a field.
 */
export function clean(value: string, maximum = MAXIMUM_TEXT): string {
  const text = value.replace(HIDDEN, '')
  const letters = Array.from(text)
  return letters.length > maximum ? `${letters.slice(0, maximum - 1).join('')}…` : text
}

const cleanOrNull = (value: string | null, maximum?: number): string | null => (value === null ? null : clean(value, maximum))

// MARK: Reading arguments

export function text(args: Record<string, unknown>, key: string, maximum = 200): string | undefined {
  const value = args[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string' || value.length > maximum) throw new ToolError(`${key} must be text.`)
  return value
}

export function required(args: Record<string, unknown>, key: string): string {
  const value = text(args, key)
  if (value === undefined || value === '') throw new ToolError(`${key} is required.`)
  return value
}

export function dayArgument(args: Record<string, unknown>, key: string): string | undefined {
  const value = text(args, key, 10)
  if (value === undefined) return undefined
  if (parsePlanDay(value) === null) throw new ToolError(`${key} must be a day written YYYY-MM-DD.`)
  return value
}

export function count(args: Record<string, unknown>, key: string, fallback: number, minimum: number, maximum: number): number {
  const value = args[key]
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || value > maximum) throw new ToolError(`${key} must be a whole number from ${minimum} to ${maximum}.`)
  return value
}

// MARK: Riders

function riders(context: ToolContext): ProfileDb[] {
  return context.db.prepare('SELECT * FROM profiles ORDER BY slot').all() as ProfileDb[]
}

/** The rider a call is about: named by id or by name. Left out, it is the only rider in the household. */
export function riderOf(context: ToolContext, args: Record<string, unknown>): ProfileDb {
  const all = riders(context)
  const named = text(args, 'rider', 80)?.trim()
  if (named === undefined || named === '') {
    if (all.length === 1) return all[0]!
    throw new ToolError('rider is required: use list_riders to see the riders.')
  }
  const key = nameKey(named)
  const found = all.find((profile) => profile.id === named) ?? all.find((profile) => profile.name_key === key)
  if (found === undefined) throw new ToolError('No such rider: use list_riders to see the riders.')
  return found
}

function detailsOf(context: ToolContext, profileId: string): ProfileDetails | null {
  const row = context.db.prepare('SELECT * FROM profile_details WHERE profile_id = ?').get(profileId) as DetailsDb | undefined
  return row === undefined ? null : (detailsFromRow(wireDetails(row))?.details ?? null)
}

export const consentOf = (context: ToolContext, profileId: string): HeartRateConsent | null => detailsOf(context, profileId)?.heartRateConsent ?? null

function ftpOf(context: ToolContext, profileId: string): FtpEntry[] {
  const rows = context.db.prepare('SELECT id, entry_date, watts FROM ftp_entries WHERE profile_id = ? ORDER BY created_at, id').all(profileId) as { id: string; entry_date: string; watts: number }[]
  return rows.map((row) => ({ id: row.id, date: row.entry_date, watts: row.watts }))
}

export const currentFtpWatts = (context: ToolContext, profileId: string): number | null => currentFtp(ftpOf(context, profileId), context.now)?.watts ?? null

// MARK: Rides

type Figures = Record<string, unknown>

export function figures(row: RideDb): Figures {
  try {
    const value: unknown = JSON.parse(row.summary ?? 'null')
    return isRecord(value) ? value : {}
  } catch {
    return {}
  }
}

const figure = (summary: Figures, key: string): number | null => {
  const value = summary[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export const rounded = (value: number | null, places = 0): number | null => (value === null ? null : Math.round(value * 10 ** places) / 10 ** places)

/** A ride in a list, and the start of a ride on its own. Heart rate is in it only when the rider's heart-rate setting lets it leave the account. */
function rideSummary(row: RideDb, consent: HeartRateConsent | null): Record<string, unknown> {
  const summary = figures(row)
  const startedAt: Timestamp | null = row.started_at === null ? null : normalizeTimestamp(row.started_at)
  const heartRate = startedAt !== null && keepsHeartRate(consent, startedAt)
  return {
    id: row.id,
    started_at: row.started_at,
    workout_name: cleanOrNull(row.workout_name, 200),
    workout_id: cleanOrNull(row.workout_id, 200),
    ending: row.ending,
    duration_seconds: rounded(row.duration_seconds),
    ftp_watts: row.ftp_watts,
    average_power_watts: rounded(figure(summary, 'averagePower')),
    normalized_power_watts: rounded(figure(summary, 'normalizedPower')),
    intensity_factor: rounded(figure(summary, 'intensityFactor'), 2),
    training_stress_score: rounded(figure(summary, 'trainingStressScore')),
    work_kilojoules: rounded(figure(summary, 'workKilojoules')),
    average_cadence_rpm: rounded(figure(summary, 'averageCadence')),
    heart_rate_included: heartRate,
    ...(heartRate ? { average_heart_rate_bpm: rounded(figure(summary, 'averageHeartRate')), maximum_heart_rate_bpm: rounded(figure(summary, 'maximumHeartRate')) } : {}),
  }
}

export function liveRides(context: ToolContext, profileId: string, from?: string, to?: string, limit = 1000): RideDb[] {
  const clauses = ['profile_id = ?', 'deleted_at IS NULL']
  const values: (string | number)[] = [profileId]
  if (from !== undefined) {
    clauses.push('started_at >= ?')
    values.push(`${from}T00:00:00.000000Z`)
  }
  if (to !== undefined) {
    clauses.push('started_at < ?')
    values.push(`${addDays(to, 1)}T00:00:00.000000Z`)
  }
  return context.db.prepare(`SELECT * FROM rides WHERE ${clauses.join(' AND ')} ORDER BY started_at DESC LIMIT ?`).all(...values, limit) as RideDb[]
}

function stepsOf(row: RideDb): unknown[] {
  try {
    const value: unknown = JSON.parse(row.step_results ?? 'null')
    const steps = isRecord(value) ? value['steps'] : undefined
    if (!Array.isArray(steps)) return []
    return steps.flatMap((step: unknown) => {
      if (!isRecord(step)) return []
      const number = (key: string): number | null => (typeof step[key] === 'number' && Number.isFinite(step[key]) ? (step[key] as number) : null)
      return [
        {
          index: number('index'),
          status: typeof step['status'] === 'string' ? clean(step['status'], 20) : null,
          start_seconds: number('startSeconds'),
          end_seconds: number('endSeconds'),
          target_start_watts: rounded(number('targetStartWatts')),
          target_end_watts: rounded(number('targetEndWatts')),
          average_power_watts: rounded(number('averagePower')),
          normalized_power_watts: rounded(number('normalizedPower')),
          time_in_target_band: rounded(number('timeInBand'), 2),
        },
      ]
    })
  } catch {
    return []
  }
}

// MARK: Workouts

let catalogCache: Catalog | null = null
export function catalog(): Catalog {
  catalogCache ??= parseCatalog(catalogFile as unknown)
  return catalogCache
}

function ownWorkout(row: WorkoutDb): LibraryWorkout | null {
  try {
    return { id: row.id, name: row.name, focus: row.focus, detail: row.detail, document: parseWorkout(JSON.parse(row.document)), test: null, openEnded: false, curated: false }
  } catch {
    return null
  }
}

export function ownWorkouts(context: ToolContext, profileId: string): LibraryWorkout[] {
  const rows = context.db.prepare('SELECT * FROM workouts WHERE profile_id = ? AND deleted_at IS NULL ORDER BY created_at, id').all(profileId) as WorkoutDb[]
  return rows.flatMap((row) => {
    const workout = ownWorkout(row)
    return workout === null ? [] : [workout]
  })
}

/** The rider's live custom collections, oldest first, as the app reads them (one it cannot read is left out). */
function ownCollections(context: ToolContext, profileId: string): CustomCollection[] {
  const rows = context.db.prepare('SELECT * FROM collections WHERE profile_id = ? AND deleted_at IS NULL ORDER BY created_at, id').all(profileId) as CollectionDb[]
  return rows.flatMap((row) => {
    try {
      const collection = collectionFromRow({ id: row.id, name: row.name, goal: row.goal, document: JSON.parse(row.document), madeBy: row.made_by })
      return collection === null ? [] : [collection]
    } catch {
      return []
    }
  })
}

/** The revision and the maker of each of a rider's own workouts: what an edit needs (`base_revision`) and what decides whether the AI may make it. */
export function ownMeta(context: ToolContext, profileId: string): Map<string, { revision: number; made_by: 'ai' | null }> {
  const rows = context.db.prepare('SELECT id, revision, made_by FROM workouts WHERE profile_id = ? AND deleted_at IS NULL').all(profileId) as { id: string; revision: number; made_by: string | null }[]
  return new Map(rows.map((row) => [row.id, { revision: row.revision, made_by: row.made_by === 'ai' ? 'ai' : null }]))
}

export const seconds = (workout: LibraryWorkout): number | null => {
  if (workout.openEnded) return null
  try {
    return Math.round(durationOf(workout))
  } catch {
    return null
  }
}

// MARK: The tools

export const rider = { type: 'string', description: 'The rider: their id or their name, as list_riders gives them. May be left out when the household has only one rider.' }
export const optionalDay = (description: string) => ({ type: 'string', description, pattern: '^\\d{4}-\\d{2}-\\d{2}$' })

export const tool = (value: Tool): Tool => value

/** The most plan entries get_plan answers with. */
const MAXIMUM_PLAN_ENTRIES = 400

/** The tools that only read. `registry.ts` adds the ones that create, and is what `/mcp` serves. */
export const TOOLS: readonly Tool[] = [
  tool({
    name: 'list_riders',
    title: 'List riders',
    description: 'The riders in this household: id, name and unit system.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: (context) => ({
      data: {
        riders: riders(context).map((profile) => ({ id: profile.id, name: clean(profile.name, 80), unit: detailsOf(context, profile.id)?.unit ?? null })),
      },
      riderId: null,
    }),
  }),

  tool({
    name: 'get_rider_profile',
    title: 'Get a rider’s profile',
    description:
      'A rider’s current FTP and FTP history (newest first, with dates), training goals, unit system, whether they share heart rate, and any FTP you suggested that they have not answered yet.',
    inputSchema: { type: 'object', properties: { rider }, additionalProperties: false },
    run: (context, args) => {
      const profile = riderOf(context, args)
      const details = detailsOf(context, profile.id)
      const entries = ftpOf(context, profile.id)
      const current = currentFtp(entries, context.now)
      return {
        data: {
          rider: { id: profile.id, name: clean(profile.name, 80) },
          unit: details?.unit ?? null,
          current_ftp_watts: current?.watts ?? null,
          current_ftp_since: current?.date ?? null,
          ftp_history: ftpHistory(entries)
            .slice(0, 30)
            .map((entry) => ({ date: entry.date, watts: entry.watts })),
          goals: (details?.goals ?? []).map((goal) => ({ id: goal, title: clean(goalInfo(goal).title, 80) })),
          heart_rate_shared: details?.heartRateConsent?.isGranted ?? false,
          pending_ftp_suggestions: pendingSuggestions(context.db, profile.id).map((suggestion) => ({ watts: suggestion.watts, reason: clean(suggestion.reason, 300), suggested_at: suggestion.created_at })),
        },
        riderId: profile.id,
      }
    },
  }),

  tool({
    name: 'list_rides',
    title: 'List rides',
    description:
      'A rider’s finished rides, newest first: when, which workout, how long, power figures and training stress (TSS). Heart rate is included only if the rider shares it. Dates are in UTC.',
    inputSchema: {
      type: 'object',
      properties: {
        rider,
        from: optionalDay('First day to include, YYYY-MM-DD.'),
        to: optionalDay('Last day to include, YYYY-MM-DD.'),
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'How many rides at most. Default 20.' },
      },
      additionalProperties: false,
    },
    run: (context, args) => {
      const profile = riderOf(context, args)
      const limit = count(args, 'limit', 20, 1, 100)
      const rows = liveRides(context, profile.id, dayArgument(args, 'from'), dayArgument(args, 'to'), limit + 1)
      const consent = consentOf(context, profile.id)
      return { data: { rider: { id: profile.id, name: clean(profile.name, 80) }, rides: rows.slice(0, limit).map((row) => rideSummary(row, consent)), more_rides_exist: rows.length > limit }, riderId: profile.id }
    },
  }),

  tool({
    name: 'get_ride',
    title: 'Get a ride',
    description: 'One finished ride: its figures and how each step of the workout went (target and average power, time in the target band).',
    inputSchema: { type: 'object', properties: { rider, ride_id: { type: 'string', description: 'The ride’s id, from list_rides.' } }, required: ['ride_id'], additionalProperties: false },
    run: (context, args) => {
      const profile = riderOf(context, args)
      const id = required(args, 'ride_id')
      const row = context.db.prepare('SELECT * FROM rides WHERE profile_id = ? AND id = ? AND deleted_at IS NULL').get(profile.id, id) as RideDb | undefined
      if (row === undefined) throw new ToolError('No such ride for this rider.')
      return {
        data: {
          rider: { id: profile.id, name: clean(profile.name, 80) },
          ride: { ...rideSummary(row, consentOf(context, profile.id)), planned_seconds: rounded(row.planned_seconds), steps: stepsOf(row) },
        },
        riderId: profile.id,
      }
    },
  }),

  tool({
    name: 'get_training_load',
    title: 'Get training load',
    description:
      'Week by week: rides, time on the bike, ridden training stress (TSS) and the TSS the plan holds for the week. Weeks start on Monday, in the server’s time zone. The last week is the current one.',
    inputSchema: { type: 'object', properties: { rider, weeks: { type: 'integer', minimum: 1, maximum: 26, description: 'How many weeks. Default 8.' } }, additionalProperties: false },
    run: (context, args) => {
      const profile = riderOf(context, args)
      const weeks = count(args, 'weeks', 8, 1, 26)
      const now = context.now
      const rows = context.db.prepare('SELECT * FROM rides WHERE profile_id = ? AND deleted_at IS NULL AND started_at IS NOT NULL AND started_at >= ?').all(
        profile.id,
        new Date(now.getTime() - (weeks * 7 + 8) * 24 * 60 * 60 * 1000).toISOString(),
      ) as RideDb[]
      const rides = rows.map((row) => ({ startedAt: new Date(row.started_at as string), trainingStress: figure(figures(row), 'trainingStressScore'), seconds: row.duration_seconds ?? 0 }))
      const ftp = currentFtpWatts(context, profile.id)
      const plan = context.db.prepare('SELECT * FROM plan_entries WHERE profile_id = ? AND deleted_at IS NULL').all(profile.id) as PlanEntryDb[]
      return {
        data: {
          rider: { id: profile.id, name: clean(profile.name, 80) },
          weeks: weeklyLoad(rides, now, weeks).map((week) => {
            const start = planDayOf(week.start)
            const inWeek = rides.filter((ride) => ride.startedAt >= week.start && ride.startedAt < new Date(week.start.getFullYear(), week.start.getMonth(), week.start.getDate() + 7))
            const planned = plan.flatMap((entry) => {
              if (weekStartOf(entry.day) !== start) return []
              const stress = plannedStress(entry, ftp)
              return stress === null ? [] : [stress]
            })
            return {
              week_start: start,
              rides: week.rides,
              seconds_ridden: Math.round(inWeek.reduce((sum, ride) => sum + ride.seconds, 0)),
              training_stress: rounded(week.knownStress),
              planned_training_stress: planned.length === 0 ? null : Math.round(planned.reduce((sum, value) => sum + value, 0)),
            }
          }),
        },
        riderId: profile.id,
      }
    },
  }),

  tool({
    name: 'get_plan',
    title: 'Get the plan',
    description:
      'The workouts on a rider’s training plan between two days, with whether each was ridden, missed or is still to come. Default: the last week and the next four; any range, a whole year too, comes in one call (the first 400 entries; more_entries_exist says when to ask again from a later day). ' +
      'Each entry carries all that the other tools ask for, so no call per entry is needed: its id and revision (for move_plan_entries and remove_plan_entries), who made it, and its workout_id and workout_source (for plan_week and create_collection).',
    inputSchema: { type: 'object', properties: { rider, from: optionalDay('First day, YYYY-MM-DD.'), to: optionalDay('Last day, YYYY-MM-DD.') }, additionalProperties: false },
    run: (context, args) => {
      const profile = riderOf(context, args)
      const today = planDayOf(context.now)
      const from = dayArgument(args, 'from') ?? addDays(today, -7)
      const to = dayArgument(args, 'to') ?? addDays(today, 28)
      const entries = context.db.prepare('SELECT * FROM plan_entries WHERE profile_id = ? AND deleted_at IS NULL AND day >= ? AND day <= ? ORDER BY day, created_at, id LIMIT ?').all(profile.id, from, to, MAXIMUM_PLAN_ENTRIES + 1) as PlanEntryDb[]
      const deleted = new Set((context.db.prepare('SELECT id FROM rides WHERE profile_id = ? AND deleted_at IS NOT NULL').all(profile.id) as { id: string }[]).map((row) => row.id))
      const ftp = currentFtpWatts(context, profile.id)
      return {
        data: {
          rider: { id: profile.id, name: clean(profile.name, 80) },
          today,
          entries: entries.slice(0, MAXIMUM_PLAN_ENTRIES).map((entry) => {
            const metrics = plannedMetricsOf(entry, ftp)
            const status = statusOf(planEntryOf(entry), today, deleted)
            return {
              id: entry.id,
              day: entry.day,
              status: status.kind,
              ride_id: status.kind === 'done' ? status.rideId : null,
              workout_name: clean(entry.name, 200),
              workout_focus: clean(entry.focus, 200),
              workout_id: clean(entry.workout_id, 200),
              workout_source: entry.workout_source,
              revision: entry.revision,
              made_by: entry.made_by === 'ai' ? 'ai' : null,
              planned_seconds: metrics === null ? null : Math.round(metrics.duration),
              planned_training_stress: metrics?.trainingStressScore == null ? null : Math.round(metrics.trainingStressScore),
            }
          }),
          more_entries_exist: entries.length > MAXIMUM_PLAN_ENTRIES,
        },
        riderId: profile.id,
      }
    },
  }),

  tool({
    name: 'list_workouts',
    title: 'List workouts',
    description: 'The curated workout library and the rider’s own workouts: id, name, focus, length and planned training stress (TSS, at the rider’s FTP).',
    inputSchema: {
      type: 'object',
      properties: {
        rider,
        source: { type: 'string', enum: ['all', 'library', 'mine'], description: 'Which workouts. Default all.' },
        search: { type: 'string', maxLength: 80, description: 'Only workouts whose name or focus has this text.' },
        limit: { type: 'integer', minimum: 1, maximum: 200, description: 'How many at most. Default 60.' },
      },
      additionalProperties: false,
    },
    run: (context, args) => {
      const profile = riderOf(context, args)
      const source = text(args, 'source', 10) ?? 'all'
      if (source !== 'all' && source !== 'library' && source !== 'mine') throw new ToolError('source must be all, library or mine.')
      const search = (text(args, 'search', 80) ?? '').trim().toLowerCase()
      const limit = count(args, 'limit', 60, 1, 200)
      const ftp = currentFtpWatts(context, profile.id)
      const meta = ownMeta(context, profile.id)
      const listed = [
        ...(source === 'mine' ? [] : catalog().library.map((workout) => ({ workout, source: 'library' as const }))),
        ...(source === 'library' ? [] : ownWorkouts(context, profile.id).map((workout) => ({ workout, source: 'mine' as const }))),
      ].filter(({ workout }) => search === '' || workout.name.toLowerCase().includes(search) || workout.focus.toLowerCase().includes(search))
      return {
        data: {
          rider: { id: profile.id, name: clean(profile.name, 80) },
          workouts: listed.slice(0, limit).map(({ workout, source: from }) => {
            const listing = listingOf(workout, ftp)
            const own = from === 'mine' ? meta.get(workout.id) : undefined
            return {
              id: workout.id,
              source: from,
              name: clean(workout.name, 200),
              focus: clean(workout.focus, 200),
              duration_seconds: seconds(workout),
              planned_training_stress: listing.plannedTSS,
              ...(own === undefined ? {} : { revision: own.revision, made_by: own.made_by }),
            }
          }),
          more_workouts_exist: listed.length > limit,
        },
        riderId: profile.id,
      }
    },
  }),

  tool({
    name: 'get_workout',
    title: 'Get a workout',
    description:
      'One workout with its steps. Targets are fractions of FTP when target_mode is "relative" (0.75 is 75%), watts when it is "absolute". A "repeat" step runs its steps the given number of times. Seconds are in the authored steps.',
    inputSchema: {
      type: 'object',
      properties: {
        rider,
        workout_id: { type: 'string', description: 'The workout’s id, from list_workouts.' },
        source: { type: 'string', enum: ['library', 'mine'], description: 'Where to look; by default the rider’s own workouts first, then the library.' },
      },
      required: ['workout_id'],
      additionalProperties: false,
    },
    run: (context, args) => {
      const profile = riderOf(context, args)
      const id = required(args, 'workout_id')
      const source = text(args, 'source', 10)
      if (source !== undefined && source !== 'library' && source !== 'mine') throw new ToolError('source must be library or mine.')
      let found: { workout: LibraryWorkout; from: 'library' | 'mine' } | undefined
      if (source !== 'library') {
        const own = ownWorkouts(context, profile.id).find((workout) => workout.id === id)
        if (own !== undefined) found = { workout: own, from: 'mine' }
      }
      if (found === undefined && source !== 'mine') {
        const curated = catalog().library.find((workout) => workout.id === id)
        if (curated !== undefined) found = { workout: curated, from: 'library' }
      }
      if (found === undefined) throw new ToolError('No such workout for this rider.')
      const { workout, from } = found
      const metrics = metricsOf(workout, currentFtpWatts(context, profile.id))
      const structure = workoutToJSON(workout.document)['structure'] as Record<string, unknown>
      const own = from === 'mine' ? ownMeta(context, profile.id).get(workout.id) : undefined
      return {
        data: {
          rider: { id: profile.id, name: clean(profile.name, 80) },
          workout: {
            id: workout.id,
            source: from,
            name: clean(workout.name, 200),
            focus: clean(workout.focus, 200),
            detail: clean(workout.detail),
            ...(own === undefined ? {} : { revision: own.revision, made_by: own.made_by }),
            open_ended: workout.openEnded,
            duration_seconds: seconds(workout),
            planned_training_stress: metrics?.displayed.trainingStressScore ?? null,
            planned_intensity_factor: metrics?.displayed.intensityFactor ?? null,
            target_mode: workout.document.structure.targetMode,
            tolerance: workout.document.structure.tolerance,
            steps: cleanedSteps(structure['steps']),
          },
        },
        riderId: profile.id,
      }
    },
  }),

  tool({
    name: 'list_collections',
    title: 'List collections',
    description:
      'The rider’s own custom collections, each a named list of workouts in order (with the workouts, whether an AI made it, and its length), and the premade collections of the library: id, name, goals and size.',
    inputSchema: {
      type: 'object',
      properties: {
        rider,
        source: { type: 'string', enum: ['all', 'library', 'mine'], description: 'Which collections. Default all.' },
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'How many of the rider’s own at most. Default 50.' },
      },
      additionalProperties: false,
    },
    run: (context, args) => {
      const profile = riderOf(context, args)
      const source = text(args, 'source', 10) ?? 'all'
      if (source !== 'all' && source !== 'library' && source !== 'mine') throw new ToolError('source must be all, library or mine.')
      const limit = count(args, 'limit', 50, 1, 100)
      const own = source === 'library' ? [] : ownCollections(context, profile.id)
      const revisions = new Map((context.db.prepare('SELECT id, revision FROM collections WHERE profile_id = ? AND deleted_at IS NULL').all(profile.id) as { id: string; revision: number }[]).map((row) => [row.id, row.revision]))
      const sources = makeSources({ mine: ownWorkouts(context, profile.id), curated: catalog().library, catalog: catalog().collections })
      return {
        data: {
          rider: { id: profile.id, name: clean(profile.name, 80) },
          collections: own.slice(0, limit).map((collection) => {
            const items = resolvedItems(collection, sources)
            return {
              id: collection.id,
              source: 'mine' as const,
              name: clean(collection.name, 200),
              description: clean(collection.about),
              goal: collection.goal,
              workout_count: items.length,
              workouts: items.map((item) => ({ workout_id: item.workout.id, source: item.workout.source, name: clean(item.workout.name, 200) })),
              revision: revisions.get(collection.id) ?? null,
              made_by: collection.madeBy === 'ai' ? 'ai' : null,
            }
          }),
          more_collections_exist: own.length > limit,
          premade_collections: (source === 'mine' ? [] : catalog().collections).map((collection) => ({
            id: collection.id,
            source: 'library' as const,
            name: clean(collection.name, 200),
            goals: collection.goals,
            weeks: collection.weeks.length,
          })),
        },
        riderId: profile.id,
      }
    },
  }),
]

/** The authored steps with their names cleaned: a step's name is something a person typed. */
function cleanedSteps(steps: unknown): unknown {
  if (!Array.isArray(steps)) return []
  return steps.map((step: unknown) => {
    if (!isRecord(step)) return step
    const copy: Record<string, unknown> = { ...step }
    if (typeof copy['name'] === 'string') copy['name'] = clean(copy['name'], 100)
    if (Array.isArray(copy['steps'])) copy['steps'] = cleanedSteps(copy['steps'])
    return copy
  })
}

// MARK: A plan entry's workout

function plannedMetricsOf(entry: PlanEntryDb, ftp: number | null) {
  try {
    return plannedMetrics(parseWorkout(JSON.parse(entry.document)), ftp)
  } catch {
    return null
  }
}

const plannedStress = (entry: PlanEntryDb, ftp: number | null): number | null => plannedMetricsOf(entry, ftp)?.trainingStressScore ?? null

/** The entry as the plan rules read it: only its day and its ride matter for its status. */
function planEntryOf(entry: PlanEntryDb): PlanEntry {
  let workout
  try {
    workout = parseWorkout(JSON.parse(entry.document))
  } catch {
    workout = makeWorkout([steady(60, 0.5)], 'relative')
  }
  return {
    id: entry.id,
    day: entry.day,
    workout: { source: entry.workout_source === 'library' ? 'library' : 'mine', id: entry.workout_id, name: entry.name, focus: entry.focus, detail: entry.detail, workout },
    rideId: entry.ride_id,
    deletedAt: null,
  }
}
