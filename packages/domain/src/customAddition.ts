// The choices of the sheet that adds a rider's own collection to the Plan: the weekdays picked, this week or
// next, and how each clashing day is resolved. The days picked decide the weeks: the flat list is split into
// weeks of as many workouts as days, one workout a day. A port of the custom half of
// `CollectionAdditionChoices` in `CollectionPresentation.swift`.

import { type WorkoutCollection, summaryParts, workoutsInWeek } from './catalog'
import {
  type AdditionStart,
  type AdditionTotals,
  type ClashResolution,
  type CollectionPlacement,
  availableWeekdays,
  canUseCollections,
  defaultWeekdays,
  isClash,
  mondayAtOffset,
  startOffset,
  weekdays,
} from './collectionPlanning'
import { type CollectionSources, type CustomCollection, asWorkoutCollection, customPlacements, collectionWeekCount } from './customCollection'
import { workoutsText } from './customCollectionPresentation'
import type { Plan } from './plan'
import { type PlanDay, weekStartOf } from './planDay'

/** The training days a rider's own collection starts with: Tuesday, Thursday and Saturday. */
export const defaultCustomDays = 3

export interface CustomAdditionChoices {
  readonly collection: CustomCollection
  /** What the collection's items are read from. */
  readonly sources: CollectionSources
  readonly hasFTP: boolean
  readonly start: AdditionStart
  /** Whole weeks after the week `start` names, so any week from this one on can be chosen. */
  readonly extraWeeks: number
  /** The weekdays picked, 1 for Monday, in order. */
  readonly picked: readonly number[]
  readonly resolutions: Readonly<Record<PlanDay, ClashResolution>>
}

/** The most days that make sense: as many as the collection has workouts, which the Ramp Test of a rider with no FTP is one of, and no more than a week has. */
export function maximumPickedDays(choices: Pick<CustomAdditionChoices, 'collection' | 'hasFTP'>): number {
  const total = choices.collection.items.length + (choices.hasFTP ? 0 : 1)
  return Math.min(Math.max(total, 1), weekdays.length)
}

/** Adding all of a rider's own collection. */
export function startingCustomChoices(collection: CustomCollection, sources: CollectionSources, hasFTP: boolean): CustomAdditionChoices {
  const base = { collection, sources, hasFTP }
  return { ...base, start: 'nextWeek', extraWeeks: 0, resolutions: {}, picked: defaultWeekdays(Math.min(defaultCustomDays, maximumPickedDays(base))) }
}

/** The fewest days the rider picks. */
export const requiredCustomDays = 1

/** The collection as the Plan will get it: split into weeks of as many workouts as days picked. */
export function scheduledCollection(choices: CustomAdditionChoices): WorkoutCollection {
  return asWorkoutCollection(choices.collection, Math.max(choices.picked.length, 1), choices.hasFTP, choices.sources)
}

/** The Monday the addition starts on. */
export function firstCustomMonday(choices: Pick<CustomAdditionChoices, 'start' | 'extraWeeks'>, today: PlanDay): PlanDay {
  return mondayAtOffset(today, startOffset(choices))
}

/** This week is possible only while every picked day is still ahead. */
export function thisCustomWeekAllowed(choices: Pick<CustomAdditionChoices, 'picked'>, today: PlanDay): boolean {
  const available = availableWeekdays(weekStartOf(today), today)
  return choices.picked.every((weekday) => available.includes(weekday))
}

/** Starts next week when this week is chosen but no longer possible. */
export function settleCustomStart(choices: CustomAdditionChoices, today: PlanDay): CustomAdditionChoices {
  return choices.start === 'thisWeek' && !thisCustomWeekAllowed(choices, today) ? { ...choices, start: 'nextWeek' } : choices
}

/** Picks or unpicks a weekday; a day beyond the most there are workouts for isn't picked. A change clears the clash choices. */
export function toggleCustomWeekday(choices: CustomAdditionChoices, weekday: number): CustomAdditionChoices {
  if (choices.picked.includes(weekday)) return { ...choices, picked: choices.picked.filter((day) => day !== weekday), resolutions: {} }
  if (choices.picked.length < maximumPickedDays(choices)) return { ...choices, picked: [...choices.picked, weekday].sort((a, b) => a - b), resolutions: {} }
  return choices
}

/** Where each workout goes on `plan`, or null until a day is picked. */
export function customChoicePlacements(choices: CustomAdditionChoices, plan: Plan, today: PlanDay, deletedRides: ReadonlySet<string> = new Set()): CollectionPlacement[] | null {
  return customPlacements(choices.collection, choices.hasFTP, firstCustomMonday(choices, today), choices.picked, plan, choices.sources, deletedRides)
}

/** How many workouts Add puts on the Plan: every free day, and a clashing day only where the collection's workout is chosen and may replace the rider's. */
export function customWillAdd(choices: CustomAdditionChoices, placements: readonly CollectionPlacement[]): number {
  return placements.filter((placement) => !isClash(placement) || (choices.resolutions[placement.day] === 'useCollections' && canUseCollections(placement))).length
}

/** "Pick a day": the button before any day is picked. */
export const customPickPrompt = 'Pick a day'

/** "Pick a day", "Nothing to add", "Add 1 workout" or "Add 4 workouts". */
export function customButtonTitle(choices: CustomAdditionChoices, placements: readonly CollectionPlacement[] | null): string {
  if (placements === null) return customPickPrompt
  const count = customWillAdd(choices, placements)
  if (count === 0) return 'Nothing to add'
  return count === 1 ? 'Add 1 workout' : `Add ${count} workouts`
}

/** What the list of placements says until a day is picked. */
export const customPlacementsPrompt = 'Pick a day to see where each workout goes.'

/** "Add to Plan". */
export const customAdditionTitle = 'Add to Plan'

/** "3 days a week". */
export const customPickedText = (choices: Pick<CustomAdditionChoices, 'picked'>): string => (choices.picked.length === 1 ? '1 day a week' : `${choices.picked.length} days a week`)

/** A week's heading in the list of placements: just "Week 2", since the rider's own weeks have no phase. */
export const customWeekHeading = (week: number): string => `Week ${week}`

/** Why those days are picked, and how many weeks that takes. */
export function customDaysNote(choices: CustomAdditionChoices): string {
  const count = choices.collection.items.length + (choices.hasFTP ? 0 : 1)
  const days = Math.max(choices.picked.length, 1)
  const weeks = collectionWeekCount(choices.collection, days, choices.hasFTP)
  const daysText = days === 1 ? '1 day' : `${days} days`
  const weeksText = weeks === 1 ? '1 week' : `${weeks} weeks`
  const sentence = `${choices.collection.name} has ${workoutsText(count)}. Pick the days you train: each gets one workout, week after week. On ${daysText} that takes ${weeksText}.`
  return choices.hasFTP ? sentence : `${sentence} The Ramp Test comes first, since you have no FTP yet.`
}

/** The totals card: the collection's name, "4 rides · 4:52", and "TSS 316 at 262 W, 3 new, 1 day already planned". */
export function customAdditionTotals(choices: CustomAdditionChoices, placements: readonly CollectionPlacement[] | null, ftpWatts: number | null): AdditionTotals {
  const scheduled = scheduledCollection(choices)
  const workouts = Array.from({ length: Math.max(scheduled.weeks.length, 1) }, (_, index) => index + 1).flatMap((week) => workoutsInWeek(scheduled, week, true))
  const parts = summaryParts(workouts, ftpWatts)
  const clashes = placements === null ? 0 : placements.filter(isClash).length
  const detail = parts.slice(2)
  if (placements !== null) {
    detail.push(`${placements.length - clashes} new`)
    if (clashes > 0) detail.push(clashes === 1 ? '1 day already planned' : `${clashes} days already planned`)
  }
  return { title: scheduled.name, figures: parts.slice(0, 2).join(' · '), detail: detail.length === 0 ? null : detail.join(', ') }
}
