import { normalizeTimestamp } from '@openhammy/domain'
import type { Context } from 'hono'
import { badRequest } from './errors'

export type Json = Record<string, unknown>

export const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The request's JSON body, which has to be an object. */
export async function readObject(c: Context): Promise<Json> {
  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    throw badRequest('invalid_json')
  }
  if (!isRecord(body)) throw badRequest('invalid_body')
  return body
}

/** An id the client makes up: letters, digits, "-" and "_", up to 64 characters (a UUID fits). */
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/u
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/u

export function idParam(value: string | undefined, code = 'invalid_id'): string {
  if (value === undefined || !ID_PATTERN.test(value)) throw badRequest(code)
  return value
}

export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID_PATTERN.test(value)

/** Length in Unicode code points, the way the client counts. */
const length = (text: string): number => Array.from(text).length

export function text(body: Json, key: string, options: { min?: number; max: number; trim?: boolean }): string {
  const value = body[key]
  if (typeof value !== 'string') throw badRequest(`invalid_${key}`)
  const result = options.trim === false ? value : value.trim()
  // Kept as typed, but a name of nothing but spaces is still nothing.
  const count = length(options.trim === false && (options.min ?? 0) > 0 ? value.trim() : result)
  if (count < (options.min ?? 0) || length(result) > options.max) throw badRequest(`invalid_${key}`)
  return result
}

/** A string, or null/absent for none. */
export function optionalText(body: Json, key: string, options: { max: number; pattern?: RegExp }): string | null {
  const value = body[key]
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || length(value) > options.max || (options.pattern !== undefined && !options.pattern.test(value))) throw badRequest(`invalid_${key}`)
  return value
}

export function integer(body: Json, key: string, options: { min: number; max: number }): number {
  const value = body[key]
  if (typeof value !== 'number' || !Number.isInteger(value) || value < options.min || value > options.max) throw badRequest(`invalid_${key}`)
  return value
}

/** A finite number, whole or not. */
export function finite(body: Json, key: string, options: { min: number; max: number }): number {
  const value = body[key]
  if (typeof value !== 'number' || !Number.isFinite(value) || value < options.min || value > options.max) throw badRequest(`invalid_${key}`)
  return value
}

export function boolean(body: Json, key: string, fallback: boolean): boolean {
  const value = body[key]
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') throw badRequest(`invalid_${key}`)
  return value
}

/** A timestamp in any form the client sends, normalized to the wire form. */
export function moment(body: Json, key: string): string {
  const value = body[key]
  const normalized = typeof value === 'string' ? normalizeTimestamp(value) : null
  if (normalized === null) throw badRequest(`invalid_${key}`)
  return normalized
}

export function optionalMoment(body: Json, key: string): string | null {
  return body[key] === undefined || body[key] === null ? null : moment(body, key)
}

/** A calendar day, "YYYY-MM-DD", that exists. */
export function day(body: Json, key: string): string {
  const value = body[key]
  if (typeof value !== 'string' || !DAY_PATTERN.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    throw badRequest(`invalid_${key}`)
  }
  return value
}

export function baseRevision(body: Json): number {
  return integer(body, 'base_revision', { min: 0, max: Number.MAX_SAFE_INTEGER })
}

/** The size of a stored document, in bytes. */
export const MAXIMUM_DOCUMENT_BYTES = 1_000_000

export function documentText(value: unknown): string {
  const encoded = JSON.stringify(value)
  if (encoded === undefined || Buffer.byteLength(encoded) > MAXIMUM_DOCUMENT_BYTES) throw badRequest('invalid_document')
  return encoded
}
