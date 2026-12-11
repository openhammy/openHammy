// Putting collection workouts on the Plan: ports of `CollectionPlanning.swift`, the planning parts of
// `WorkoutCollection.swift` and the Add to plan choices of `CollectionPresentation.swift`.
//
// A workout, a week or a whole collection becomes ordinary Plan entries (no tag, no badge, synced like
// any other), always one workout a day: a taken day can't be picked for one workout, and for a week the
// rider chooses per clashing day to keep their own workout or use the collection's. A rider's workout is
// never removed unless they chose the collection's for that day, and a ridden workout is never replaced.
// Whether a collection counts as added is worked out from the Plan each time; nothing is stored.

import { type CollectionWorkout, type WorkoutCollection, goalTitle, summaryParts, weekTitle, workoutsInWeek } from './catalog'
import {
  type Plan,
  type PlanEntry,
  type PlannedWorkout,
  PlanError,
  addToPlan,
  entriesOn,
  findEntry,
  isDeleted,
  isFree,
  isRidden,
  liveEntries,
  newEntry,
  plannedWorkout,
  removeEntry,
} from './plan'
import type { FtpTestKind } from './libraryWorkout'
import { type PlanDay, addDays, weekStartOf } from './planDay'

/** The goals onboarding offers, in the order its chips show them. */
export const riderGoalOrder: readonly string[] = ['raise_ftp', 'get_faster', 'climb_better', 'race', 'long_rides', 'winter_fitness', 'come_back']

/** The workout as a Plan entry holds it: a library workout by this id, with a copy of the workout, so the entry still rides when the catalog changes. */
export function plannedFromSlot(item: CollectionWorkout): PlannedWorkout {
  return plannedWorkout({ source: item.source ?? 'library', id: item.id, name: item.testName ?? item.name, focus: item.focus, detail: item.detail, workout: item.workout.document })
}

// MARK: What counts as added

/** The id of every workout slot the collection can put on the Plan, the start test included. A Plan entry with one of these ids came from this collection. */
export function slotIds(collection: WorkoutCollection): Set<string> {
  return new Set([...collection.weeks.flatMap((week) => week.workouts.map((item) => item.id)), collection.startTest.id])
}

/** The workout id of each FTP test. */
export const ftpTestIds: Readonly<Record<FtpTestKind, string>> = { ramp: 'ftp-test-ramp', ftpRamp: 'ftp-test-ramp-ftp', twentyMinute: 'ftp-test-20min' }

/** The test a Plan entry's workout id names: its own id, or one a collection slot added it under. */
export function testOfPlannedId(plannedId: string): FtpTestKind | null {
  const base = plannedId.split('@')[0] ?? plannedId
  return (Object.keys(ftpTestIds) as FtpTestKind[]).find((test) => ftpTestIds[test] === base) ?? null
}

/** Whether a planned workout id names an FTP test (its own id, or one a collection slot added it under). */
export const isTestId = (id: string): boolean => testOfPlannedId(id) !== null

/**
 * The collection's workouts the Plan still holds to ride: live entries made from one of its slots that
 * aren't ridden and are dated `today` or later, earliest first. A ridden or past entry never counts, and
 * neither does a workout the rider added from anywhere else, a Ramp Test from Curated included, nor an
 * entry added from a custom collection (it has an origin), even when its workout was a slot of this one.
 */
export function upcomingEntries(collection: WorkoutCollection, plan: Plan, today: PlanDay, deletedRides: ReadonlySet<string> = new Set()): PlanEntry[] {
  const slots = slotIds(collection)
  return liveEntries(plan).filter(
    (entry) => entry.origin == null && entry.workout.source === 'library' && slots.has(entry.workout.id) && entry.day >= today && (entry.rideId === null || deletedRides.has(entry.rideId)),
  )
}

/** The Plan entry that stands for each of the collection's own workouts, by workout id: the earliest of its upcoming entries. A test slot never counts as in the Plan. */
export function inPlan(collection: WorkoutCollection, plan: Plan, today: PlanDay, deletedRides: ReadonlySet<string> = new Set()): Map<string, PlanEntry> {
  const result = new Map<string, PlanEntry>()
  for (const entry of upcomingEntries(collection, plan, today, deletedRides)) {
    if (!isTestId(entry.workout.id) && !result.has(entry.workout.id)) result.set(entry.workout.id, entry)
  }
  return result
}

export interface AddedCollection {
  readonly collection: WorkoutCollection
  /** The collection's upcoming workouts on the Plan. */
  readonly upcoming: number
}

/**
 * The collections added to the Plan, to pin above the rest: those with at least one upcoming workout on
 * it, the one that comes up soonest first and catalog order among equals.
 */
export function addedToPlan(collections: readonly WorkoutCollection[], plan: Plan, today: PlanDay, deletedRides: ReadonlySet<string> = new Set()): AddedCollection[] {
  const found = collections.flatMap((collection, order) => {
    const upcoming = upcomingEntries(collection, plan, today, deletedRides)
    const first = upcoming[0]
    return first === undefined ? [] : [{ order, soonest: first.day, added: { collection, upcoming: upcoming.length } }]
  })
  found.sort((a, b) => (a.soonest < b.soonest ? -1 : a.soonest > b.soonest ? 1 : a.order - b.order))
  return found.map((item) => item.added)
}

/** "6 upcoming workouts in your Plan". */
export const upcomingText = (count: number): string => (count === 1 ? '1 upcoming workout in your Plan' : `${count} upcoming workouts in your Plan`)

/** "Remove 3 upcoming workouts from your Plan?" */
export const removalTitle = (count: number): string => (count === 1 ? 'Remove 1 upcoming workout from your Plan?' : `Remove ${count} upcoming workouts from your Plan?`)

/** The collections for the rider's goals, goal by goal in onboarding order: each goal's first collection, once. */
export function forYourGoals(goals: ReadonlySet<string> | readonly string[], collections: readonly WorkoutCollection[]): WorkoutCollection[] {
  const chosen = new Set(goals)
  const seen = new Set<string>()
  return riderGoalOrder
    .filter((goal) => chosen.has(goal))
    .flatMap((goal) => collections.find((collection) => collection.goals.includes(goal)) ?? [])
    .filter((collection) => !seen.has(collection.id) && seen.add(collection.id))
}

/** Whether a collection is built for one of the rider's goals: the Library marks it Suggested. */
export function suitsGoals(collection: Pick<WorkoutCollection, 'goals'>, goals: ReadonlySet<string> | readonly string[]): boolean {
  const chosen = new Set(goals)
  return collection.goals.some((goal) => chosen.has(goal))
}

/** "Raise my FTP, Climb better": the rider's goals in onboarding order, as the Library names them over its suggestions. A goal this version doesn't know is left out. */
export function goalsLine(goals: ReadonlySet<string> | readonly string[]): string {
  const chosen = new Set(goals)
  return riderGoalOrder
    .filter((goal) => chosen.has(goal))
    .map((goal) => goalTitle[goal] ?? goal)
    .join(', ')
}

/** The Plan picker's collections: those for the rider's goals first, then the rest in catalog order, each once. */
export function pickerOrder(goals: ReadonlySet<string> | readonly string[], collections: readonly WorkoutCollection[]): WorkoutCollection[] {
  const forYou = forYourGoals(goals, collections)
  return [...forYou, ...collections.filter((collection) => !forYou.some((item) => item.id === collection.id))]
}

// MARK: Additions

/** What one tap on Add or Remove from Plan did, so Undo can take it back. */
export interface PlanAddition {
  /** The entries that were added. */
  readonly added: readonly string[]
  /** The rider's own entries that were replaced, as they were (or, for a removal, the entries it removed). */
  readonly replaced: readonly PlanEntry[]
  /** The first day an entry was added on, where the Plan opens. */
  readonly firstDay: PlanDay | null
}

export const additionIsEmpty = (addition: PlanAddition): boolean => addition.added.length === 0 && addition.replaced.length === 0

/** "Added 3 workouts to your Plan", or "Removed 18 workouts from your Plan": the Undo bar. */
export function additionMessage(addition: PlanAddition): string {
  if (addition.added.length === 0) {
    return addition.replaced.length === 1 ? 'Removed 1 workout from your Plan' : `Removed ${addition.replaced.length} workouts from your Plan`
  }
  return addition.added.length === 1 ? 'Added 1 workout to your Plan' : `Added ${addition.added.length} workouts to your Plan`
}

/** For a clashing day: keep the rider's workout, or use the collection's. */
export type ClashResolution = 'keepMine' | 'useCollections'

/** One collection workout meant for one day, with whatever the rider already has there. */
export interface CollectionPlacement {
  /** The collection week (from 1) it belongs to. */
  readonly week: number
  readonly workout: CollectionWorkout
  readonly day: PlanDay
  /** The rider's live workouts already on the day. */
  readonly existing: readonly PlanEntry[]
  /** A ridden workout on the day: it stays, so the day can only keep the rider's. */
  readonly isRidden: boolean
}

export const isClash = (placement: CollectionPlacement): boolean => placement.existing.length > 0

/** A workout intervals.icu made stays as it is: openHammy does not replace it. */
const fromIntervals = (entry: PlanEntry): boolean => entry.madeBy === 'intervals'

/** The collection's workout may replace the rider's: nothing there has been ridden or comes from intervals.icu. */
export const canUseCollections = (placement: CollectionPlacement): boolean => isClash(placement) && !placement.isRidden && !placement.existing.some(fromIntervals)

/** "You already have 2×20 Threshold here", or for a ridden day "You already rode … It stays." */
export function clashNote(placement: CollectionPlacement): string {
  const names = placement.existing.map((entry) => entry.workout.name).join(', ')
  if (placement.isRidden) return `You already rode ${names} here. It stays.`
  return placement.existing.some(fromIntervals) ? `You already have ${names} here, from intervals.icu. It stays.` : `You already have ${names} here`
}

/**
 * Puts the placements on the Plan, one workout a day. A free day takes its workout. A clashing day keeps
 * the rider's unless `resolutions` says `useCollections` for it and none of what is there was ridden or comes from intervals.icu:
 * then the rider's workout there is removed and the collection's added. A day the call has already
 * filled is skipped.
 */
export function addPlacements(
  plan: Plan,
  placements: readonly CollectionPlacement[],
  options: { resolutions?: Readonly<Record<PlanDay, ClashResolution>>; deletedRides?: ReadonlySet<string>; newId: () => string; at: string },
): { plan: Plan; addition: PlanAddition } {
  const resolutions = options.resolutions ?? {}
  const deletedRides = options.deletedRides ?? new Set<string>()
  let current: Plan = plan
  const added: string[] = []
  const replaced: PlanEntry[] = []
  const filled = new Set<PlanDay>()
  for (const placement of [...placements].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))) {
    if (filled.has(placement.day)) continue
    filled.add(placement.day)
    let planned: PlannedWorkout
    try {
      planned = plannedFromSlot(placement.workout)
    } catch {
      continue
    }
    const existing = entriesOn(current, placement.day)
    if (existing.length > 0) {
      const kept = existing.some((entry) => (entry.rideId !== null && !deletedRides.has(entry.rideId)) || fromIntervals(entry))
      if (resolutions[placement.day] !== 'useCollections' || kept) continue
      for (const entry of existing) {
        current = removeEntry(current, entry.id, options.at)
        replaced.push(entry)
      }
    }
    const result = addToPlan(current, planned, placement.day, options.newId(), placement.workout.origin ?? null)
    current = result.plan
    added.push(result.entry.id)
  }
  const days = added.flatMap((id) => findEntry(current, id)?.day ?? [])
  return { plan: current, addition: { added, replaced, firstDay: days.length === 0 ? null : days.reduce((first, day) => (day < first ? day : first)) } }
}

/** Puts a workout on a free day (a single workout from a collection). Throws `dayTaken` when the day has one. */
export function addSlotOnFreeDay(plan: Plan, item: CollectionWorkout, day: PlanDay, id: string): { plan: Plan; addition: PlanAddition } {
  if (!isFree(plan, day)) throw new PlanError('dayTaken')
  const result = addToPlan(plan, plannedFromSlot(item), day, id, item.origin ?? null)
  return { plan: result.plan, addition: { added: [result.entry.id], replaced: [], firstDay: result.entry.day } }
}

/** Remove from Plan: takes the collection's upcoming workouts off the Plan. A ridden or past entry stays, and so does every workout the rider added themselves. */
export function removeUpcoming(
  collection: WorkoutCollection,
  plan: Plan,
  today: PlanDay,
  options: { deletedRides?: ReadonlySet<string>; at: string },
): { plan: Plan; addition: PlanAddition } {
  const upcoming = upcomingEntries(collection, plan, today, options.deletedRides ?? new Set<string>())
  let current: Plan = plan
  for (const entry of upcoming) current = removeEntry(current, entry.id, options.at)
  const days = upcoming.map((entry) => entry.day)
  return { plan: current, addition: { added: [], replaced: upcoming, firstDay: days.length === 0 ? null : days.reduce((first, day) => (day < first ? day : first)) } }
}

/** Takes an addition back: removes what it added and puts back what it replaced. Something added that has been ridden since stays, and so does the rider's workout it replaced. */
export function undoAddition(plan: Plan, addition: PlanAddition, options: { at: string; newId: () => string }): Plan {
  let current: Plan = plan
  for (const id of addition.added) {
    const entry = findEntry(current, id)
    if (entry === undefined || isDeleted(entry) || entry.rideId !== null) continue
    current = removeEntry(current, id, options.at)
  }
  for (const entry of addition.replaced) {
    if (isFree(current, entry.day)) current = [...current, { ...newEntry(options.newId(), entry.day, entry.workout, entry.origin ?? null), rideId: entry.rideId }]
  }
  return current
}

// MARK: Which days

/** Monday is 1, Sunday 7, as `weekdayOf` counts. */
export const weekdays: readonly number[] = [1, 2, 3, 4, 5, 6, 7]

/** The days a week of `rides` rides starts with on the Add sheets, before the rider picks their own: Tuesday, Thursday and the weekend, with Monday added for a fifth ride. */
export function defaultWeekdays(rides: number): number[] {
  switch (true) {
    case rides <= 0:
      return []
    case rides === 1:
      return [6]
    case rides === 2:
      return [2, 6]
    case rides === 3:
      return [2, 4, 6]
    case rides === 4:
      return [2, 4, 6, 7]
    default:
      return [1, 2, 4, 6, 7, 3, 5].slice(0, Math.min(rides, 7)).sort((a, b) => a - b)
  }
}

/**
 * The workouts matched to the days: in the order they are ridden, except the long ride, which takes the
 * first weekend day (Saturday or Sunday) among them. With no weekend day it stays in order. Null unless
 * there is a day for every workout.
 */
export function assignWeekdays(workouts: readonly CollectionWorkout[], picked: readonly number[]): { workout: CollectionWorkout; weekday: number }[] | null {
  const days = [...new Set(picked)].sort((a, b) => a - b)
  if (days.length !== workouts.length) return null
  const long = workouts.findIndex((item) => item.isLongRide)
  const weekend = days.findIndex((day) => day >= 6)
  if (long === -1 || weekend === -1) return workouts.map((workout, index) => ({ workout, weekday: days[index]! }))
  const otherDays = days.filter((_, index) => index !== weekend)
  const others = workouts.filter((_, index) => index !== long)
  return [...others.map((workout, index) => ({ workout, weekday: otherDays[index]! })), { workout: workouts[long]!, weekday: days[weekend]! }]
}

/** The placements of one week's workouts in the week starting `weekStart`. Null unless the rider picked as many days as the week has workouts. */
export function weekPlacements(
  workouts: readonly CollectionWorkout[],
  week: number,
  weekStart: PlanDay,
  picked: readonly number[],
  plan: Plan,
  deletedRides: ReadonlySet<string> = new Set(),
): CollectionPlacement[] | null {
  const assigned = assignWeekdays(workouts, picked)
  if (assigned === null) return null
  return assigned
    .map(({ workout, weekday }): CollectionPlacement => {
      const day = addDays(weekStart, weekday - 1)
      const existing = entriesOn(plan, day)
      return { week, workout, day, existing, isRidden: existing.some((entry) => isRidden(entry, deletedRides)) }
    })
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
}

/** How many days the rider picks to add the whole collection: as many as the busiest week has workouts. */
export function requiredDays(collection: WorkoutCollection, hasFTP: boolean): number {
  const counts = collection.weeks.map((_, index) => workoutsInWeek(collection, index + 1, hasFTP).length)
  return counts.length === 0 ? 0 : Math.max(...counts)
}

/** The days of the week starting `weekStart` that haven't passed. */
export function availableWeekdays(weekStart: PlanDay, today: PlanDay): number[] {
  return weekdays.filter((weekday) => addDays(weekStart, weekday - 1) >= today)
}

/** Every week of a collection, week after week from `firstWeekStart`, on the rider's days. A week with fewer workouts than days uses the first of the days. */
export function collectionPlacements(
  collection: WorkoutCollection,
  hasFTP: boolean,
  firstWeekStart: PlanDay,
  picked: readonly number[],
  plan: Plan,
  deletedRides: ReadonlySet<string> = new Set(),
): CollectionPlacement[] | null {
  if (new Set(picked).size !== requiredDays(collection, hasFTP)) return null
  const days = [...new Set(picked)].sort((a, b) => a - b)
  const result: CollectionPlacement[] = []
  for (let week = 1; week <= Math.max(collection.weeks.length, 1); week += 1) {
    const workouts = workoutsInWeek(collection, week, hasFTP)
    if (workouts.length === 0) continue
    const placed = weekPlacements(workouts, week, addDays(firstWeekStart, (week - 1) * 7), days.slice(0, workouts.length), plan, deletedRides)
    if (placed === null) return null
    result.push(...placed)
  }
  return result
}

// MARK: The Add to plan sheet

export type AdditionStart = 'thisWeek' | 'nextWeek'

/** How far ahead the sheet lets a collection start: a year of weeks. */
export const maximumStartWeeks = 52

/** What decides the Monday an addition starts on: this week or next, plus whole weeks after that. */
export interface StartChoice {
  readonly start: AdditionStart
  /** Whole weeks after the week `start` names; 0 when it starts this week or next. */
  readonly extraWeeks: number
}

/** How many weeks from this week the addition starts: 0 is this week, 1 next week, 5 the week after that and so on. */
export const startOffset = (choices: StartChoice): number => (choices.start === 'thisWeek' ? 0 : 1) + choices.extraWeeks

/** The choices with the addition starting `offset` weeks from this week (0 to `maximumStartWeeks`; anything else is clamped). */
export function withStartOffset<T extends StartChoice>(choices: T, offset: number): T {
  const weeks = Math.min(Math.max(Math.trunc(offset), 0), maximumStartWeeks)
  return weeks === 0 ? { ...choices, start: 'thisWeek', extraWeeks: 0 } : { ...choices, start: 'nextWeek', extraWeeks: weeks - 1 }
}

/** The Monday of the week `offset` weeks from this one. */
export const mondayAtOffset = (today: PlanDay, offset: number): PlanDay => addDays(weekStartOf(today), 7 * offset)

/** Whether the start can be moved to `offset`: not before this week, not past the limit, and this week only while it is possible (`thisWeekIsPossible`). */
export const canStartAt = (offset: number, thisWeekIsPossible: boolean): boolean => offset >= 1 ? offset <= maximumStartWeeks : offset === 0 && thisWeekIsPossible

/** The choices of the sheet that adds a collection's week, or the whole collection, to the Plan: the weekdays picked, the week it starts on, and how each clashing day is resolved. */
export interface AdditionChoices {
  readonly collection: WorkoutCollection
  /** The week to add (from 1), or null for the whole collection. */
  readonly week: number | null
  readonly hasFTP: boolean
  readonly start: AdditionStart
  /** Whole weeks after the week `start` names, so any week from this one on can be chosen. */
  readonly extraWeeks: number
  /** The weekdays picked, 1 for Monday, in order. */
  readonly picked: readonly number[]
  readonly resolutions: Readonly<Record<PlanDay, ClashResolution>>
}

/** How many days the rider picks: the week's rides, or the most any week of the collection has. */
export function requiredFor(choices: Pick<AdditionChoices, 'collection' | 'week' | 'hasFTP'>): number {
  return choices.week === null ? requiredDays(choices.collection, choices.hasFTP) : workoutsInWeek(choices.collection, choices.week, choices.hasFTP).length
}

export function startingChoices(collection: WorkoutCollection, week: number | null, hasFTP: boolean): AdditionChoices {
  const base = { collection, week, hasFTP }
  return { ...base, start: 'nextWeek', extraWeeks: 0, resolutions: {}, picked: defaultWeekdays(requiredFor(base)) }
}

/** The Monday the addition starts on. */
export function firstMonday(choices: AdditionChoices, today: PlanDay): PlanDay {
  return mondayAtOffset(today, startOffset(choices))
}

/** This week is possible only while every picked day is still ahead. */
export function thisWeekAllowed(choices: AdditionChoices, today: PlanDay): boolean {
  const available = availableWeekdays(weekStartOf(today), today)
  return choices.picked.every((weekday) => available.includes(weekday))
}

/** Starts next week when this week is chosen but no longer possible. */
export function settleStart(choices: AdditionChoices, today: PlanDay): AdditionChoices {
  return choices.start === 'thisWeek' && !thisWeekAllowed(choices, today) ? { ...choices, start: 'nextWeek' } : choices
}

/** Picks or unpicks a weekday; a day beyond the required count isn't picked. A change clears the clash choices. */
export function toggleWeekday(choices: AdditionChoices, weekday: number): AdditionChoices {
  if (choices.picked.includes(weekday)) return { ...choices, picked: choices.picked.filter((day) => day !== weekday), resolutions: {} }
  if (choices.picked.length < requiredFor(choices)) return { ...choices, picked: [...choices.picked, weekday].sort((a, b) => a - b), resolutions: {} }
  return choices
}

/** Where each workout goes on `plan`, or null until enough days are picked. */
export function choicePlacements(choices: AdditionChoices, plan: Plan, today: PlanDay, deletedRides: ReadonlySet<string> = new Set()): CollectionPlacement[] | null {
  if (choices.week !== null) {
    return weekPlacements(workoutsInWeek(choices.collection, choices.week, choices.hasFTP), choices.week, firstMonday(choices, today), choices.picked, plan, deletedRides)
  }
  return collectionPlacements(choices.collection, choices.hasFTP, firstMonday(choices, today), choices.picked, plan, deletedRides)
}

/** How many workouts Add puts on the Plan: every free day, and a clashing day only where the collection's workout is chosen and may replace the rider's. */
export function willAdd(choices: AdditionChoices, placements: readonly CollectionPlacement[]): number {
  return placements.filter((placement) => !isClash(placement) || (choices.resolutions[placement.day] === 'useCollections' && canUseCollections(placement))).length
}

/** "Pick 4 days", "Nothing to add", "Add 1 workout" or "Add 4 workouts". */
export function additionButtonTitle(choices: AdditionChoices, placements: readonly CollectionPlacement[] | null): string {
  if (placements === null) return `Pick ${requiredFor(choices)} days`
  const count = willAdd(choices, placements)
  if (count === 0) return 'Nothing to add'
  return count === 1 ? 'Add 1 workout' : `Add ${count} workouts`
}

/** "Add Week 2 to Plan", or "Add all to Plan". */
export const additionTitle = (choices: AdditionChoices): string => (choices.week === null ? 'Add all to Plan' : `Add Week ${choices.week} to Plan`)

/** "4 of 4 picked". */
export const pickedText = (choices: AdditionChoices): string => `${choices.picked.length} of ${requiredFor(choices)} picked`

/** Why that many days are picked, and where the long ride goes. */
export function daysNote(choices: AdditionChoices): string {
  const required = requiredFor(choices)
  if (choices.week !== null) {
    return `Week ${choices.week} has ${required} rides, so pick ${required} days. The long ride goes on your first weekend day.`
  }
  return `${choices.collection.name} has up to ${required} rides a week, so pick ${required} days. Lighter weeks use your first days. The long ride goes on your first weekend day.`
}

export interface AdditionTotals {
  readonly title: string
  readonly figures: string
  readonly detail: string | null
}

/** The totals card: "Week 2 · Build" (or the collection's name), "4 rides · 4:52", and "TSS 316 at 262 W, 3 new, 1 day already planned". */
export function additionTotals(choices: AdditionChoices, placements: readonly CollectionPlacement[] | null, ftpWatts: number | null): AdditionTotals {
  const weeks = choices.week === null ? Array.from({ length: Math.max(choices.collection.weeks.length, 1) }, (_, index) => index + 1) : [choices.week]
  const workouts = weeks.flatMap((week) => workoutsInWeek(choices.collection, week, choices.hasFTP))
  const parts = summaryParts(workouts, ftpWatts)
  const clashes = placements === null ? 0 : placements.filter(isClash).length
  const detail = parts.slice(2)
  if (placements !== null) {
    detail.push(`${placements.length - clashes} new`)
    if (clashes > 0) detail.push(clashes === 1 ? '1 day already planned' : `${clashes} days already planned`)
  }
  return {
    title: choices.week === null ? choices.collection.name : `Week ${choices.week} · ${weekTitle(choices.collection, choices.week)}`,
    figures: parts.slice(0, 2).join(' · '),
    detail: detail.length === 0 ? null : detail.join(', '),
  }
}
