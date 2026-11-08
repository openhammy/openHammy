import { randomUUID } from 'node:crypto'
import { CredentialError, validateNewPassword } from '@openhammy/domain'
import type { Db } from '../db'
import { badRequest, conflict } from '../errors'
import { timestamp } from '../time'
import { hashPassword } from './password'

export interface Household {
  readonly id: string
  readonly passwordHash: string
}

export function readHousehold(db: Db): Household | null {
  const row = db.prepare('SELECT household_id, password_hash FROM household WHERE id = 1').get() as { household_id: string; password_hash: string } | undefined
  return row === undefined ? null : { id: row.household_id, passwordHash: row.password_hash }
}

/** Checks a new password with the rules the client shows (the same code), and turns a refusal into an API error. */
export function checkNewPassword(password: unknown): string {
  if (typeof password !== 'string') throw badRequest('invalid_password')
  try {
    validateNewPassword(password)
  } catch (error) {
    if (error instanceof CredentialError) {
      throw badRequest(error.kind === 'passwordTooLong' ? 'password_too_long' : error.kind === 'emptyPassword' ? 'password_empty' : 'password_too_short')
    }
    throw error
  }
  return password
}

/** Sets the household's password for the first time. Refused once one exists, however many callers race. */
export async function createHousehold(db: Db, password: string, cost: number, now: Date): Promise<Household> {
  if (readHousehold(db) !== null) throw conflict('household_exists')
  const passwordHash = await hashPassword(password, cost)
  const id = randomUUID()
  const at = timestamp(now)
  try {
    db.prepare('INSERT INTO household (id, household_id, password_hash, created_at, updated_at) VALUES (1, ?, ?, ?, ?)').run(id, passwordHash, at, at)
  } catch {
    throw conflict('household_exists')
  }
  return { id, passwordHash }
}

/** Replaces the password of the existing household. */
export async function replacePassword(db: Db, password: string, cost: number, now: Date): Promise<void> {
  const passwordHash = await hashPassword(password, cost)
  db.prepare('UPDATE household SET password_hash = ?, updated_at = ? WHERE id = 1').run(passwordHash, timestamp(now))
}
