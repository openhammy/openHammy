// The rider's FTP history, ported from Sources/WorkoutDomain/FTPProfile.swift and the FTP lines of
// ProfilePresentation.swift. Entries are dated, explicit and never edited: the app only adds. They sync
// as `ftp_entries` rows (id, entry_date, watts).
import { type Timestamp, compareTimestamps, dateOf } from './timestamps'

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
