import { createHash, randomBytes } from 'node:crypto'
import type { Db } from '../db'
import { timestamp } from '../time'

/** The name of the sign-in cookie. The __Host- prefix makes browsers refuse it unless it is Secure, set for the whole site and not shared with a parent domain. */
export const SESSION_COOKIE = '__Host-openhammy-session'
export const SESSION_SECONDS = 365 * 24 * 60 * 60
/** A session in use is renewed (a year from now, in the database and in the cookie) when it was last renewed longer ago than this. */
export const RENEW_AFTER_MS = 6 * 60 * 60 * 1000

/** "Last seen" is only worth a write now and then, so reading is not a write on every request. */
export const SEEN_EVERY_MS = 5 * 60 * 1000

export interface Session {
  readonly id: string
  readonly renewedAt: string
  readonly lastSeenAt: string
}

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex')

/** Signs a browser in. The token goes into the cookie; only its hash is stored. */
export function createSession(db: Db, now: Date, userAgent: string | null): string {
  const token = randomBytes(32).toString('base64url')
  const at = timestamp(now)
  db.prepare('INSERT INTO sessions (id, created_at, last_seen_at, renewed_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?, ?)').run(
    hashOf(token),
    at,
    at,
    at,
    timestamp(new Date(now.getTime() + SESSION_SECONDS * 1000)),
    userAgent === null ? null : userAgent.slice(0, 300),
  )
  return token
}

/** The live session behind a cookie's token, or null. */
export function findSession(db: Db, token: string, now: Date): Session | null {
  const row = db.prepare('SELECT id, renewed_at, last_seen_at FROM sessions WHERE id = ? AND expires_at > ?').get(hashOf(token), timestamp(now)) as
    | { id: string; renewed_at: string; last_seen_at: string }
    | undefined
  return row === undefined ? null : { id: row.id, renewedAt: row.renewed_at, lastSeenAt: row.last_seen_at }
}

export function shouldRenew(session: Session, now: Date): boolean {
  return now.getTime() - new Date(session.renewedAt).getTime() > RENEW_AFTER_MS
}

export const shouldMarkSeen = (session: Session, now: Date): boolean => now.getTime() - new Date(session.lastSeenAt).getTime() > SEEN_EVERY_MS

/** Marks the session as used now and, when `renew`, extends it to a year from now. */
export function touchSession(db: Db, id: string, now: Date, renew: boolean): void {
  const at = timestamp(now)
  if (renew) {
    db.prepare('UPDATE sessions SET last_seen_at = ?, renewed_at = ?, expires_at = ? WHERE id = ?').run(at, at, timestamp(new Date(now.getTime() + SESSION_SECONDS * 1000)), id)
  } else {
    db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(at, id)
  }
}

export function endSession(db: Db, id: string): void {
  db.prepare('DELETE FROM sessions WHERE id = ?').run(id)
}

/** "Sign out everywhere", or after the password changed: ends every session except `keep`. */
export function endSessions(db: Db, keep: string | null = null): number {
  return db.prepare('DELETE FROM sessions WHERE id IS NOT ?').run(keep).changes
}

export function pruneExpired(db: Db, now: Date): void {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(timestamp(now))
}
