// The Plan page's week and month, and the words around them: ports of `PlanWeek.swift`, `PlanMonth.swift`,
// `PlanPresentation.swift` and `PlanSelection.swift`.
//
// Every state is worked out from the day it is where the rider is now (`today`), never stored: an entry
// is Done once a saved ride is linked to it, Missed once its day has passed without one, Today on its
// own day, and upcoming before that. A ride belongs to the day it started on in the rider's time zone.
//
// Planned load is the workout's TSS at the rider's current FTP, as the Library shows it (whole numbers,
// so the week's total is the sum of its rows); it is null for a workout that can't be worked out without
// an FTP. Ridden load is the measured TSS of every ride that started in the week, planned or not.
// Nothing is estimated beyond the workout's own targets.

import { roundHalfAway } from './format'
import { type Plan, type PlanEntry, type PlannedWorkout, type EntryStatus, liveEntries, statusOf, weekEntries } from './plan'
import { type PlanDay, addDays, dayDate, daysBetween, isInSameMonth, monthStartAdding, monthStartOf, planDayOf, weekStartOf } from './planDay'
import { plannedMetrics } from './plannedMetrics'
import { dayAndMonth } from './shortDates'

export const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const
export const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const

/** A saved ride as the plan sees it: which ride, when it started and its training stress. */
export interface PlanRide {
  readonly id: string
  readonly startedAt: Date
  /** The ride's TSS, or null when it can't be calculated (no power, no FTP, under a minute). */
  readonly trainingStress: number | null
}

// An open-ended test lasts until the rider ends it, so its load can't be known. A collection slot adds
// a test under the test's own id, then the slot after an "@".
const slotSeparator = '@'
/** The id of the FTP-based Ramp Test, the one test with no planned length. */
export const openEndedTestId = 'ftp-test-ramp-ftp'

/** Whether a planned workout is the open-ended FTP test, however it was added. */
export const isOpenEndedPlanned = (workout: PlannedWorkout): boolean => workout.source === 'library' && workout.id.split(slotSeparator)[0] === openEndedTestId

/** A workout's planned TSS at `ftpWatts`, rounded as the Library shows it; null when it can't be worked out or can't be known. */
export function plannedStress(workout: PlannedWorkout, ftpWatts: number | null): number | null {
  if (isOpenEndedPlanned(workout)) return null
  try {
    return plannedMetrics(workout.workout, ftpWatts).displayed.trainingStressScore
  } catch {
    return null
  }
}

export interface PlanItem {
  readonly entry: PlanEntry
  readonly status: EntryStatus
  /** The workout's TSS at the current FTP, or null when it needs an FTP the rider hasn't set. */
  readonly plannedStress: number | null
  /** The linked ride's TSS once Done, when the ride is known and has one. */
  readonly riddenStress: number | null
  /** What the row shows: the ridden TSS once Done, the planned TSS before. */
  readonly shownStress: number | null
}

export interface PlanDayModel {
  readonly day: PlanDay
  /** The day's entries in the order they were added; empty on a rest day. */
  readonly items: readonly PlanItem[]
  /** The TSS of the rides that started this day, planned or not. */
  readonly riddenStress: number
  /** Rides that started this day. */
  readonly rides: number
  readonly isToday: boolean
  readonly isRest: boolean
}

/** The week's load in the three parts the load bar draws. */
export interface PlanLoad {
  /** The TSS of every ride that started this week, planned or not. */
  readonly ridden: number
  readonly rides: number
  /** The planned TSS of every entry this week, ridden or not; null when no entry has one. */
  readonly planned: number | null
  /** The planned TSS of the entries still to ride: today's and later days' that aren't Done. */
  readonly toCome: number
  /** Entries whose day passed without a ride. */
  readonly missed: number
  readonly missedStress: number
  /** Entries whose TSS can't be worked out without an FTP. */
  readonly unknownEntries: number
}

/** What tapping a day's row (or, in the month, its card) does. */
export type PlanAction =
  | { readonly kind: 'openRide'; readonly rideId: string }
  | { readonly kind: 'openWorkout'; readonly entryId: string }
  | { readonly kind: 'addWorkout'; readonly day: PlanDay }

/** One row of the week list: a day's workout, or a rest day. */
export interface PlanRow {
  readonly day: PlanDayModel
  /** Null on a rest day. */
  readonly item: PlanItem | null
  readonly id: string
  /** A workout openHammy owns and has still to ride can be dragged to another day; a rest day, a ridden workout or one from intervals.icu can't. */
  readonly isMovable: boolean
  /** A workout still to ride can be ridden, whoever made it; the ones intervals.icu made can't be moved or swapped but can be ridden. */
  readonly canRide: boolean
  /** A ridden workout opens its ride; any other workout, still to ride or Missed, its detail; a rest day the picker. */
  readonly action: PlanAction
}

export interface PlanWeekModel {
  /** The week's Monday. */
  readonly start: PlanDay
  readonly today: PlanDay
  /** Monday to Sunday. */
  readonly days: readonly PlanDayModel[]
  readonly load: PlanLoad
  /** One row per workout and one per rest day. */
  readonly rows: readonly PlanRow[]
  readonly hasEntries: boolean
  /** The week holds today. */
  readonly isCurrent: boolean
}

export interface PlanInputs {
  readonly plan: Plan
  readonly today: PlanDay
  readonly rides: readonly PlanRide[]
  /** Rides the rider deleted; an entry linked to one is no longer Done. */
  readonly deletedRides?: ReadonlySet<string>
  /** The rider's current FTP, for planned TSS. */
  readonly ftpWatts: number | null
  /** Where the rider is now, to place each ride on its day (the browser's zone by default). */
  readonly timeZone?: string | undefined
}

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0)

/** The rides by the day they started on. */
function ridesByDay(rides: readonly PlanRide[], timeZone: string | undefined): Map<PlanDay, PlanRide[]> {
  const result = new Map<PlanDay, PlanRide[]>()
  for (const ride of rides) {
    const day = planDayOf(ride.startedAt, timeZone)
    result.set(day, [...(result.get(day) ?? []), ride])
  }
  return result
}

export function rowsOf(days: readonly PlanDayModel[]): PlanRow[] {
  return days.flatMap((day): PlanRow[] => {
    if (day.isRest) return [rowFor(day, null)]
    return day.items.map((item) => rowFor(day, item))
  })
}

function rowFor(day: PlanDayModel, item: PlanItem | null): PlanRow {
  const action: PlanAction =
    item === null
      ? { kind: 'addWorkout', day: day.day }
      : item.status.kind === 'done'
        ? { kind: 'openRide', rideId: item.status.rideId }
        : { kind: 'openWorkout', entryId: item.entry.id }
  return { day, item, id: item?.entry.id ?? `rest-${day.day}`, isMovable: item !== null && item.status.kind !== 'done' && item.entry.madeBy !== 'intervals', canRide: item !== null && item.status.kind !== 'done', action }
}

/** One week of a rider's plan (Monday to Sunday) as the Plan page and Today show it: each day with its entries and their state, and the week's load. */
export function buildWeek(inputs: PlanInputs, containing: PlanDay): PlanWeekModel {
  const { plan, today, rides, ftpWatts } = inputs
  const deletedRides = inputs.deletedRides ?? new Set<string>()
  const start = weekStartOf(containing)
  const entries = weekEntries(plan, containing)
  const byId = new Map<string, PlanRide>()
  for (const ride of rides) if (!byId.has(ride.id)) byId.set(ride.id, ride)
  const byDay = ridesByDay(rides, inputs.timeZone)

  const days = Array.from({ length: 7 }, (_, offset): PlanDayModel => {
    const date = addDays(start, offset)
    const items = entries
      .filter((entry) => entry.day === date)
      .map((entry): PlanItem => {
        const status = statusOf(entry, today, deletedRides)
        const ridden = status.kind === 'done' ? (byId.get(status.rideId)?.trainingStress ?? null) : null
        const planned = plannedStress(entry.workout, ftpWatts)
        return { entry, status, plannedStress: planned, riddenStress: ridden, shownStress: status.kind === 'done' && ridden !== null ? ridden : planned }
      })
    const dayRides = byDay.get(date) ?? []
    return {
      day: date,
      items,
      riddenStress: sum(dayRides.flatMap((ride) => (ride.trainingStress === null ? [] : [ride.trainingStress]))),
      rides: dayRides.length,
      isToday: date === today,
      isRest: items.length === 0,
    }
  })

  const items = days.flatMap((day) => day.items)
  const known = items.flatMap((item) => (item.plannedStress === null ? [] : [item.plannedStress]))
  const toCome = items.filter((item) => item.status.kind === 'today' || item.status.kind === 'upcoming')
  const missed = items.filter((item) => item.status.kind === 'missed')
  const load: PlanLoad = {
    ridden: sum(days.map((day) => day.riddenStress)),
    rides: sum(days.map((day) => day.rides)),
    planned: known.length === 0 ? null : sum(known),
    toCome: sum(toCome.flatMap((item) => (item.plannedStress === null ? [] : [item.plannedStress]))),
    missed: missed.length,
    missedStress: sum(missed.flatMap((item) => (item.plannedStress === null ? [] : [item.plannedStress]))),
    unknownEntries: items.length - known.length,
  }
  return {
    start,
    today,
    days,
    load,
    rows: rowsOf(days),
    hasEntries: days.some((day) => !day.isRest),
    isCurrent: start === weekStartOf(today),
  }
}

// MARK: Month

/** What a day's cell shows under its number. */
export type MonthMarker = 'done' | 'missed' | 'planned'

export interface MonthCell {
  /** The day with its entries, states and load, as the week list has it. */
  readonly day: PlanDayModel
  /** The day belongs to the month shown, not to the one before or after it. */
  readonly isInMonth: boolean
  readonly date: PlanDay
  readonly isToday: boolean
  /** Nothing on a rest day. Several workouts show the one that needs attention first: Missed, then still to ride, and Done only once all of them are. */
  readonly marker: MonthMarker | null
}

export interface PlanMonthModel {
  /** The month's first day. */
  readonly start: PlanDay
  readonly today: PlanDay
  /** Whole weeks, Monday to Sunday: four to six rows of seven cells. */
  readonly weeks: readonly (readonly MonthCell[])[]
  /** Planned workouts not yet ridden from today to the month's end. */
  readonly stillToRide: number
  readonly defaultSelection: PlanDay
}

function markerOf(day: PlanDayModel): MonthMarker | null {
  const statuses = day.items.map((item) => item.status.kind)
  if (statuses.length === 0) return null
  if (statuses.includes('missed')) return 'missed'
  if (statuses.some((kind) => kind !== 'done')) return 'planned'
  return 'done'
}

/** What a calendar opens on in the month holding `day`: today in the month that holds it, the month's first day in any other. */
export function defaultMonthSelection(day: PlanDay, today: PlanDay): PlanDay {
  return isInSameMonth(today, day) ? today : monthStartOf(day)
}

/** One month as the calendar shows it: whole weeks from the week holding the 1st to the week holding the last day. */
export function buildMonth(inputs: PlanInputs, containing: PlanDay): PlanMonthModel {
  const start = monthStartOf(containing)
  const first = weekStartOf(start)
  const last = weekStartOf(addDays(monthStartAdding(start, 1), -1))
  const weekCount = daysBetween(first, last) / 7 + 1
  const weeks = Array.from({ length: weekCount }, (_, index) =>
    buildWeek(inputs, addDays(first, index * 7)).days.map(
      (day): MonthCell => ({ day, isInMonth: isInSameMonth(day.day, containing), date: day.day, isToday: day.isToday, marker: markerOf(day) }),
    ),
  )
  const stillToRide = weeks
    .flat()
    .filter((cell) => cell.isInMonth)
    .flatMap((cell) => cell.day.items)
    .filter((item) => item.status.kind === 'today' || item.status.kind === 'upcoming').length
  return { start, today: inputs.today, weeks, stillToRide, defaultSelection: defaultMonthSelection(containing, inputs.today) }
}

// MARK: Words

/** "28 Sep – 4 Oct", or "5 – 11 Oct" within a month. */
export function weekRange(monday: PlanDay): string {
  const sunday = addDays(monday, 6)
  const last = dayAndMonth(dayDate(sunday))
  const sameMonth = monday.slice(0, 7) === sunday.slice(0, 7)
  const first = sameMonth ? String(dayDate(monday).getDate()) : dayAndMonth(dayDate(monday))
  return `${first} – ${last}`
}

/** "This week", "Next week", "Last week", "In 3 weeks" or "2 weeks ago". */
export function relativeWeek(offset: number): string {
  if (offset === 0) return 'This week'
  if (offset === 1) return 'Next week'
  if (offset === -1) return 'Last week'
  return offset > 1 ? `In ${offset} weeks` : `${-offset} weeks ago`
}

const whole = (value: number): number => roundHalfAway(value)

/** "121 of 274 TSS", or "121 TSS" when nothing is planned: the load card's total. */
export function loadTotal(load: PlanLoad): string {
  const ridden = whole(load.ridden)
  return load.planned === null ? `${ridden} TSS` : `${ridden} of ${whole(load.planned)} TSS`
}

/** "Ridden 121 · planned still to come 153 · 1 missed". */
export function loadLine(load: PlanLoad): string {
  const parts = [`Ridden ${whole(load.ridden)}`]
  if (load.toCome > 0) parts.push(`planned still to come ${whole(load.toCome)}`)
  if (load.missed > 0) parts.push(`${load.missed} missed`)
  if (load.unknownEntries > 0) {
    parts.push(load.unknownEntries === 1 ? '1 workout needs an FTP for its TSS' : `${load.unknownEntries} workouts need an FTP for their TSS`)
  }
  return parts.join(' · ')
}

/** "1:00:00 · 45 TSS": the ridden TSS once Done, the planned TSS before; "Not ridden" when missed. `duration` is the workout's length as the Library words it. */
export function itemDetail(item: PlanItem, duration: string): string {
  switch (item.status.kind) {
    case 'missed':
      return 'Not ridden'
    case 'done':
      return item.riddenStress === null ? duration : `${duration} · ${whole(item.riddenStress)} TSS`
    case 'today':
    case 'upcoming':
      return item.plannedStress === null ? duration : `${duration} · ${whole(item.plannedStress)} TSS`
  }
}

/** "Saturday 3 October", with " · Today" on today. */
export function dayHeading(day: PlanDay, isToday: boolean): string {
  const date = dayDate(day)
  const text = `${weekdayNames[date.getDay()]} ${date.getDate()} ${monthNames[date.getMonth()]}`
  return isToday ? `${text} · Today` : text
}

/** The word a state shows: Done, Missed, Today; none on a later day. */
export function stateWord(status: EntryStatus): string | null {
  switch (status.kind) {
    case 'done':
      return 'Done'
    case 'missed':
      return 'Missed'
    case 'today':
      return 'Today'
    case 'upcoming':
      return null
  }
}

export const markerWord: Record<MonthMarker, string> = { done: 'Done', missed: 'Missed', planned: 'Planned' }

/** "Saturday 3 October · Planned": a planned workout's header, the entry's day and where it stands; null once it is done, when the ride says so. */
export function entryCaption(entry: PlanEntry, today: PlanDay, deletedRides: ReadonlySet<string> = new Set()): string | null {
  const date = dayHeading(entry.day, false)
  switch (statusOf(entry, today, deletedRides).kind) {
    case 'done':
      return null
    case 'today':
      return `${date} · Today`
    case 'missed':
      return `${date} · Missed`
    case 'upcoming':
      return `${date} · Planned`
  }
}

/** "2×20 Threshold deleted": the Undo bar after a delete. */
export const deletedMessage = (entry: PlanEntry): string => `${entry.workout.name} deleted`

/** "2×20 Threshold added to Wednesday 14 October": the Undo bar after a workout is put on a day from the Library. */
export const addedMessage = (entry: PlanEntry): string => `${entry.workout.name} added to ${dayHeading(entry.day, false)}`

/** Where the Add a workout dialog's choice goes, and what that day holds: "Adds to Tue 10 Nov." and "Tue is empty." or "Tue already has 2×20 Threshold.". */
export function addTargetLine(day: PlanDay, holds: readonly string[]): { readonly day: string; readonly holds: string } {
  const date = dayDate(day)
  const weekday = weekdayNames[date.getDay()]!.slice(0, 3)
  return {
    day: `${weekday} ${date.getDate()} ${monthNames[date.getMonth()]!.slice(0, 3)}`,
    holds: holds.length === 0 ? `${weekday} is empty.` : `${weekday} already has ${holds.join(', ')}.`,
  }
}

/** "3 workouts still to ride". */
export function stillToRideLine(count: number): string {
  if (count === 0) return 'No workouts still to ride'
  return count === 1 ? '1 workout still to ride' : `${count} workouts still to ride`
}

/** Which of the Plan page's two views the rider last chose: the week until the rider first picks the month. */
export type PlanViewMode = 'week' | 'month'

export const planViewStorageKey = 'openhammy.planView'

/** The mode stored as `value`; the week when nothing (or nothing known) is stored. */
export function planViewMode(value: string | null | undefined): PlanViewMode {
  return value === 'month' ? 'month' : 'week'
}

// MARK: Selection

/**
 * The entry the wide pane shows for `week`. The chosen one stays while the week holds it and it can
 * still be opened: a ridden workout opens its ride, never the pane. Otherwise the pane follows the week
 * by itself: today's workout, else the first one still to ride, else the first Missed one; null when
 * every workout is ridden or the week is empty.
 */
export function shownEntry(selected: string | null, week: PlanWeekModel): string | null {
  const open = week.days.flatMap((day) => day.items).filter((item) => item.status.kind !== 'done')
  if (selected !== null && open.some((item) => item.entry.id === selected)) return selected
  const first = open.find((item) => item.status.kind === 'today') ?? open.find((item) => item.status.kind === 'upcoming') ?? open[0]
  return first?.entry.id ?? null
}

/**
 * The day the Plan's day card shows for `week`: the chosen day while the week holds it, otherwise today when the week holds today,
 * else the week's first day with a workout, else its Monday.
 */
export function chosenDay(chosen: PlanDay | null, week: PlanWeekModel): PlanDayModel {
  const held = chosen === null ? undefined : week.days.find((day) => day.day === chosen)
  return held ?? week.days.find((day) => day.isToday) ?? week.days.find((day) => !day.isRest) ?? week.days[0]!
}

/** The workouts still to ride on the days after `day`, soonest first, at most `limit`: the month's "Coming up". */
export function comingUp(after: PlanDay, inputs: PlanInputs, limit: number): PlanItem[] {
  const deletedRides = inputs.deletedRides ?? new Set<string>()
  const entries = liveEntries(inputs.plan)
    .filter((entry) => {
      if (entry.day <= after) return false
      const kind = statusOf(entry, inputs.today, deletedRides).kind
      return kind === 'today' || kind === 'upcoming'
    })
    .slice(0, limit)
  const weeks = new Map<PlanDay, PlanWeekModel>()
  return entries.flatMap((entry) => {
    const start = weekStartOf(entry.day)
    const week = weeks.get(start) ?? buildWeek(inputs, start)
    weeks.set(start, week)
    const item = week.days.flatMap((day) => day.items).find((candidate) => candidate.entry.id === entry.id)
    return item === undefined ? [] : [item]
  })
}
