// The rider's FTP history, ported from Sources/WorkoutDomain/FTPProfile.swift and the FTP lines of
// ProfilePresentation.swift. Entries are dated, explicit and never edited: the app only adds. They sync
// as `ftp_entries` rows (id, entry_date, watts).
import { type Timestamp, compareTimestamps, dateOf, timestampOf } from './timestamps'

/** The FTPs a rider can enter. It refuses placeholders and implausible typos without constraining ordinary or elite riders. */
export const MANUAL_WATTS = { min: 50, max: 2000 } as const

export interface FtpEntry {
  readonly id: string
  readonly date: Timestamp
  readonly watts: number
}

export function isValidWatts(watts: number): boolean {
  return Number.isInteger(watts) && watts >= MANUAL_WATTS.min && watts <= MANUAL_WATTS.max
}

/** Whether `text`, as typed into the FTP field, is a whole number of watts that can be saved. */
export function isSavableFtp(text: string): boolean {
  return /^\d{1,6}$/u.test(text) && isValidWatts(Number(text))
}

export const FTP_RANGE_MESSAGE = `An FTP has to be between ${MANUAL_WATTS.min} and ${MANUAL_WATTS.max} W.`

/** Newest first; entries on the same date keep the later-added one first. `entries` are in the order they were added. */
export function ftpHistory(entries: readonly FtpEntry[]): FtpEntry[] {
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((left, right) => compareTimestamps(right.entry.date, left.entry.date) || right.index - left.index)
    .map(({ entry }) => entry)
}

/** An entry dated after `asOf` cannot become the current FTP early. */
export function currentFtp(entries: readonly FtpEntry[], asOf: Date = new Date()): FtpEntry | null {
  return ftpHistory(entries).find((entry) => dateOf(entry.date).getTime() <= asOf.getTime()) ?? null
}

/** The FTP history to chart: oldest first, and only entries already in effect. */
export function ftpChartEntries(entries: readonly FtpEntry[], now: Date = new Date()): FtpEntry[] {
  return ftpHistory(entries)
    .reverse()
    .filter((entry) => dateOf(entry.date).getTime() <= now.getTime())
}

/** "+24 W since June": how far FTP has moved since the first entry; null with one entry or no change. `oldestFirst` is `ftpChartEntries`. */
export function ftpChange(oldestFirst: readonly FtpEntry[], locale?: string): string | null {
  const first = oldestFirst[0]
  const last = oldestFirst[oldestFirst.length - 1]
  if (first === undefined || last === undefined || oldestFirst.length < 2) return null
  const difference = last.watts - first.watts
  if (difference === 0) return null
  const month = new Intl.DateTimeFormat(locale, { month: 'long' }).format(dateOf(first.date))
  return `${difference > 0 ? '+' : '−'}${Math.abs(difference)} W since ${month}`
}

// MARK: The profile a ride starts from

export type FtpProfileErrorKind = 'invalidDate' | 'invalidWatts' | 'invalidHistory' | 'noExplicitFtp'

/** Why an FTP can't be added or a ride can't start from the profile (`FTPProfileError`). */
export class FtpProfileError extends Error {
  readonly kind: FtpProfileErrorKind

  constructor(kind: FtpProfileErrorKind) {
    super(kind)
    this.name = 'FtpProfileError'
    this.kind = kind
  }
}

/** The FTP a ride starts with, captured on the ride: it never follows later edits of the profile (`RideFTP`). */
export interface RideFtp {
  readonly watts: number
  readonly entryId: string
  readonly entryDate: Timestamp
}

/**
 * The rider's FTP history as a value to ride from (`FTPProfile`): entries are dated, explicit and only
 * ever added. Callers capture `RideFtp.watts` on each new ride and never recalculate a past ride from
 * this mutable history. Where the history is kept (the server's `ftp_entries`) is the caller's port.
 */
export class FtpProfile {
  private entries: FtpEntry[]

  /** Throws `invalidHistory` for two entries with one id. */
  constructor(entries: readonly FtpEntry[] = []) {
    if (new Set(entries.map((entry) => entry.id)).size !== entries.length) throw new FtpProfileError('invalidHistory')
    this.entries = [...entries]
  }

  /** Newest first (`ftpHistory`). */
  history(): FtpEntry[] {
    return ftpHistory(this.entries)
  }

  /** An entry dated after `asOf` cannot become the current FTP early. */
  currentFtp(asOf: Date = new Date()): FtpEntry | null {
    return currentFtp(this.entries, asOf)
  }

  /** A blocking preflight for both relative and absolute workouts: the FTP in effect at `at`, or `noExplicitFtp`. */
  readyForRide(at: Date = new Date()): RideFtp {
    if (!Number.isFinite(at.getTime())) throw new FtpProfileError('invalidDate')
    const entry = this.currentFtp(at)
    if (entry === null) throw new FtpProfileError('noExplicitFtp')
    return { watts: entry.watts, entryId: entry.id, entryDate: entry.date }
  }

  /** Adds an entry the rider typed or accepted. Throws `invalidDate`, `invalidWatts` or, for an id already there, `invalidHistory`. */
  addManual(watts: number, date: Date = new Date(), id: string = crypto.randomUUID()): FtpEntry {
    if (!Number.isFinite(date.getTime())) throw new FtpProfileError('invalidDate')
    if (!isValidWatts(watts)) throw new FtpProfileError('invalidWatts')
    if (this.entries.some((entry) => entry.id === id)) throw new FtpProfileError('invalidHistory')
    const entry: FtpEntry = { id, date: timestampOf(date), watts }
    this.entries.push(entry)
    return entry
  }

  /**
   * Adds entries another device recorded, keeping their ids and dates. Entries already present are
   * left alone, so this is safe to repeat; nothing is ever removed or changed. Returns how many were new.
   */
  adopt(incoming: readonly FtpEntry[]): number {
    const known = new Set(this.entries.map((entry) => entry.id))
    const fresh: FtpEntry[] = []
    for (const entry of incoming) {
      if (known.has(entry.id) || fresh.some((added) => added.id === entry.id)) continue
      fresh.push(entry)
    }
    this.entries.push(...fresh)
    return fresh.length
  }
}
