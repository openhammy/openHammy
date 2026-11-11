// Today in choices and words: which card shows, the rest day, what "For your goal" suggests, the quick
// picks, and how the week and the days ahead read. A port of `TodayBoard.swift`, `TodayAhead.swift`,
// `CollectionSuggestions.swift` and the plan-entry lookup of `WorkoutPresentation.swift`. (The greeting
// and the date line are in `today.ts`.)

import { type Catalog, type WorkoutCollection } from './catalog'
import { roundHalfAway, roundedWhole } from './format'
import { type LibraryWorkout, cardSummary, durationLabel, durationOf, metricsOf, roundedMinutes } from './libraryWorkout'
import { riderGoalOrder } from './collectionPlanning'
import { type Plan, type PlanEntry, type PlannedWorkout, liveEntries, nextEntry, statusOf } from './plan'
import { type PlanDay, addDays, dayDate, daysBetween } from './planDay'
import { type PlanDayModel, type PlanItem, type PlanLoad, type PlanWeekModel, dayHeading, weekdayNames } from './planWeek'

/** How many collection cards Today shows for a goal. */
export const todayCollectionLimit = 3
/** How many single workouts Today shows for a goal. */
export const todayWorkoutLimit = 4

// MARK: A plan entry's workout

const slotSeparator = '@'

/**
 * The workout a plan entry rides: the curated one by its id, the built-in test under its own id (one a
 * collection's slot added included), or the copy of the rider's own workout the entry holds.
 */
export function libraryWorkoutOf(planned: PlannedWorkout, catalog: Catalog | null): LibraryWorkout {
  if (planned.source === 'library' && catalog !== null) {
    const curated = catalog.library.find((workout) => workout.id === planned.id)
    if (curated !== undefined) return curated
    const test = catalog.library.find((workout) => workout.test !== null && workout.id === planned.id.split(slotSeparator)[0])
    if (test !== undefined) return test
  }
  return { id: planned.id, name: planned.name, focus: planned.focus, detail: planned.detail, document: planned.workout, test: null, openEnded: false, curated: false }
}

/** The workout as a plan entry holds it. */
export function plannedFromLibrary(workout: LibraryWorkout): PlannedWorkout {
  return { source: workout.curated ? 'library' : 'mine', id: workout.id, name: workout.name, focus: workout.focus, detail: workout.detail, workout: workout.document }
}

// MARK: Suggestions

/** What Today suggests for one of the rider's goals: the collections built for it and the single workouts to ride today. */
export interface GoalSuggestion {
  readonly goal: string
  readonly collectionIds: readonly string[]
  /** Ids of curated Library workouts. */
  readonly workoutIds: readonly string[]
}

/** One suggestion per goal, in the order the onboarding chips show the goals. A goal this version doesn't know (stored by a later one) is left out. */
export function suggestionsFor(goals: ReadonlySet<string> | readonly string[], catalog: Catalog): GoalSuggestion[] {
  const chosen = new Set(goals)
  return riderGoalOrder
    .filter((goal) => chosen.has(goal))
    .map((goal) => ({
      goal,
      collectionIds: catalog.collections.filter((collection) => collection.goals.includes(goal)).slice(0, todayCollectionLimit).map((collection) => collection.id),
      workoutIds: (catalog.goals.find((item) => item.id === goal)?.libraryWorkoutIDs ?? []).slice(0, todayWorkoutLimit),
    }))
}

/** The goal whose suggestions show: the one chosen with a chip, or the first goal. */
export function shownSuggestion(suggestions: readonly GoalSuggestion[], chosen: string | null): GoalSuggestion | undefined {
  return suggestions.find((item) => item.goal === chosen) ?? suggestions[0]
}

export function suggestedCollections(suggestion: GoalSuggestion, catalog: Catalog): WorkoutCollection[] {
  return suggestion.collectionIds.flatMap((id) => catalog.collections.find((collection) => collection.id === id) ?? [])
}

export function suggestedWorkouts(suggestion: GoalSuggestion, catalog: Catalog): LibraryWorkout[] {
  return suggestion.workoutIds.flatMap((id) => catalog.library.find((workout) => workout.id === id) ?? [])
}

// MARK: The card

/** What the workout card shows: the plan's workout for today, or with nothing left to ride today a rest day (on a week with a plan) and what to ride instead. */
export type TodayCard =
  | { readonly kind: 'planned'; readonly item: PlanItem }
  | { readonly kind: 'nothingPlanned'; readonly restDay: boolean; readonly suggestions: readonly GoalSuggestion[] }

const todaysItems = (week: PlanWeekModel): readonly PlanItem[] => week.days.find((day) => day.isToday)?.items ?? []

export function todayCard(week: PlanWeekModel, goals: ReadonlySet<string> | readonly string[], catalog: Catalog): TodayCard {
  const planned = todaysItems(week).find((item) => item.status.kind === 'today')
  if (planned !== undefined) return { kind: 'planned', item: planned }
  return { kind: 'nothingPlanned', restDay: week.hasEntries, suggestions: suggestionsFor(goals, catalog) }
}

/** The rest day's row: "Done for today" once today's workout is ridden, "Rest day" otherwise, and the next entry under it. */
export interface RestDay {
  readonly isDone: boolean
  readonly title: string
  readonly next: PlanEntry | undefined
}

export function restDay(week: PlanWeekModel, plan: Plan, deletedRides: ReadonlySet<string> = new Set()): RestDay {
  const isDone = todaysItems(week).some((item) => item.status.kind === 'done')
  return { isDone, title: isDone ? 'Done for today' : 'Rest day', next: nextEntry(plan, week.today, deletedRides) }
}

// MARK: Quick picks

/** One word for a focus's effort: "easy", "Z2", "steady" or "hard". */
export function effortWord(focus: string): string {
  switch (focus) {
    case 'Recovery':
      return 'easy'
    case 'Endurance':
      return 'Z2'
    case 'Tempo':
    case 'Sweet Spot':
      return 'steady'
    default:
      return 'hard'
  }
}

/** A quick pick: a workout and one word for its effort. */
export interface QuickPick {
  readonly workout: LibraryWorkout
  readonly effort: string
  /** "40 min · easy". */
  readonly detail: string
}

/** The four quick picks: the shortest curated workout, an endurance, a hard and a steady one, each with one word for its effort. */
export function quickPicks(catalog: Catalog): QuickPick[] {
  const curated = catalog.library.filter((workout) => workout.test === null)
  const picks: LibraryWorkout[] = []
  const pick = (focuses: readonly string[], candidates: readonly LibraryWorkout[] = curated): void => {
    const open = candidates.filter((candidate) => !picks.some((item) => item.id === candidate.id))
    const next = focuses.length === 0 ? open[0] : focuses.map((focus) => open.find((candidate) => candidate.focus === focus)).find((found) => found !== undefined)
    if (next !== undefined) picks.push(next)
  }
  pick([], [...curated].sort((a, b) => durationOf(a) - durationOf(b)))
  pick(['Endurance'])
  pick(['VO₂ Max', 'Anaerobic', 'Threshold'])
  pick(['Sweet Spot', 'Tempo'])
  return picks.map((workout) => ({ workout, effort: effortWord(workout.focus), detail: `${roundedMinutes(workout)} min · ${effortWord(workout.focus)}` }))
}


/** "40 min · TSS 28", "≈25 min · sets FTP" for a test, or "40 min · easy" without an FTP: a goal workout's tile. */
export function goalWorkoutDetail(workout: LibraryWorkout, ftpWatts: number | null): string {
  const minutes = roundedMinutes(workout)
  if (workout.test !== null) return '≈25 min · sets FTP'
  const stress = metricsOf(workout, ftpWatts)?.displayed.trainingStressScore
  if (stress !== null && stress !== undefined) return `${minutes} min · TSS ${stress}`
  return `${minutes} min · ${effortWord(workout.focus)}`
}

/** "Threshold · 1:10:00 · IF 0.86 · TSS 87": the planned card's line, the focus leading. */
export function plannedSummary(workout: LibraryWorkout, ftpWatts: number | null, locale?: string): string {
  const summary = cardSummary(workout, ftpWatts, locale)
  return `${workout.focus} · ${durationLabel(workout)}${summary.slice(workout.focus.length)}`
}

// MARK: The days ahead

/** "Tomorrow", or the weekday `day` falls on. */
export function dayName(day: PlanDay, today: PlanDay): string {
  if (daysBetween(today, day) === 1) return 'Tomorrow'
  return weekdayNames[dayDate(day).getDay()]!
}

/** The workout the phone's Today leads with once today's is done or there is none: the first one after today still to ride, however far ahead. */
export function upNextEntry(plan: Plan, today: PlanDay, deletedRides: ReadonlySet<string> = new Set()): PlanEntry | undefined {
  return nextEntry(plan, today, deletedRides, 3650)
}

/** What the hero says above the workout's name: "Today · Up next", "Tomorrow · Up next", or "Thursday 12 November · Up next". */
export function upNextKicker(day: PlanDay, today: PlanDay): string {
  const when = day === today ? 'Today' : daysBetween(today, day) === 1 ? 'Tomorrow' : dayHeading(day, false)
  return `${when} · Up next`
}

/** "Tomorrow: Recovery Spin 40": the next entry's line. */
export const nextLine = (entry: PlanEntry, today: PlanDay): string => `${dayName(entry.day, today)}: ${entry.workout.name}`

/** "1:04:00 · TSS 76 · done": a row of what is ahead, or the last ride. */
export function aheadDetail(duration: string, stress: number | null, outcome: string | null = null): string {
  return [duration, stress === null ? null : `TSS ${loadFigure(stress)}`, outcome].flatMap((part) => part ?? []).join(' · ')
}

/** A figure as the summaries show it: one decimal under 10, whole numbers above. */
export function loadFigure(score: number): string {
  return score < 10 ? score.toFixed(1) : String(roundedWhole(score))
}

/** "Last ride · Tuesday". */
export const lastRideKicker = (startedAt: Date): string => `Last ride · ${weekdayNames[startedAt.getDay()]}`

export type AheadDay = { readonly kind: 'planned'; readonly entry: PlanEntry } | { readonly kind: 'rest'; readonly day: PlanDay }

/** The `count` days after `today`, in order, each with its first entry still to ride or as a rest day. */
export function daysAhead(plan: Plan, today: PlanDay, deletedRides: ReadonlySet<string> = new Set(), count = 2): AheadDay[] {
  const live = liveEntries(plan)
  return Array.from({ length: Math.max(count, 0) }, (_, index): AheadDay => {
    const day = addDays(today, index + 1)
    const entry = live.find((item) => item.day === day && statusOf(item, today, deletedRides).kind === 'upcoming')
    return entry === undefined ? { kind: 'rest', day } : { kind: 'planned', entry }
  })
}

// MARK: This week

/** Before the first ride and with nothing planned this week, This week shows no load: load is never estimated. */
export const showsNoLoadYet = (hasRides: boolean, week: PlanWeekModel): boolean => !hasRides && !week.hasEntries

/** The week's ridden load and, when anything is planned, the planned load: "344" of "410 TSS". */
export function weekTotal(load: PlanLoad): { ridden: string; rest: string } {
  const ridden = String(roundHalfAway(load.ridden))
  return { ridden, rest: load.planned === null ? 'TSS' : `of ${roundHalfAway(load.planned)} TSS` }
}

/** One day of This week's bars. */
export interface DayBar {
  readonly day: PlanDay
  readonly kind: 'ridden' | 'planned' | 'today' | 'missed' | 'rest'
  readonly stress: number | null
  /** "Tuesday, ridden, 54 TSS", "Wednesday, rest", "Thursday, planned, 2×20 Threshold". */
  readonly label: string
}

/** The week's days as bars: a day with a ride is ridden, otherwise its first entry decides. */
export function dayBars(week: PlanWeekModel): DayBar[] {
  return week.days.map((day: PlanDayModel): DayBar => {
    const weekday = weekdayNames[dayDate(day.day).getDay()]!
    if (day.rides > 0) return { day: day.day, kind: 'ridden', stress: day.riddenStress, label: `${weekday}, ridden, ${roundHalfAway(day.riddenStress)} TSS` }
    const item = day.items[0]
    if (item === undefined) return { day: day.day, kind: 'rest', stress: null, label: `${weekday}, rest` }
    const state =
      item.status.kind === 'done' ? 'Done' : item.status.kind === 'missed' ? 'Missed' : item.status.kind === 'today' ? 'planned today' : 'planned'
    const kind = item.status.kind === 'done' ? 'ridden' : item.status.kind === 'upcoming' ? 'planned' : item.status.kind
    return { day: day.day, kind, stress: item.shownStress, label: `${weekday}, ${state}, ${item.entry.workout.name}` }
  })
}

/** The duration text a plan row shows for its workout. */
export const plannedDuration = (planned: PlannedWorkout, catalog: Catalog | null): string => durationLabel(libraryWorkoutOf(planned, catalog))
