import { MAXIMUM_RIDERS, RiderError, SLOTS, isSlot, nameKey, normalizeTimestamp, validatedName } from '@openhammy/domain'
import { type Db, nextSeq } from '../db'
import { badRequest, conflict, notFound } from '../errors'
import { timestamp } from '../time'
import { type Json, ID_PATTERN } from '../validate'
import { type ProfileDb, wireProfile } from './rows'

export function listProfiles(db: Db): ProfileDb[] {
  return db.prepare('SELECT * FROM profiles ORDER BY slot').all() as ProfileDb[]
}

/** The profile a request names, or a 404: this household has no such rider. */
export function requireProfile(db: Db, id: string | undefined): string {
  if (id === undefined || !ID_PATTERN.test(id) || db.prepare('SELECT 1 FROM profiles WHERE id = ?').get(id) === undefined) throw notFound('not_your_profile')
  return id
}

function checkedName(value: unknown): { name: string; key: string } {
  if (typeof value !== 'string') throw badRequest('invalid_name')
  try {
    const name = validatedName(value)
    return { name, key: nameKey(name) }
  } catch (error) {
    if (error instanceof RiderError) throw badRequest('invalid_name')
    throw error
  }
}

export interface Created {
  readonly profile: ReturnType<typeof wireProfile>
  readonly created: boolean
}

/**
 * Adds a rider. The same id again is the same rider: a retry after a lost answer finds it, may
 * rename it, and never moves or re-dates it. The household has room for `MAXIMUM_RIDERS`.
 */
export function addProfile(db: Db, now: Date, newId: () => string, body: Json): Created {
  const id = body['id'] === undefined ? newId() : body['id']
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw badRequest('invalid_id')
  const { name, key } = checkedName(body['name'])
  const slot = body['slot']
  if (slot !== undefined && !isSlot(slot)) throw badRequest('invalid_slot')
  const createdAtValue = body['created_at']
  const createdAt = createdAtValue === undefined ? undefined : typeof createdAtValue === 'string' ? normalizeTimestamp(createdAtValue) : null
  if (createdAt === null) throw badRequest('invalid_created_at')

  return db
    .transaction((): Created => {
      const existing = db.prepare('SELECT * FROM profiles WHERE id = ?').get(id) as ProfileDb | undefined
      if (existing !== undefined) {
        if ((slot !== undefined && slot !== existing.slot) || (createdAt !== undefined && createdAt !== existing.created_at)) throw conflict('profile_changed')
        return { profile: wireProfile(renameProfile(db, existing, name, key)), created: false }
      }
      const taken = new Set((db.prepare('SELECT slot FROM profiles').all() as { slot: number }[]).map((row) => row.slot))
      if (taken.size >= MAXIMUM_RIDERS) throw conflict('profiles_full')
      const chosen = slot ?? SLOTS.find((candidate) => !taken.has(candidate))
      if (chosen === undefined || taken.has(chosen)) throw conflict('slot_taken')
      if (db.prepare('SELECT 1 FROM profiles WHERE name_key = ?').get(key) !== undefined) throw conflict('name_taken')
      const row: ProfileDb = { id, slot: chosen, name, name_key: key, created_at: createdAt ?? timestamp(now), seq: nextSeq(db) }
      db.prepare('INSERT INTO profiles (id, slot, name, name_key, created_at, seq) VALUES (@id, @slot, @name, @name_key, @created_at, @seq)').run(row)
      return { profile: wireProfile(row), created: true }
    })
    .immediate()
}

function renameProfile(db: Db, existing: ProfileDb, name: string, key: string): ProfileDb {
  if (existing.name === name) return existing
  if (db.prepare('SELECT 1 FROM profiles WHERE name_key = ? AND id <> ?').get(key, existing.id) !== undefined) throw conflict('name_taken')
  const renamed: ProfileDb = { ...existing, name, name_key: key, seq: nextSeq(db) }
  db.prepare('UPDATE profiles SET name = @name, name_key = @name_key, seq = @seq WHERE id = @id').run(renamed)
  return renamed
}

export function renameProfileById(db: Db, id: string, body: Json): ReturnType<typeof wireProfile> {
  const { name, key } = checkedName(body['name'])
  return db
    .transaction(() => {
      const existing = db.prepare('SELECT * FROM profiles WHERE id = ?').get(id) as ProfileDb | undefined
      if (existing === undefined) throw notFound('not_your_profile')
      return wireProfile(renameProfile(db, existing, name, key))
    })
    .immediate()
}
