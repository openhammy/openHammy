import { describe, expect, it } from 'vitest'
import { type MonthRide, addMonths, dayKey, dominantZone, hoursAndMinutes, monthFirst, rideMonth, ridesCount } from './monthRides'

// Wednesday 11 November 2026.
const today = new Date(2026, 10, 11, 12, 0)
const ride = (day: number, hour: number, minutes: number, tss: number | null, zone: number | null, month = 10): MonthRide => ({
  startedAt: new Date(2026, month, day, hour),
  durationSeconds: minutes * 60,
  trainingStress: tss,
  zone,
})

describe("a month of rides", () => {
  const rides = [ride(10, 7, 60, 44, 2), ride(8, 18, 25, 31.4, 3), ride(4, 7, 75, 73, 4), ride(1, 9, 30, 20, null), ride(29, 7, 40, 50, 2, 9)]
  const month = rideMonth(rides, today, today)

  it('totals the rides of the month only', () => {
    expect(month.stats).toEqual({ rides: 4, seconds: (60 + 25 + 75 + 30) * 60, load: 168 })
    expect(month.title).toBe('November 2026')
    expect(month.name).toBe('November')
  })

  it('has no load when no ride has a TSS, never 0', () => {
    expect(rideMonth([ride(3, 7, 20, null, null)], today, today).stats.load).toBeNull()
    expect(rideMonth([], today, today).stats).toEqual({ rides: 0, seconds: 0, load: null })
  })

  it('lays the days out Monday first, in whole weeks', () => {
    // 1 November 2026 is a Sunday: six lead days from October, 30 days, five more of December.
    expect(month.weeks).toHaveLength(6)
    for (const week of month.weeks) expect(week).toHaveLength(7)
    const first = month.weeks[0]!
    expect(first.map((day) => dayKey(day.date))).toEqual(['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01'])
    expect(first.map((day) => day.inMonth)).toEqual([false, false, false, false, false, false, true])
    expect(month.weeks.at(-1)!.at(-1)!.key).toBe('2026-12-06')
  })

  it('puts a dot on each day with a ride, in the zone of its longest ride', () => {
    const days = month.weeks.flat()
    const at = (key: string) => days.find((day) => day.key === key)!
    expect(at('2026-11-10')).toMatchObject({ rides: 1, zone: 2 })
    expect(at('2026-11-04')).toMatchObject({ rides: 1, zone: 4 })
    // A ride whose zones are not known still marks its day, without a zone.
    expect(at('2026-11-01')).toMatchObject({ rides: 1, zone: null })
    expect(at('2026-11-05')).toMatchObject({ rides: 0, zone: null })
    // A ride of the month before is not in this month's days, even where its day is drawn as a lead day.
    expect(at('2026-10-29')).toMatchObject({ rides: 0, inMonth: false })
  })

  it('takes the longest ride of a day for its zone, and marks today', () => {
    const two = rideMonth([ride(10, 7, 30, 20, 5), ride(10, 18, 90, 70, 3)], today, today)
    expect(two.weeks.flat().find((day) => day.key === '2026-11-10')).toMatchObject({ rides: 2, zone: 3 })
    expect(two.weeks.flat().filter((day) => day.isToday).map((day) => day.key)).toEqual(['2026-11-11'])
    expect(rideMonth([], addMonths(today, 1), today).weeks.flat().some((day) => day.isToday)).toBe(false)
  })

  it('fits a month that starts on Monday into four weeks', () => {
    // 1 February 2027 is a Monday and the month has 28 days.
    expect(rideMonth([], new Date(2027, 1, 15), today).weeks).toHaveLength(4)
  })
})

describe('month arithmetic', () => {
  it('moves by whole months across a year', () => {
    expect(monthFirst(new Date(2026, 10, 30))).toEqual(new Date(2026, 10, 1))
    expect(addMonths(new Date(2026, 10, 1), 2)).toEqual(new Date(2027, 0, 1))
    expect(addMonths(new Date(2026, 0, 1), -1)).toEqual(new Date(2025, 11, 1))
  })
})

describe('the main zone of a workout', () => {
  it('is the zone with the most planned time, the higher one on a tie', () => {
    expect(dominantZone([600, 1200, 300, 0, 0, 0, 0])).toBe(2)
    expect(dominantZone([600, 600, 0, 0, 0, 0, 0])).toBe(2)
    expect(dominantZone([0, 0, 0, 2400, 0, 0, 0])).toBe(4)
  })

  it('is unknown where the zones are, or there is no time', () => {
    expect(dominantZone(null)).toBeNull()
    expect(dominantZone([0, 0, 0, 0, 0, 0, 0])).toBeNull()
  })
})

describe('the totals as words', () => {
  it('says time as hours and minutes, and rides in the singular for one', () => {
    expect(hoursAndMinutes(3 * 3600 + 40 * 60)).toBe('3:40')
    expect(hoursAndMinutes(3600)).toBe('1:00')
    expect(hoursAndMinutes(45 * 60)).toBe('45 min')
    expect(hoursAndMinutes(0)).toBe('0 min')
    expect(ridesCount(1)).toBe('1 ride')
    expect(ridesCount(0)).toBe('0 rides')
    expect(ridesCount(4)).toBe('4 rides')
  })
})
