// Timestamps as the sync wire carries them (Sources/WorkoutDomain/RideSyncCodec.swift, `SyncDate`):
// ISO 8601 in UTC with microseconds, such as "2026-10-08T12:00:00.123456Z". A JavaScript Date only
// has milliseconds, so rider details keep timestamps as these strings. That way a value read from the
// server is written back exactly as it was, and two of them compare as text.

export type Timestamp = string

const SHAPE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}(?::?\d{2})?)$/u

/** `text` as a normalized timestamp, or null when it is not a date and time with a zone. Accepts what Postgres prints ("…+00:00") and plain "Z". */
export function normalizeTimestamp(text: string): Timestamp | null {
  const match = SHAPE.exec(text.trim())
  if (match === null) return null
  const [, day, time, fraction = '', zone = 'Z'] = match
  const offset = zone === 'Z' ? 'Z' : `${zone.slice(0, 3)}:${zone.length > 3 ? zone.slice(-2) : '00'}`
  const whole = new Date(`${day}T${time}${offset}`)
  if (Number.isNaN(whole.getTime())) return null
  return `${whole.toISOString().slice(0, 19)}.${fraction.padEnd(6, '0').slice(0, 6)}Z`
}

/** A moment as a normalized timestamp (to the millisecond, the precision a Date has). */
export function timestampOf(date: Date): Timestamp {
  const iso = date.toISOString()
  return `${iso.slice(0, 19)}.${iso.slice(20, 23)}000Z`
}

export function dateOf(timestamp: Timestamp): Date {
  return new Date(`${timestamp.slice(0, 23)}Z`)
}

/** Negative, zero or positive, like a sort comparator. Both must be normalized. */
export function compareTimestamps(left: Timestamp, right: Timestamp): number {
  return left < right ? -1 : left > right ? 1 : 0
}

export function laterOf(left: Timestamp, right: Timestamp): Timestamp {
  return compareTimestamps(left, right) >= 0 ? left : right
}
