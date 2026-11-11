import { randomUUID } from 'node:crypto'
import { type Db, nextSeq } from '../db'
import { timestamp } from '../time'

// The FTPs an AI app suggests. A suggestion is a row the app shows on Profile with Accept and Dismiss, like the
// one an FTP test ride gives; the rider's answer is a row in `ftp_test_decisions` whose `ride_id` is the
// suggestion's id, so one answer wins, a second device sees it, and accepting is the only way it reaches the FTP
// (the app adds the FTP entry itself). Nothing in this file writes an FTP.

export interface AiFtpSuggestionDb {
  profile_id: string
  id: string
  watts: number
  reason: string
  created_at: string
  seq: number
}

export const wireAiFtpSuggestion = (row: AiFtpSuggestionDb) => ({ id: row.id, watts: row.watts, reason: row.reason, created_at: row.created_at })

/** The suggestions for a rider that nobody has answered yet, oldest first. */
export function pendingSuggestions(db: Db, profileId: string): AiFtpSuggestionDb[] {
  return db
    .prepare(
      `SELECT s.* FROM ai_ftp_suggestions s
       WHERE s.profile_id = ? AND NOT EXISTS (SELECT 1 FROM ftp_test_decisions d WHERE d.profile_id = s.profile_id AND d.ride_id = s.id)
       ORDER BY s.created_at, s.id`,
    )
    .all(profileId) as AiFtpSuggestionDb[]
}

/** How many suggestions were made for a rider since `since`, answered or not. */
export function suggestionsSince(db: Db, profileId: string, since: Date): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM ai_ftp_suggestions WHERE profile_id = ? AND created_at > ?').get(profileId, timestamp(since)) as { n: number }).n
}

export function addSuggestion(db: Db, now: Date, profileId: string, watts: number, reason: string): AiFtpSuggestionDb {
  return db
    .transaction((): AiFtpSuggestionDb => {
      const row: AiFtpSuggestionDb = { profile_id: profileId, id: `ai-${randomUUID()}`, watts, reason, created_at: timestamp(now), seq: nextSeq(db) }
      db.prepare('INSERT INTO ai_ftp_suggestions (profile_id, id, watts, reason, created_at, seq) VALUES (@profile_id, @id, @watts, @reason, @created_at, @seq)').run(row)
      return row
    })
    .immediate()
}
