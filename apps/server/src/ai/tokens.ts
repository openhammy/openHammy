import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { Db } from '../db'
import { ApiError, badRequest, notFound } from '../errors'
import { timestamp } from '../time'
import type { Json } from '../validate'

/** What a token starts with, so a secret scanner (and the household) can tell what it is. */
export const TOKEN_PREFIX = 'ohm_'
/** The tokens a household can hold at once. */
export const MAXIMUM_TOKENS = 20
export const MAXIMUM_NAME_LENGTH = 60
/** "Last used" is only worth a write now and then, so a busy AI app does not write on every call. */
export const USED_EVERY_MS = 60_000
/** How long the log of tool calls is kept. */
export const AUDIT_DAYS = 180
/** The calls shown for one token. */
export const AUDIT_SHOWN = 50

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex')

export interface AccessToken {
  readonly id: string
  readonly name: string
  readonly createdAt: string
  readonly lastUsedAt: string | null
}

interface TokenRow {
  id: string
  name: string
  created_at: string
  last_used_at: string | null
}

const tokenOf = (row: TokenRow): AccessToken => ({
  id: row.id,
  name: row.name,
  createdAt: row.created_at,
  lastUsedAt: row.last_used_at,
})

export const wireToken = (token: AccessToken) => ({ id: token.id, name: token.name, created_at: token.createdAt, last_used_at: token.lastUsedAt })

export function listTokens(db: Db): AccessToken[] {
  return (db.prepare('SELECT id, name, created_at, last_used_at FROM access_tokens ORDER BY created_at, id').all() as TokenRow[]).map(tokenOf)
}

/** A name for the token as the household typed it: 1 to 60 characters once trimmed. */
function checkedName(value: unknown): string {
  if (typeof value !== 'string') throw badRequest('invalid_name')
  const name = value.trim()
  if (name === '' || Array.from(name).length > MAXIMUM_NAME_LENGTH) throw badRequest('invalid_name')
  return name
}

/** Makes a token. The secret is returned here and nowhere else: only its hash is kept. */
export function createToken(db: Db, now: Date, body: Json): { token: AccessToken; secret: string } {
  const name = checkedName(body['name'])
  const count = (db.prepare('SELECT COUNT(*) AS n FROM access_tokens').get() as { n: number }).n
  if (count >= MAXIMUM_TOKENS) throw new ApiError(409, 'too_many_tokens')
  const secret = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
  const row: TokenRow = { id: randomUUID(), name, created_at: timestamp(now), last_used_at: null }
  db.prepare('INSERT INTO access_tokens (id, token_hash, name, created_at) VALUES (?, ?, ?, ?)').run(row.id, hashOf(secret), row.name, row.created_at)
  return { token: tokenOf(row), secret }
}

/** Takes a token away, with the log of what it did. */
export function revokeToken(db: Db, id: string): void {
  if (db.prepare('DELETE FROM access_tokens WHERE id = ?').run(id).changes === 0) throw notFound('unknown_token')
}

/** Every token at once: after the household password changed, nothing made with the old one stays. Returns how many there were. */
export function revokeAllTokens(db: Db): number {
  return db.prepare('DELETE FROM access_tokens').run().changes
}

/** The token behind a secret an AI app presented, or null. Marks it as used. */
export function findToken(db: Db, secret: string, now: Date): AccessToken | null {
  if (!secret.startsWith(TOKEN_PREFIX) || secret.length > 200) return null
  const row = db.prepare('SELECT id, name, created_at, last_used_at FROM access_tokens WHERE token_hash = ?').get(hashOf(secret)) as TokenRow | undefined
  if (row === undefined) return null
  if (row.last_used_at === null || now.getTime() - new Date(row.last_used_at).getTime() > USED_EVERY_MS) {
    row.last_used_at = timestamp(now)
    db.prepare('UPDATE access_tokens SET last_used_at = ? WHERE id = ?').run(row.last_used_at, row.id)
  }
  return tokenOf(row)
}

export interface AuditEntry {
  readonly at: string
  readonly tool: string
  readonly riderId: string | null
  readonly outcome: 'ok' | 'error'
  /** What a call that created something made, in a few words; null for a call that only read. */
  readonly detail: string | null
}

/** The longest "what was created" the log keeps. */
export const MAXIMUM_DETAIL = 300

/** Logs one tool call (with what it created, if it created anything), and forgets calls older than the log is kept. */
export function recordCall(db: Db, now: Date, tokenId: string, tool: string, riderId: string | null, outcome: 'ok' | 'error', detail: string | null = null): void {
  pruneAudit(db, now)
  db.prepare('INSERT INTO ai_audit (token_id, at, tool, rider_id, outcome, detail) VALUES (?, ?, ?, ?, ?, ?)').run(
    tokenId,
    timestamp(now),
    tool.slice(0, 64),
    riderId,
    outcome,
    detail === null ? null : Array.from(detail).slice(0, MAXIMUM_DETAIL).join(''),
  )
}

/** The newest calls a token made, newest first. */
export function recentCalls(db: Db, tokenId: string): AuditEntry[] {
  const rows = db.prepare('SELECT at, tool, rider_id, outcome, detail FROM ai_audit WHERE token_id = ? ORDER BY id DESC LIMIT ?').all(tokenId, AUDIT_SHOWN) as {
    at: string
    tool: string
    rider_id: string | null
    outcome: 'ok' | 'error'
    detail: string | null
  }[]
  return rows.map((row) => ({ at: row.at, tool: row.tool, riderId: row.rider_id, outcome: row.outcome, detail: row.detail }))
}

export function tokenExists(db: Db, id: string): boolean {
  return db.prepare('SELECT 1 FROM access_tokens WHERE id = ?').get(id) !== undefined
}

/** Forgets calls, and the changes kept for undo, older than the log is kept. */
export function pruneAudit(db: Db, now: Date): void {
  const before = timestamp(new Date(now.getTime() - AUDIT_DAYS * 24 * 60 * 60 * 1000))
  db.prepare('DELETE FROM ai_audit WHERE at < ?').run(before)
  db.prepare('DELETE FROM ai_changes WHERE at < ?').run(before)
}
