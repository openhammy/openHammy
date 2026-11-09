// The curated Library and the goal-based collections, read from `catalog.json` in
// the `@openhammy/catalog` package, which openHammy owns, and what a collection page says of them.
// A port of the model in `WorkoutCollection.swift` and the wording of `CollectionPresentation.swift`.

import { clock, roundHalfAway } from './format'
import { type FtpTestKind, type LibraryWorkout, durationOf, metricsOf } from './libraryWorkout'
import type { PlanOrigin, PlannedSource } from './plan'
import { WorkoutError, parseWorkout } from './workout'

export type CollectionPhase = 'base' | 'build' | 'peak' | 'easy'

export const phaseName: Record<CollectionPhase, string> = { base: 'Base', build: 'Build', peak: 'Peak', easy: 'Easy' }

/** The goals onboarding offers, with the title Profile gives them. */
export const goalTitle: Record<string, string> = {
  raise_ftp: 'Raise my FTP',
  get_faster: 'Get faster',
  climb_better: 'Climb better',
  race: 'Race',
  long_rides: 'Long rides and events',
  winter_fitness: 'Stay fit through winter',
  come_back: 'Come back after a break',
}

/** One workout of a collection, in one week. */
export interface CollectionWorkout {
  readonly id: string
  readonly name: string
  readonly focus: string
  readonly detail: string
  readonly test: FtpTestKind | null
  /** What the Plan calls a test slot's workout: the test's own name ("Ramp Test (FTP-based)"), where the slot is named "Ramp Test". Null for any other workout. */
  readonly testName: string | null
  /** The week's long ride. */
  readonly isLongRide: boolean
  /** The same workout the Library shows for it: a test slot is the built-in test itself. */
  readonly workout: LibraryWorkout
  /** What kind of workout its Plan entry holds. A premade collection's workouts are all library workouts (the default); a custom collection can also hold one of the rider's own. */
  readonly source?: PlannedSource
  /** Set for a workout of a custom collection: the origin its Plan entry is given. */
  readonly origin?: PlanOrigin
}

export interface CollectionWeek {
  readonly phase: CollectionPhase
  readonly workouts: readonly CollectionWorkout[]
}

export interface WorkoutCollection {
  readonly id: string
  /** "FTP Builder · 8 weeks". */
  readonly name: string
  /** The goals it serves; the first is the one it is grouped under. */
  readonly goals: readonly string[]
  readonly hoursMin: number
  readonly hoursMax: number
  readonly about: string
  /** "3:1 sweet-spot base, then threshold build · retest every 4 weeks". */
  readonly basedOn: string
  readonly phaseFocus: Readonly<Partial<Record<CollectionPhase, string>>>
  readonly startTest: CollectionWorkout
  readonly weeks: readonly CollectionWeek[]
}

export interface Catalog {
  readonly goals: readonly { readonly id: string; readonly libraryWorkoutIDs: readonly string[] }[]
  readonly library: readonly LibraryWorkout[]
  readonly collections: readonly WorkoutCollection[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function text(value: unknown): string {
  if (typeof value !== 'string') throw new WorkoutError('invalidStructure')
  return value
}

function number(value: unknown): number {
  if (typeof value !== 'number') throw new WorkoutError('invalidStructure')
  return value
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new WorkoutError('invalidStructure')
  return value
}

function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new WorkoutError('invalidStructure')
  return value
}

function testKind(value: unknown): FtpTestKind | null {
  if (value === null || value === undefined) return null
  if (value === 'ramp' || value === 'ftpRamp' || value === 'twentyMinute') return value
  throw new WorkoutError('invalidStructure')
}

const phases: readonly CollectionPhase[] = ['base', 'build', 'peak', 'easy']

function phase(value: unknown): CollectionPhase {
  const found = phases.find((candidate) => candidate === value)
  if (found === undefined) throw new WorkoutError('invalidStructure')
  return found
}

/**
 * Reads the catalog file. Throws when it isn't the shape the Swift export writes, so a broken file
 * fails loudly instead of showing a half-empty Library.
 */
export function parseCatalog(value: unknown): Catalog {
  const root = record(value)
  if (root.schemaVersion !== 1) throw new WorkoutError('unsupportedVersion')
  const library = list(root.library).map((raw): LibraryWorkout => {
    const entry = record(raw)
    return {
      id: text(entry.id),
      name: text(entry.name),
      focus: text(entry.focus),
      detail: text(entry.detail),
      document: parseWorkout(entry.workout),
      test: testKind(entry.test),
      openEnded: entry.openEnded === true,
      curated: true,
    }
  })
  const documents = new Map<FtpTestKind, LibraryWorkout>()
  for (const entry of library) if (entry.test !== null) documents.set(entry.test, entry)

  const slot = (raw: unknown): CollectionWorkout => {
    const entry = record(raw)
    const test = testKind(entry.test)
    const base = {
      id: text(entry.id),
      name: text(entry.name),
      focus: text(entry.focus),
      detail: text(entry.detail),
    }
    let workout: LibraryWorkout
    let testName: string | null = null
    if (test === null) {
      workout = { ...base, document: parseWorkout(entry.workout), test: null, openEnded: false, curated: true }
    } else {
      // A test slot carries no document: it is the Library's entry for the same test.
      const library = documents.get(test)
      if (library === undefined) throw new WorkoutError('invalidStructure')
      workout = { ...library, ...base }
      testName = library.name
    }
    return { ...base, test, testName, isLongRide: entry.isLongRide === true, workout }
  }

  const collections = list(root.collections).map((raw): WorkoutCollection => {
    const entry = record(raw)
    const focus = record(entry.phaseFocus)
    const phaseFocus: Partial<Record<CollectionPhase, string>> = {}
    for (const key of phases) if (typeof focus[key] === 'string') phaseFocus[key] = focus[key]
    return {
      id: text(entry.id),
      name: text(entry.name),
      goals: list(entry.goals).map(text),
      hoursMin: number(entry.weeklyHoursMin),
      hoursMax: number(entry.weeklyHoursMax),
      about: text(entry.about),
      basedOn: text(entry.basedOn),
      phaseFocus,
      startTest: slot(entry.startTest),
      weeks: list(entry.weeks).map((week) => {
        const item = record(week)
        return { phase: phase(item.phase), workouts: list(item.workouts).map(slot) }
      }),
    }
  })
  const goals = list(root.goals).map((raw) => {
    const entry = record(raw)
    return { id: text(entry.id), libraryWorkoutIDs: list(entry.libraryWorkoutIDs).map(text) }
  })
  return { goals, library, collections }
}

// MARK: A collection in numbers

/** The planned length, or null for an open-ended test. */
export const slotDuration = (item: CollectionWorkout): number | null => (item.workout.openEnded ? null : durationOf(item.workout))

/** The planned TSS at `ftpWatts` as the Library shows it; null when it can't be known (an open-ended test, or watts with no FTP). */
export function slotStress(item: CollectionWorkout, ftpWatts: number | null): number | null {
  return metricsOf(item.workout, ftpWatts)?.displayed.trainingStressScore ?? null
}

export const weekHasTest = (week: CollectionWeek): boolean => week.workouts.some((item) => item.test !== null)

/** Planned time on the bike, without the open-ended test (which lasts until the rider stops), in hours. */
export function weekHours(week: CollectionWeek): number {
  return week.workouts.reduce((total, item) => total + (slotDuration(item) ?? 0), 0) / 3600
}

/** Planned TSS at `ftpWatts`, or null when it can't be worked out (no FTP). A test adds none. */
export function weekStress(week: CollectionWeek, ftpWatts: number | null): number | null {
  if (ftpWatts === null) return null
  return week.workouts.filter((item) => item.test === null).reduce((total, item) => total + (slotStress(item, ftpWatts) ?? 0), 0)
}

/** The fewest and most rides a week holds. */
export function ridesPerWeek(collection: WorkoutCollection): { min: number; max: number } {
  const counts = collection.weeks.map((week) => week.workouts.length)
  return { min: Math.min(...counts), max: Math.max(...counts) }
}

/** A week's height in the weeks-at-a-glance strip: its hours against the collection's busiest week, 0…1. */
export function stripLevels(collection: WorkoutCollection): number[] {
  const hours = collection.weeks.map(weekHours)
  const longest = Math.max(...hours)
  return longest > 0 ? hours.map((value) => value / longest) : hours.map(() => 0)
}

export interface PhaseRun {
  readonly phase: CollectionPhase
  /** The weeks it covers, from 1. */
  readonly from: number
  readonly to: number
  /** What it trains ("sweet spot"); null for an easy run or a phase with no stated focus. */
  readonly focus: string | null
}

/** The strip's labels: each run of weeks with one phase. */
export function phaseRuns(collection: WorkoutCollection): PhaseRun[] {
  const runs: PhaseRun[] = []
  collection.weeks.forEach((week, index) => {
    const number = index + 1
    const last = runs[runs.length - 1]
    if (last !== undefined && last.phase === week.phase) {
      runs[runs.length - 1] = { ...last, to: number }
    } else {
      runs.push({ phase: week.phase, from: number, to: number, focus: week.phase === 'easy' ? null : (collection.phaseFocus[week.phase] ?? null) })
    }
  })
  return runs
}

/** The workouts of `week` (from 1) as the rider will ride them. A rider with no FTP opens week 1 with the Ramp Test, which sets it. */
export function workoutsInWeek(collection: WorkoutCollection, week: number, hasFTP: boolean): readonly CollectionWorkout[] {
  const item = collection.weeks[week - 1]
  if (item === undefined) return []
  return week === 1 && !hasFTP ? [collection.startTest, ...item.workouts] : item.workouts
}

// MARK: Words

const number1 = (value: number): string => new Intl.NumberFormat('en', { maximumFractionDigits: 1 }).format(value)

/** "4 rides a week", or "4–5 rides a week". */
export function ridesText(collection: WorkoutCollection): string {
  const { min, max } = ridesPerWeek(collection)
  return min === max ? `${min} rides a week` : `${min}–${max} rides a week`
}

/** "4", or "4–5": the rides a week as the page's figure states them. */
export function ridesFigure(collection: WorkoutCollection): string {
  const { min, max } = ridesPerWeek(collection)
  return min === max ? `${min}` : `${min}–${max}`
}

/** "4 R" for an easy week, the number otherwise: the strip's label under a week. */
export function stripLabel(collection: WorkoutCollection, number: number): string {
  const week = collection.weeks[number - 1]
  if (week === undefined) return `${number}`
  return week.phase === 'easy' ? `${number} R` : `${number}`
}

/** "4.5–6": the weekly hours as the page states them. */
export const hoursBand = (collection: WorkoutCollection): string => `${number1(collection.hoursMin)}–${number1(collection.hoursMax)}`

/** "4.5–6 h a week". */
export const hoursText = (collection: WorkoutCollection): string => `${hoursBand(collection)} h a week`

/** "Raise my FTP · Get faster". */
export const goalsText = (collection: WorkoutCollection): string => collection.goals.map((goal) => goalTitle[goal] ?? goal).join(' · ')

/** "4 rides a week · 4.5–6 h a week". */
export const collectionSummaryLine = (collection: WorkoutCollection): string => `${ridesText(collection)} · ${hoursText(collection)}`

/** "4 rides a week · 4.5–6 h": a Library row's line. */
export const rowLine = (collection: WorkoutCollection): string => `${ridesText(collection)} · ${hoursBand(collection)} h`

/** The label for a week: "Base", or "Easy, then test". */
export function weekTitle(collection: WorkoutCollection, week: number): string {
  const item = collection.weeks[week - 1]
  if (item === undefined) return ''
  if (item.phase === 'easy') return weekHasTest(item) ? 'Easy, then test' : 'Easy'
  return phaseName[item.phase]
}

/** "Week 2 · Build": a week's heading. */
export const weekHeading = (collection: WorkoutCollection, week: number): string => `Week ${week} · ${weekTitle(collection, week)}`

/** "Base · Endurance", or "Peak": the phase name under the strip. */
export const phaseLabel = (run: PhaseRun): string => (run.focus === null ? phaseName[run.phase] : `${phaseName[run.phase]} · ${run.focus}`)

/** "1:11:00", or "≈25 min" for the open-ended test, which has no planned length. */
export function slotDurationText(item: CollectionWorkout): string {
  const seconds = slotDuration(item)
  return seconds === null ? '≈25 min' : clock(seconds)
}

/** "Tue · 1:11:00 · TSS 88": what a collection row says about a workout; the TSS once there is an FTP, and "sets your FTP" for a test. */
export function slotSubtitle(item: CollectionWorkout, ftpWatts: number | null, day?: string): string {
  const parts: string[] = []
  if (day !== undefined) parts.push(day)
  parts.push(slotDurationText(item))
  const stress = slotStress(item, ftpWatts)
  if (item.test !== null) parts.push('sets your FTP')
  else if (stress !== null) parts.push(`TSS ${stress}`)
  else parts.push('TSS after the test')
  return parts.join(' · ')
}

/** A whole number with its thousands grouped, "2,056": how a long collection's load reads. */
const grouped = (value: number): string => new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 }).format(value)

/** What a week or a collection's workouts add up to: "4 rides", "4:52", and "TSS 316 at 262 W" (or "TSS 138 + test", "+ test" without an FTP). */
export function summaryParts(workouts: readonly CollectionWorkout[], ftpWatts: number | null): string[] {
  const seconds = workouts.reduce((total, item) => total + (slotDuration(item) ?? 0), 0)
  const minutes = roundHalfAway(seconds / 60)
  const parts = [`${workouts.length} rides`, `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`]
  const hasTest = workouts.some((item) => item.test !== null)
  if (ftpWatts !== null) {
    const stress = workouts.filter((item) => item.test === null).reduce((total, item) => total + (slotStress(item, ftpWatts) ?? 0), 0)
    const shown = grouped(stress)
    parts.push(hasTest ? `TSS ${shown} + test` : `TSS ${shown} at ${ftpWatts} W`)
  } else if (hasTest) {
    parts.push('+ test')
  }
  return parts
}
