// Today's wide layout: Coming up, the workouts that fill it, the week's standing and its planned zones. No Swift counterpart.

import { describe, expect, it } from 'vitest'
import { type PlanEntry, newEntry, statusOf } from './plan'
import { plannedFromFixture } from './planFixtures'
import { buildWeek } from './planWeek'
import { catalog } from './swiftFixtures'
import { comingUpEntries, comingUpSlots, daysUntilWord, suggestedFill, weekStanding, weekZoneSeconds, weeksLoad } from './todayWide'

const today = '2026-10-14'
const entry = (id: string, day: string, rideId: string | null = null): PlanEntry => ({ ...newEntry(id, day, plannedFromFixture('th')), rideId })

describe('Coming up', () => {
  it('lists the next workouts still to ride after the hero’s, as many as it has room for', () => {
    const plan = [entry('past', '2026-10-12'), entry('hero', today), entry('a', '2026-10-15'), entry('b', '2026-10-17'), entry('c', '2026-10-19'), entry('d', '2026-10-21')]
    expect(comingUpEntries(plan, today, new Set(), 'hero').map((item) => item.id)).toEqual(['a', 'b', 'c'])
    expect(comingUpEntries(plan, today, new Set(), 'hero', 2).map((item) => item.id)).toEqual(['a', 'b'])
    expect(comingUpSlots).toBe(3)
  })

  it('leaves out what is ridden, what was missed and what was removed', () => {
    const removed = { ...entry('gone', '2026-10-15'), deletedAt: '2026-10-13T08:00:00Z' }
    const ridden = entry('done', '2026-10-14', 'ride-1')
    expect(statusOf(ridden, today, new Set()).kind).toBe('done')
    const plan = [entry('past', '2026-10-12'), ridden, removed, entry('next', '2026-10-16')]
    expect(comingUpEntries(plan, today).map((item) => item.id)).toEqual(['next'])
    // A ride that was deleted makes its entry ride-able again.
    expect(comingUpEntries(plan, today, new Set(['ride-1'])).map((item) => item.id)).toEqual(['done', 'next'])
  })

  it('is empty with nothing planned', () => {
    expect(comingUpEntries([], today)).toEqual([])
  })

  it('says how far off a day is', () => {
    expect(daysUntilWord('2026-10-14', today)).toBe('today')
    expect(daysUntilWord('2026-10-15', today)).toBe('tomorrow')
    expect(daysUntilWord('2026-10-17', today)).toBe('in 3 days')
  })
})

describe('the suggested workouts that fill Coming up', () => {
  it('fills only the slots the plan leaves empty, and none when it is full', () => {
    expect(suggestedFill(catalog, [], [], 0)).toHaveLength(3)
    expect(suggestedFill(catalog, [], [], 1)).toHaveLength(2)
    expect(suggestedFill(catalog, [], [], 2)).toHaveLength(1)
    expect(suggestedFill(catalog, [], [], 3)).toEqual([])
    expect(suggestedFill(catalog, [], [], 5)).toEqual([])
    expect(suggestedFill(catalog, [], [], 0, 4)).toHaveLength(4)
  })

  it('never suggests a test, a repeat or a workout that is already planned', () => {
    const fill = suggestedFill(catalog, ['raise_ftp'], ['th', 'ss@slot'], 0)
    expect(fill.map((workout) => workout.id)).not.toContain('th')
    expect(fill.map((workout) => workout.id)).not.toContain('ss')
    expect(new Set(fill.map((workout) => workout.id)).size).toBe(fill.length)
    expect(fill.every((workout) => workout.test === null && !workout.openEnded)).toBe(true)
  })

  it('puts the workouts for the rider’s goals first, then the quick picks', () => {
    const goal = catalog.goals.find((item) => item.id === 'raise_ftp')!
    const wanted = goal.libraryWorkoutIDs.flatMap((id) => catalog.library.find((workout) => workout.id === id && workout.test === null && !workout.openEnded) ?? [])
    expect(wanted.length).toBeGreaterThanOrEqual(3)
    expect(suggestedFill(catalog, ['raise_ftp'], [], 0).map((workout) => workout.id)).toEqual(wanted.slice(0, 3).map((workout) => workout.id))
    // Without goals the quick picks fill it, the same each time.
    expect(suggestedFill(catalog, [], [], 0).map((workout) => workout.id)).toEqual(suggestedFill(catalog, [], [], 0).map((workout) => workout.id))
  })
})

describe('how the week stands', () => {
  const load = { ridden: 0, rides: 0, planned: 238, toCome: 161.6, missed: 1, missedStress: 77, unknownEntries: 0 }

  it('is behind once an entry’s day has passed without a ride, and says what is missed and still to come', () => {
    expect(weekStanding(load)).toEqual({ behind: true, detail: '1 missed · 162 TSS to come' })
    expect(weekStanding({ ...load, missed: 3 }).detail).toBe('3 missed · 162 TSS to come')
  })

  it('is not behind with nothing missed', () => {
    expect(weekStanding({ ...load, missed: 0 })).toEqual({ behind: false, detail: '162 TSS to come' })
    expect(weekStanding({ ...load, missed: 0, toCome: 0 })).toEqual({ behind: false, detail: null })
  })
})

describe('the zones the week’s plan asks for', () => {
  const inputs = (plan: PlanEntry[], ftpWatts: number | null) => ({ plan, today, rides: [], ftpWatts, timeZone: 'Europe/London', deletedRides: new Set<string>() })

  it('adds up each planned workout’s seconds by zone', () => {
    const week = buildWeek(inputs([entry('a', '2026-10-14'), entry('b', '2026-10-16')], 250), today)
    const seconds = weekZoneSeconds(week, catalog, 250)!
    expect(seconds).toHaveLength(7)
    const single = weekZoneSeconds(buildWeek(inputs([entry('a', '2026-10-14')], 250), today), catalog, 250)!
    seconds.forEach((value, zone) => expect(value).toBeCloseTo((single[zone] ?? 0) * 2))
    expect(seconds[3]).toBeGreaterThan(0)
  })

  it('is null with nothing planned', () => {
    expect(weekZoneSeconds(buildWeek(inputs([], 250), today), catalog, 250)).toBeNull()
  })
})

describe('the weeks chart', () => {
  const base = { today, ftpWatts: 250, timeZone: 'Europe/London', deletedRides: new Set<string>() }

  it('is the last eight weeks, oldest first, this week last', () => {
    const weeks = weeksLoad({ ...base, plan: [], rides: [] }, today)
    expect(weeks).toHaveLength(8)
    expect(weeks.map((week) => week.start).slice(-3)).toEqual(['2026-09-28', '2026-10-05', '2026-10-12'])
    expect(weeks.map((week) => week.isCurrent)).toEqual([false, false, false, false, false, false, false, true])
    expect(weeks[0]?.start).toBe('2026-08-24')
  })

  it('puts each week’s rides and plan in it: ridden against planned', () => {
    const rides = [
      { id: 'a', startedAt: new Date(2026, 9, 6, 8), trainingStress: 60 },
      { id: 'b', startedAt: new Date(2026, 9, 14, 7), trainingStress: 31 },
    ]
    const plan = [entry('p1', '2026-10-07'), entry('p2', '2026-10-14'), entry('p3', '2026-10-16')]
    const weeks = weeksLoad({ ...base, plan, rides }, today)
    const last = weeks[7]!
    const before = weeks[6]!
    expect(before.ridden).toBe(60)
    expect(before.planned).toBe(87)
    expect(last.ridden).toBe(31)
    expect(last.planned).toBe(174)
    expect(weeks[5]).toMatchObject({ ridden: 0, planned: null })
  })
})
