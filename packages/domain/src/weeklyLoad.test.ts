import { describe, expect, it } from 'vitest'
import { dayColumn, groupByWeek, loadSubtitle, weekLabel, weekStart, weekTitle, weekTotal, weeklyLoad } from './weeklyLoad'

// Thursday 29 October 2026, midday local time.
const now = new Date(2026, 9, 29, 12, 0)
const ride = (month: number, day: number, hour: number, tss: number | null) => ({ startedAt: new Date(2026, month, day, hour), trainingStress: tss })

describe('weeks', () => {
  it('start on Monday at local midnight', () => {
    expect(weekStart(now)).toEqual(new Date(2026, 9, 26))
    expect(weekStart(new Date(2026, 9, 25, 23, 59))).toEqual(new Date(2026, 9, 19)) // a Sunday belongs to the week before
    expect(weekStart(new Date(2026, 9, 26, 0, 0))).toEqual(new Date(2026, 9, 26))
  })

  it('are eight, oldest first, ending with this one', () => {
    const weeks = weeklyLoad([], now)
    expect(weeks).toHaveLength(8)
    expect(weeks.at(-1)!.start).toEqual(new Date(2026, 9, 26))
    expect(weeks[0]!.start).toEqual(new Date(2026, 8, 7))
  })

  it('sum the TSS of the rides in them', () => {
    const weeks = weeklyLoad([ride(9, 27, 7, 60), ride(9, 29, 18, 45.5), ride(9, 20, 8, 30), ride(8, 1, 8, 99)], now)
    expect(weeks.at(-1)).toMatchObject({ trainingStress: 105.5, rides: 2, ridesWithLoad: 2, knownStress: 105.5 })
    expect(weeks.at(-2)).toMatchObject({ trainingStress: 30, rides: 1 })
    expect(weeks.reduce((sum, week) => sum + week.rides, 0)).toBe(3) // the ride in early September is older than eight weeks
  })

  it('count a ride without a TSS apart, and call a week of only those unknown, not 0', () => {
    const weeks = weeklyLoad([ride(9, 27, 7, null), ride(9, 28, 7, null), ride(9, 20, 8, null), ride(9, 21, 8, 40)], now)
    expect(weeks.at(-1)).toMatchObject({ trainingStress: 0, rides: 2, ridesWithLoad: 0, knownStress: null })
    expect(weeks.at(-2)).toMatchObject({ trainingStress: 40, rides: 2, ridesWithLoad: 1, knownStress: 40 })
    expect(weeks.at(-3)).toMatchObject({ rides: 0, knownStress: 0 })
  })

  it('hold a ride that started on Sunday night in the week before Monday', () => {
    const weeks = weeklyLoad([ride(9, 25, 23, 50), ride(9, 26, 0, 20)], now)
    expect(weeks.at(-1)!.trainingStress).toBe(20)
    expect(weeks.at(-2)!.trainingStress).toBe(50)
  })

  it('follow daylight-saving changes', () => {
    // Clocks went back on Sunday 25 October 2026 in Europe; the week is still Monday to Monday.
    const weeks = weeklyLoad([], now)
    expect(weeks.at(-2)!.start).toEqual(new Date(2026, 9, 19))
  })
})

describe('grouping', () => {
  it('puts the newest week and ride first', () => {
    const rides = [ride(9, 20, 8, 1), ride(9, 29, 18, 2), ride(9, 27, 7, 3), ride(9, 21, 9, 4)]
    const grouped = groupByWeek(rides, (item) => item.startedAt)
    expect(grouped.map((week) => week.rides.map((item) => item.trainingStress))).toEqual([[2, 3], [4, 1]])
    expect(grouped.map((week) => week.start)).toEqual([new Date(2026, 9, 26), new Date(2026, 9, 19)])
  })
})

describe('titles', () => {
  it('say This week, Last week, then dates', () => {
    expect(weekTitle(new Date(2026, 9, 26), now)).toBe('This week')
    expect(weekTitle(new Date(2026, 9, 19), now)).toBe('Last week')
    expect(weekTitle(new Date(2026, 9, 5), now)).toBe('5 – 11 Oct')
    expect(weekTitle(new Date(2026, 8, 28), now)).toBe('28 Sep – 4 Oct')
  })

  it('label a week and a day', () => {
    expect(weekLabel(new Date(2026, 9, 5))).toBe('5 Oct')
    expect(dayColumn(new Date(2026, 8, 24, 18, 42))).toEqual({ weekday: 'Thu', day: '24' })
  })

  it('subtitle the card and total the shown week', () => {
    expect(loadSubtitle(false)).toBe('Actual · 8 weeks')
    expect(loadSubtitle(true)).toBe('Planned vs actual · 8 weeks')
    const weeks = weeklyLoad([ride(9, 27, 7, 343.6), ride(9, 20, 7, 50), ride(9, 21, 7, 20)], now)
    expect(weekTotal(weeks.at(-1)!, true)).toEqual({ value: '344', unit: 'TSS', caption: 'This week' })
    expect(weekTotal(weeks.at(-2)!, false)).toEqual({ value: '70', unit: 'TSS', caption: 'Week of 19 Oct · 2 rides' })
    expect(weekTotal(weeklyLoad([ride(9, 27, 7, null)], now).at(-1)!, true).value).toBeNull()
  })
})
