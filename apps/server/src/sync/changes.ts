import { type AiFtpSuggestionDb, wireAiFtpSuggestion } from '../ai/suggestions'
import { type Db, headSeq } from '../db'
import { badRequest } from '../errors'
import {
  type CollectionDb,
  type DecisionDb,
  type DetailsDb,
  type FtpEntryDb,
  type PlanEntryDb,
  type RideDb,
  type WorkoutDb,
  wireCollection,
  wireDecision,
  wireDetails,
  wireFtpEntry,
  wirePlanEntry,
  wireRide,
  wireWorkout,
} from './rows'

export const DEFAULT_LIMIT = 100
export const MAXIMUM_LIMIT = 500

/** The kinds of change a profile's feed carries. A client skips a kind it doesn't know. */
export type ChangeKind = 'profile_details' | 'ftp_entry' | 'ftp_test_decision' | 'ftp_suggestion' | 'workout' | 'plan_entry' | 'collection' | 'ride'

export type Change = { readonly seq: number; readonly kind: ChangeKind } & Record<string, unknown>

export interface ChangesPage {
  readonly changes: Change[]
  /** The seq to ask `after` next time: the last change returned, or `after` itself when there were none. */
  readonly cursor: number
  readonly has_more: boolean
  /** The seq of the latest write in the whole house. A cursor beyond it means the server was restored from an older backup. */
  readonly head: number
}

export function readCursor(value: string | undefined): number {
  if (value === undefined || value === '') return 0
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < 0) throw badRequest('invalid_after')
  return number
}

export function readLimit(value: string | undefined): number {
  if (value === undefined || value === '') return DEFAULT_LIMIT
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < 1) throw badRequest('invalid_limit')
  return Math.min(number, MAXIMUM_LIMIT)
}

/**
 * `sync_pull`: one profile's changes after a cursor, oldest first. Every write takes the next number
 * of one counter, and SQLite runs one write at a time, so a change with a lower seq is never
 * committed after one with a higher seq: a pull can't skip a row that lands late. A document
 * changed twice shows once, at its latest seq; a tombstone is a change like any other.
 */
export function pullChanges(db: Db, profileId: string, after: number, limit: number): ChangesPage {
  const take = limit + 1
  const rows = <Row>(table: string): Row[] =>
    db.prepare(`SELECT * FROM ${table} WHERE profile_id = ? AND seq > ? ORDER BY seq LIMIT ?`).all(profileId, after, take) as Row[]
  const found: Change[] = [
    ...rows<DetailsDb>('profile_details').map((row) => ({ seq: row.seq, kind: 'profile_details' as const, ...wireDetails(row) })),
    ...rows<FtpEntryDb>('ftp_entries').map((row) => ({ seq: row.seq, kind: 'ftp_entry' as const, ...wireFtpEntry(row) })),
    ...rows<DecisionDb>('ftp_test_decisions').map((row) => ({ seq: row.seq, kind: 'ftp_test_decision' as const, ...wireDecision(row) })),
    ...rows<AiFtpSuggestionDb>('ai_ftp_suggestions').map((row) => ({ seq: row.seq, kind: 'ftp_suggestion' as const, ...wireAiFtpSuggestion(row) })),
    ...rows<WorkoutDb>('workouts').map((row) => ({ seq: row.seq, kind: 'workout' as const, ...wireWorkout(row) })),
    ...rows<PlanEntryDb>('plan_entries').map((row) => ({ seq: row.seq, kind: 'plan_entry' as const, ...wirePlanEntry(row) })),
    ...rows<CollectionDb>('collections').map((row) => ({ seq: row.seq, kind: 'collection' as const, ...wireCollection(row) })),
    ...rows<RideDb>('rides').map((row) => ({ seq: row.seq, kind: 'ride' as const, ...wireRide(row) })),
  ].sort((a, b) => a.seq - b.seq)
  const changes = found.slice(0, limit)
  return { changes, cursor: changes.at(-1)?.seq ?? after, has_more: found.length > limit, head: headSeq(db) }
}
