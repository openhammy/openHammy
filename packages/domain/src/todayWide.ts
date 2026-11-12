// Today's wide layout (a computer, an iPad): the Coming up list and the workouts that fill it when the plan has too few, how the week
// stands, and the zones the week's plan asks for. Not in the iPhone app's Swift (its Today is the phone layout); every figure here is
// read from the plan and the Library, never estimated.

import type { Catalog } from './catalog'
import { type LibraryWorkout, plannedZoneSeconds } from './libraryWorkout'
import { type Plan, type PlanEntry, liveEntries, statusOf } from './plan'
import { type PlanDay, addDays, daysBetween, weekStartOf } from './planDay'
import { type PlanInputs, type PlanLoad, type PlanWeekModel, buildWeek } from './planWeek'
import { roundHalfAway } from './format'
import { libraryWorkoutOf, quickPicks, suggestionsFor } from './todayBoard'

/** How many workouts the Coming up card has room for. */
export const comingUpSlots = 3

/**
 * The next workouts still to ride, in order: today's and every later day's that aren't Done, leaving out the one the hero shows
 * (`heroId`), so the card lists what comes after it.
 */
export function comingUpEntries(plan: Plan, today: PlanDay, deletedRides: ReadonlySet<string> = new Set(), heroId?: string, count = comingUpSlots): PlanEntry[] {
  return liveEntries(plan)
    .filter((entry) => {
      if (entry.id === heroId) return false
      const status = statusOf(entry, today, deletedRides).kind
      return status === 'today' || status === 'upcoming'
    })
    .slice(0, Math.max(count, 0))
}

/** "today", "tomorrow" or "in 3 days": how far off a planned day is. */
export function daysUntilWord(day: PlanDay, today: PlanDay): string {
  const days = daysBetween(today, day)
  if (days <= 0) return 'today'
  return days === 1 ? 'tomorrow' : `in ${days} days`
}

const slotSeparator = '@'

/**
 * The Library workouts that fill the slots of Coming up the plan leaves empty: `slots - shown` of them, none when the card is full.
 * Workouts for the rider's goals come first, then the quick picks; a test is never suggested, and neither is a workout the card or
 * the hero already has (`takenIds`, the ids of the planned workouts).
 */
export function suggestedFill(catalog: Catalog, goals: ReadonlySet<string> | readonly string[], takenIds: readonly string[], shown: number, slots = comingUpSlots): LibraryWorkout[] {
  const needed = slots - shown
  if (needed <= 0) return []
  const taken = new Set(takenIds.map((id) => id.split(slotSeparator)[0]))
  const byGoal = suggestionsFor(goals, catalog).flatMap((suggestion) => suggestion.workoutIds.flatMap((id) => catalog.library.find((workout) => workout.id === id) ?? []))
  const fill: LibraryWorkout[] = []
  for (const workout of [...byGoal, ...quickPicks(catalog).map((pick) => pick.workout)]) {
    if (workout.test !== null || workout.openEnded || taken.has(workout.id) || fill.some((chosen) => chosen.id === workout.id)) continue
    fill.push(workout)
    if (fill.length === needed) break
  }
  return fill
}

/** How the week stands against its plan: behind once an entry's day has passed without a ride, with what is missed and what is still to come. */
export interface WeekStanding {
  readonly behind: boolean
  /** "1 missed · 162 TSS to come", or null when there is neither. */
  readonly detail: string | null
}

export function weekStanding(load: PlanLoad): WeekStanding {
  const parts = [load.missed > 0 ? `${load.missed} missed` : null, load.toCome > 0 ? `${roundHalfAway(load.toCome)} TSS to come` : null].flatMap((part) => part ?? [])
  return { behind: load.missed > 0, detail: parts.length === 0 ? null : parts.join(' · ') }
}

/**
 * The planned seconds in each power zone over the week's plan, Z1 first: what its workouts ask for, not what was ridden. Null when no
 * workout's zones are known (no FTP, or nothing planned).
 */
export function weekZoneSeconds(week: PlanWeekModel, catalog: Catalog | null, ftpWatts: number | null): number[] | null {
  const total: number[] = []
  for (const day of week.days) {
    for (const item of day.items) {
      const seconds = plannedZoneSeconds(libraryWorkoutOf(item.entry.workout, catalog), ftpWatts)
      if (seconds === null) continue
      seconds.forEach((value, zone) => {
        total[zone] = (total[zone] ?? 0) + value
      })
    }
  }
  return total.some((value) => value > 0) ? total : null
}

/** One week of the weeks chart: what was ridden against what the plan had for it. */
export interface WeekLoad {
  /** The week's Monday. */
  readonly start: PlanDay
  /** The TSS of every ride that started in the week, planned or not. */
  readonly ridden: number
  /** The planned TSS of the week's entries, ridden or not; null when the plan had none with a TSS. */
  readonly planned: number | null
  readonly isCurrent: boolean
}

/** The load of the last `count` weeks, oldest first and this week last: ridden against planned, as the plan and the rides stand now. */
export function weeksLoad(inputs: PlanInputs, today: PlanDay, count = 8): WeekLoad[] {
  const current = weekStartOf(today)
  return Array.from({ length: Math.max(count, 1) }, (_, index) => {
    const start = addDays(current, -7 * (Math.max(count, 1) - 1 - index))
    const { load } = buildWeek(inputs, start)
    return { start, ridden: load.ridden, planned: load.planned, isCurrent: start === current }
  })
}
