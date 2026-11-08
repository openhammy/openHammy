import { type FtpEntry, currentFtp } from '@openhammy/domain'
import type { Snapshot } from './changes'

/** The profile's FTP entries as the app reads them. */
export function ftpEntriesOf(snapshot: Snapshot): FtpEntry[] {
  return [...snapshot.ftpEntries.values()].map((row) => ({ id: row.id, date: row.entry_date, watts: row.watts }))
}

/** The FTP in effect now, in watts; null when the rider entered none. */
export function currentWatts(snapshot: Snapshot): number | null {
  return currentFtp(ftpEntriesOf(snapshot))?.watts ?? null
}

/** Oldest first, the order the app keeps documents in. */
export function oldestFirst<Row extends { created_at: string; id: string }>(rows: Iterable<Row>): Row[] {
  return [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
}
