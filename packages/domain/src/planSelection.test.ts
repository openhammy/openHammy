// The Plan's wide layout: the Swift PlanSelectionTests that the frozen planParity fixtures don't already cover (the pane's workout and Coming up
// are checked there), one to one.

import { describe, expect, it } from 'vitest'
import { addDays } from './planDay'
import { type PlanEntry, newEntry } from './plan'
import { plannedFromFixture } from './planFixtures'
import { buildWeek, chosenDay } from './planWeek'

/** Monday 12 October 2026. */
const monday = '2026-10-12'
const entry = (id: string, day: string): PlanEntry => newEntry(id, day, plannedFromFixture('th'))
const week = (plan: PlanEntry[], today: string) => buildWeek({ plan, today, rides: [], ftpWatts: 250 }, monday)

describe('PlanSelection', () => {
  it('shows the chosen day in the day card while the week holds it', () => {
    const shown = week([entry('a', addDays(monday, 3))], addDays(monday, 1))
    expect(chosenDay(addDays(monday, 5), shown).day).toBe(addDays(monday, 5))
    // A day of another week is not held, so the card follows today.
    expect(chosenDay(addDays(monday, 9), shown).day).toBe(addDays(monday, 1))
  })

  it('has the day card follow the week when nothing is chosen', () => {
    const plan = [entry('a', addDays(monday, 3))]
    // The week holds today: its card.
    expect(chosenDay(null, week(plan, addDays(monday, 2))).day).toBe(addDays(monday, 2))
    // Another week: the first day with a workout, else Monday.
    const later = addDays(monday, 14)
    expect(chosenDay(null, week(plan, later)).day).toBe(addDays(monday, 3))
    expect(chosenDay(null, week([], later)).day).toBe(monday)
  })
})
