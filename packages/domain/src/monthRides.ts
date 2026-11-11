// History's month on a phone: the month's totals (rides, time, load) and a Monday-first grid where each day
// that holds a ride carries one dot in the zone the ride spent most of its time in. Dates follow the
// browser's time zone, like History's weeks, so a ride lands on the day the rider saw it on.

import { monthNames } from './planWeek'
import { roundHalfAway } from './format'

/** What the month needs of a ride: when it started, how long it ran and, if known, its load and main zone. */
export interface MonthRide {
  readonly startedAt: Date
  readonly durationSeconds: number
  /** The ride's TSS, or null when it cannot be calculated. */
  readonly trainingStress: number | null
  /** The zone (1 to 7) the ride's workout spends most time in, or null when its zones are not known. */
  readonly zone: number | null
}

export interface RideMonthStats {
  readonly rides: number
  readonly seconds: number
  /** The summed TSS of the rides that have one, or null when none has (unknown, not 0). */
  readonly load: number | null
}

export interface RideMonthDay {
  readonly date: Date
  /** "2026-11-04": a stable key for the day. */
  readonly key: string
  readonly inMonth: boolean
  readonly isToday: boolean
  readonly rides: number
  /** The dot's zone: that of the day's longest ride; null for a day without rides and for one whose zones are not known. */
  readonly zone: number | null
}

export interface RideMonth {
  /** The month's first day at local midnight. */
  readonly start: Date
  /** "November". */
  readonly name: string
  /** "November 2026". */
  readonly title: string
  readonly stats: RideMonthStats
  /** Monday-first weeks covering the month, each seven days. */
  readonly weeks: readonly (readonly RideMonthDay[])[]
}

/** The first of the month holding `date`, at local midnight. */
export function monthFirst(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1)
}

/** The first of the month `count` months from `start` (negative goes back). */
export function addMonths(start: Date, count: number): Date {
  return new Date(start.getFullYear(), start.getMonth() + count, 1)
}

export function dayKey(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** The zone a workout spends most time in, from the seconds it plans in each zone (Z1 first); the higher zone on a tie. Null when the zones are not known or there is no time. */
export function dominantZone(zoneSeconds: readonly number[] | null): number | null {
  if (zoneSeconds === null) return null
  let best: number | null = null
  let most = 0
  zoneSeconds.forEach((seconds, index) => {
    if (seconds > 0 && seconds >= most) {
      most = seconds
      best = index + 1
    }
  })
  return best
}

/** "3:40" for a month's time on the bike; "45 min" under an hour. */
export function hoursAndMinutes(seconds: number): string {
  const minutes = Math.round(Math.max(0, seconds) / 60)
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
}

/** "4 rides", "1 ride". */
export function ridesCount(count: number): string {
  return count === 1 ? '1 ride' : `${count} rides`
}

/** The month's totals and its grid. `month` is any day of the month to show; `today` marks the current day. */
export function rideMonth(rides: readonly MonthRide[], month: Date, today: Date): RideMonth {
  const start = monthFirst(month)
  const next = addMonths(start, 1)
  const inMonth = rides.filter((ride) => ride.startedAt >= start && ride.startedAt < next)
  const loads = inMonth.flatMap((ride) => (ride.trainingStress === null ? [] : [ride.trainingStress]))
  const stats: RideMonthStats = {
    rides: inMonth.length,
    seconds: inMonth.reduce((sum, ride) => sum + ride.durationSeconds, 0),
    load: loads.length === 0 ? null : roundHalfAway(loads.reduce((sum, value) => sum + value, 0)),
  }

  const byDay = new Map<string, MonthRide[]>()
  for (const ride of inMonth) {
    const key = dayKey(ride.startedAt)
    byDay.set(key, [...(byDay.get(key) ?? []), ride])
  }
  const todayKey = dayKey(today)
  const lead = (start.getDay() + 6) % 7
  const last = new Date(next.getFullYear(), next.getMonth(), 0)
  const count = Math.ceil((lead + last.getDate()) / 7) * 7
  const days = Array.from({ length: count }, (_, index): RideMonthDay => {
    const date = new Date(start.getFullYear(), start.getMonth(), 1 - lead + index)
    const key = dayKey(date)
    const there = byDay.get(key) ?? []
    const longest = there.reduce<MonthRide | undefined>((top, ride) => (top === undefined || ride.durationSeconds > top.durationSeconds ? ride : top), undefined)
    return { date, key, inMonth: date.getMonth() === start.getMonth(), isToday: key === todayKey, rides: there.length, zone: longest?.zone ?? null }
  })
  const weeks = Array.from({ length: count / 7 }, (_, row) => days.slice(row * 7, row * 7 + 7))
  return { start, name: monthNames[start.getMonth()]!, title: `${monthNames[start.getMonth()]!} ${start.getFullYear()}`, stats, weeks }
}
