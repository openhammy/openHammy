import { MANUAL_WATTS } from '@openhammy/domain'
import { type Db, nextSeq } from '../db'
import { badRequest } from '../errors'
import { timestamp } from '../time'
import { type Json, ID_PATTERN, integer, moment, optionalText } from '../validate'
import { type DecisionDb, type FtpEntryDb, wireDecision, wireFtpEntry } from './rows'

/** Adds an FTP entry. Entries are never edited, and the same id again is the same entry, not a second one. */
export function addFtpEntry(db: Db, now: Date, profileId: string, body: Json): ReturnType<typeof wireFtpEntry> {
  const id = body['id']
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw badRequest('invalid_id')
  const entryDate = moment(body, 'entry_date')
  const watts = integer(body, 'watts', MANUAL_WATTS)
  return db
    .transaction(() => {
      const existing = db.prepare('SELECT * FROM ftp_entries WHERE profile_id = ? AND id = ?').get(profileId, id) as FtpEntryDb | undefined
      if (existing !== undefined) return wireFtpEntry(existing)
      const row: FtpEntryDb = { profile_id: profileId, id, entry_date: entryDate, watts, created_at: timestamp(now), seq: nextSeq(db) }
      db.prepare('INSERT INTO ftp_entries (profile_id, id, entry_date, watts, created_at, seq) VALUES (@profile_id, @id, @entry_date, @watts, @created_at, @seq)').run(row)
      return wireFtpEntry(row)
    })
    .immediate()
}

/**
 * `push_ftp_decision`: the first answer to a test ride wins, so a second device can't change what
 * the rider already accepted or dismissed. Only a missing `entry_id` is filled in later.
 */
export function recordDecision(db: Db, profileId: string, rideId: string, body: Json): ReturnType<typeof wireDecision> {
  if (!ID_PATTERN.test(rideId)) throw badRequest('invalid_ride_id')
  const choice = body['choice']
  if (choice !== 'accepted' && choice !== 'dismissed') throw badRequest('invalid_choice')
  const watts = integer(body, 'watts', MANUAL_WATTS)
  const decidedAt = moment(body, 'decided_at')
  const entryId = optionalText(body, 'entry_id', { max: 64, pattern: ID_PATTERN })
  return db
    .transaction(() => {
      const existing = db.prepare('SELECT * FROM ftp_test_decisions WHERE profile_id = ? AND ride_id = ?').get(profileId, rideId) as DecisionDb | undefined
      if (existing === undefined) {
        const row: DecisionDb = { profile_id: profileId, ride_id: rideId, choice, watts, decided_at: decidedAt, entry_id: entryId, seq: nextSeq(db) }
        db.prepare(
          'INSERT INTO ftp_test_decisions (profile_id, ride_id, choice, watts, decided_at, entry_id, seq) VALUES (@profile_id, @ride_id, @choice, @watts, @decided_at, @entry_id, @seq)',
        ).run(row)
        return wireDecision(row)
      }
      if (existing.entry_id === null && entryId !== null) {
        const filled: DecisionDb = { ...existing, entry_id: entryId, seq: nextSeq(db) }
        db.prepare('UPDATE ftp_test_decisions SET entry_id = @entry_id, seq = @seq WHERE profile_id = @profile_id AND ride_id = @ride_id').run(filled)
        return wireDecision(filled)
      }
      return wireDecision(existing)
    })
    .immediate()
}
