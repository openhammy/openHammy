// A calendar day as the rider sees it ("Tuesday 13 October"), with no time and no time zone: a port of
// `PlanDay` in `Plan.swift` and its additions in `PlanMonth.swift` and `PlanPresentation.swift`.
//
// Today is whatever day it is where the rider is now, so a plan made in Berlin still has Tuesday's
// workout on Tuesday after a flight to New York. A day is written "YYYY-MM-DD", the same text the
// plan's `day` column holds, so days compare and key a map as plain strings.

export type PlanDay = string

const dayPattern = /^(\d{4})-(\d{2})-(\d{2})$/u

/** Day arithmetic happens at midnight UTC, where every day has 24 hours. */
function utcMidnight(year: number, month: number, day: number): Date {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  date.setUTCHours(0, 0, 0, 0)
  return date
}

const pad = (value: number, length: number): string => String(value).padStart(length, '0')

/** Null for a day that doesn't exist (31 April) or a year that isn't four digits. */
export function makePlanDay(year: number, month: number, day: number): PlanDay | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null
  if (year < 1 || year > 9999) return null
  const date = utcMidnight(year, month, day)
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`
}

/** Reads "YYYY-MM-DD"; null for anything else. */
export function parsePlanDay(text: string): PlanDay | null {
  const match = dayPattern.exec(text)
  if (match === null) return null
  return makePlanDay(Number(match[1]), Number(match[2]), Number(match[3]))
}

export function planDayParts(day: PlanDay): { year: number; month: number; day: number } {
  const match = dayPattern.exec(day)
  if (match === null) throw new RangeError(`Not a day: ${day}`)
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) }
}

function midnight(day: PlanDay): Date {
  const { year, month, day: dayOfMonth } = planDayParts(day)
  return utcMidnight(year, month, dayOfMonth)
}

function fromUtc(date: Date): PlanDay {
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1, 2)}-${pad(date.getUTCDate(), 2)}`
}

/** The day `date` falls on in `timeZone` (an IANA name; the browser's own zone by default). */
export function planDayOf(date: Date, timeZone?: string): PlanDay {
  if (timeZone === undefined) return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', calendar: 'gregory', numberingSystem: 'latn' }).formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((item) => item.type === type)?.value)
  return `${pad(part('year'), 4)}-${pad(part('month'), 2)}-${pad(part('day'), 2)}`
}

export function addDays(day: PlanDay, days: number): PlanDay {
  const date = midnight(day)
  date.setUTCDate(date.getUTCDate() + days)
  return fromUtc(date)
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: PlanDay, to: PlanDay): number {
  return Math.round((midnight(to).getTime() - midnight(from).getTime()) / 86_400_000)
}

/** 1 for Monday through 7 for Sunday. */
export function weekdayOf(day: PlanDay): number {
  return ((midnight(day).getUTCDay() + 6) % 7) + 1
}

/** The Monday of this day's week. Plan weeks run Monday to Sunday. */
export function weekStartOf(day: PlanDay): PlanDay {
  return addDays(day, 1 - weekdayOf(day))
}

/** The first day of this day's month. */
export function monthStartOf(day: PlanDay): PlanDay {
  const { year, month } = planDayParts(day)
  return makePlanDay(year, month, 1) ?? day
}

/** The first day of the month `months` away from this day's month; this month's first day when that month doesn't exist. */
export function monthStartAdding(day: PlanDay, months: number): PlanDay {
  const { year, month } = planDayParts(day)
  const index = year * 12 + (month - 1) + months
  return makePlanDay(Math.floor(index / 12), (((index % 12) + 12) % 12) + 1, 1) ?? monthStartOf(day)
}

export function isInSameMonth(day: PlanDay, other: PlanDay): boolean {
  return day.slice(0, 7) === other.slice(0, 7)
}

/** The same day `weeks` weeks on (or back), moved to its Monday: where a chevron takes the week. */
export function movingWeeks(day: PlanDay, weeks: number): PlanDay {
  return addDays(weekStartOf(day), weeks * 7)
}

/** How many weeks this day's week is from `today`'s: 0 this week, -1 last week. */
export function weeksFrom(day: PlanDay, today: PlanDay): number {
  return Math.round(daysBetween(weekStartOf(today), weekStartOf(day)) / 7)
}

/** The day Add Workout starts on in the empty week starting on `monday`: today when the week holds it, otherwise the week's first day. */
export function firstAddDay(monday: PlanDay, today: PlanDay): PlanDay {
  return today >= monday && today < addDays(monday, 7) ? today : monday
}

/** The day's first moment in the browser's zone, for formatting its words. */
export function dayDate(day: PlanDay): Date {
  const { year, month, day: dayOfMonth } = planDayParts(day)
  const date = new Date(2000, 0, 1)
  date.setFullYear(year, month - 1, dayOfMonth)
  date.setHours(0, 0, 0, 0)
  return date
}
