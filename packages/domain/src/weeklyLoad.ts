// History's weeks (Sources/WorkoutDomain/WeeklyLoad.swift, HistoryPresentation.swift): rides grouped by
// calendar week, the ridden TSS of the last eight, and each week's title. Weeks start on Monday,
// like the Plan's weeks, and follow the browser's time zone, so they survive daylight-saving changes.

import { dayAndMonth, weekdaysShort } from './shortDates'

export interface LoadRide {
  readonly startedAt: Date
  /** The ride's TSS, or null when it cannot be calculated (no power, no FTP, under a minute). */
  readonly trainingStress: number | null
}

export interface LoadWeek {
  /** The week's first moment. */
  readonly start: Date
  /** Sum of the TSS of the rides that have one. */
  readonly trainingStress: number
  readonly rides: number
  /** Of those, the rides with a TSS. */
  readonly ridesWithLoad: number
  /** The planned TSS of the week's plan entries, or null when none has one. History doesn't read the plan yet, so it is null for now. */
  readonly plannedStress: number | null
  /** The week's load, or null when it had rides and none has a TSS: unknown, not 0. */
  readonly knownStress: number | null
}

/** The weeks shown by default: eight, this week included. */
export const defaultWeekCount = 8

/** The Monday at local midnight of the week holding `date`. */
export function weekStart(date: Date): Date {
  const day = (date.getDay() + 6) % 7
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - day)
}

function addWeeks(start: Date, weeks: number): Date {
  return new Date(start.getFullYear(), start.getMonth(), start.getDate() + weeks * 7)
}

/** `count` consecutive weeks ending with the one that holds `now`, oldest first. */
export function weeklyLoad(rides: readonly LoadRide[], now: Date, count = defaultWeekCount): LoadWeek[] {
  const weeks = Math.max(count, 1)
  const current = weekStart(now)
  return Array.from({ length: weeks }, (_, index) => {
    const start = addWeeks(current, -(weeks - 1 - index))
    const end = addWeeks(start, 1)
    const inWeek = rides.filter((ride) => ride.startedAt >= start && ride.startedAt < end)
    const loads = inWeek.flatMap((ride) => (ride.trainingStress === null ? [] : [ride.trainingStress]))
    const trainingStress = loads.reduce((sum, value) => sum + value, 0)
    return {
      start,
      trainingStress,
      rides: inWeek.length,
      ridesWithLoad: loads.length,
      plannedStress: null,
      knownStress: inWeek.length > 0 && loads.length === 0 ? null : trainingStress,
    }
  })
}

export interface RideWeek<Ride> {
  readonly start: Date
  readonly rides: readonly Ride[]
}

/** Rides grouped by calendar week, newest week and ride first. */
export function groupByWeek<Ride>(rides: readonly Ride[], startedAt: (ride: Ride) => Date): RideWeek<Ride>[] {
  const groups = new Map<number, { start: Date; rides: Ride[] }>()
  for (const ride of rides) {
    const start = weekStart(startedAt(ride))
    const group = groups.get(start.getTime()) ?? { start, rides: [] }
    group.rides.push(ride)
    groups.set(start.getTime(), group)
  }
  return [...groups.values()]
    .map((group) => ({ start: group.start, rides: group.rides.sort((a, b) => startedAt(b).getTime() - startedAt(a).getTime()) }))
    .sort((a, b) => b.start.getTime() - a.start.getTime())
}

/** "This week", "Last week", or "28 Sep – 4 Oct" ("5 – 11 Oct" within a month). */
export function weekTitle(start: Date, now: Date): string {
  const current = weekStart(now)
  if (start.getTime() === current.getTime()) return 'This week'
  if (start.getTime() === addWeeks(current, -1).getTime()) return 'Last week'
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6)
  const sameMonth = start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear()
  return `${sameMonth ? start.getDate() : dayAndMonth(start)} – ${dayAndMonth(end)}`
}

/** The chart's axis label for a week: "5 Oct". */
export function weekLabel(start: Date): string {
  return dayAndMonth(start)
}

/** "Actual · 8 weeks", or "Planned vs actual · 8 weeks" once a week has a plan. */
export function loadSubtitle(hasPlan: boolean, weeks = defaultWeekCount): string {
  return hasPlan ? `Planned vs actual · ${weeks} weeks` : `Actual · ${weeks} weeks`
}

export interface WeekTotal {
  /** Null while the week's load is unknown. */
  readonly value: string | null
  readonly unit: string
  readonly caption: string
}

/** The chart header's total for the shown week: "344" "of 410" (or "TSS" without a plan), and "This week" or "Week of 5 Oct · 1 ride". */
export function weekTotal(week: LoadWeek, isCurrent: boolean): WeekTotal {
  const value = week.knownStress === null ? null : String(Math.round(week.knownStress))
  const unit = week.plannedStress === null ? 'TSS' : `of ${Math.round(week.plannedStress)}`
  const caption = isCurrent ? 'This week' : `Week of ${weekLabel(week.start)} · ${week.rides === 1 ? '1 ride' : `${week.rides} rides`}`
  return { value, unit, caption }
}

/** The day column of a row: "Thu" over "24". */
export function dayColumn(date: Date): { weekday: string; day: string } {
  return { weekday: weekdaysShort[date.getDay()]!, day: String(date.getDate()) }
}
