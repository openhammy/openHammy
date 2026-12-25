import { MANUAL_WATTS } from '@openhammy/domain'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { type Db, nextSeq } from '../db'
import { ApiError, badRequest, conflict, notFound } from '../errors'
import { timestamp } from '../time'
import { type Json, ID_PATTERN, documentText, finite, integer, isRecord, moment, optionalText } from '../validate'
import { linkRideToEntry } from './documents'
import type { RideDb } from './rows'

/** The most new rides the house takes in 24 hours, and the most new samples objects. */
export const MAXIMUM_NEW_RIDES_PER_DAY = 50
export const MAXIMUM_NEW_SAMPLES_PER_DAY = 50
/** A samples object is gzip of a few KB an hour; this is far beyond a day on the bike. */
export const MAXIMUM_SAMPLES_BYTES = 10 * 1024 * 1024
/** What a samples object may unpack to, so a small file can't fill the memory. */
const MAXIMUM_UNPACKED_BYTES = 64 * 1024 * 1024

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000
const HASH_PATTERN = /^[0-9a-f]{64}$/u
/** The newest ride row format the web app reads (`rideSchemaVersion` in the domain package). */
const NEWEST_SCHEMA = 2

export const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** The id in the URL: the same rule as every other id the browser makes up. */
export function rideIdParam(value: string | undefined): string {
  if (value === undefined || !ID_PATTERN.test(value)) throw badRequest('invalid_ride_id')
  return value
}

// MARK: Samples

export interface SamplesOutcome {
  /** `deleted`: the rider deleted this ride, so nothing was stored and the browser can forget it. */
  readonly status: 'ok' | 'deleted'
  readonly sha256: string
}

/** Checks what the browser says the body is, and that it is a samples object; returns the number of samples. */
function inspectSamples(bytes: Uint8Array, claimed: string | undefined): { sha256: string; count: number } {
  if (bytes.length === 0) throw badRequest('invalid_samples')
  if (bytes.length > MAXIMUM_SAMPLES_BYTES) throw new ApiError(413, 'samples_too_large')
  const sha256 = sha256Hex(bytes)
  const claim = claimed?.trim().toLowerCase()
  if (claim === undefined || !HASH_PATTERN.test(claim)) throw badRequest('invalid_checksum')
  if (claim !== sha256) throw badRequest('checksum_mismatch')
  let document: unknown
  try {
    document = JSON.parse(gunzipSync(bytes, { maxOutputLength: MAXIMUM_UNPACKED_BYTES }).toString('utf8'))
  } catch {
    throw badRequest('invalid_samples')
  }
  if (!isRecord(document)) throw badRequest('invalid_samples')
  const count = document['count']
  const times = document['t']
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || !Array.isArray(times) || times.length !== count) throw badRequest('invalid_samples')
  return { sha256, count }
}

/**
 * Stores a ride's samples, which come before its row. The same bytes again change nothing; other
 * bytes for a ride the server already has are refused; for a ride the rider deleted they are dropped.
 * A new object counts against the 50 a day, and deleting objects frees no place.
 */
export function putSamples(db: Db, now: Date, profileId: string, rideId: string, bytes: Uint8Array, claimedHash: string | undefined): SamplesOutcome {
  const { sha256, count } = inspectSamples(bytes, claimedHash)
  return db
    .transaction((): SamplesOutcome => {
      const ride = db.prepare('SELECT sample_count, samples_sha256, deleted_at FROM rides WHERE profile_id = ? AND id = ?').get(profileId, rideId) as
        | Pick<RideDb, 'sample_count' | 'samples_sha256' | 'deleted_at'>
        | undefined
      if (ride?.deleted_at !== undefined && ride.deleted_at !== null) return { status: 'deleted', sha256 }
      if (ride !== undefined) {
        if (ride.samples_sha256 === sha256) return { status: 'ok', sha256 }
        throw conflict('samples_changed')
      }
      const stored = db.prepare('SELECT sha256 FROM ride_samples WHERE profile_id = ? AND ride_id = ?').get(profileId, rideId) as { sha256: string } | undefined
      if (stored?.sha256 === sha256) return { status: 'ok', sha256 }
      const at = timestamp(now)
      const known = db.prepare('SELECT 1 FROM ride_sample_uploads WHERE profile_id = ? AND ride_id = ? AND sha256 = ?').get(profileId, rideId, sha256) !== undefined
      if (!known) {
        db.prepare('DELETE FROM ride_sample_uploads WHERE uploaded_at < ?').run(timestamp(new Date(now.getTime() - 2 * DAY_MILLISECONDS)))
        const recent = db.prepare('SELECT COUNT(*) AS n FROM ride_sample_uploads WHERE uploaded_at > ?').get(timestamp(new Date(now.getTime() - DAY_MILLISECONDS))) as { n: number }
        if (recent.n >= MAXIMUM_NEW_SAMPLES_PER_DAY) throw badRequest('daily_samples_limit')
        db.prepare('INSERT INTO ride_sample_uploads (profile_id, ride_id, sha256, uploaded_at) VALUES (?, ?, ?, ?)').run(profileId, rideId, sha256, at)
      }
      // Find abandoned uploads by comparing keys, without probing rides for every old blob.
      // A tombstone still owns its key, and the same ride id can belong to different riders.
      db.prepare(
        `DELETE FROM ride_samples WHERE (profile_id, ride_id) IN (
           SELECT profile_id, ride_id FROM ride_samples EXCEPT SELECT profile_id, id FROM rides
         ) AND created_at < ?`,
      ).run(timestamp(new Date(now.getTime() - DAY_MILLISECONDS)))
      db.prepare(
        `INSERT INTO ride_samples (profile_id, ride_id, sha256, sample_count, data, created_at) VALUES (@profile_id, @ride_id, @sha256, @sample_count, @data, @created_at)
         ON CONFLICT (profile_id, ride_id) DO UPDATE SET sha256 = excluded.sha256, sample_count = excluded.sample_count, data = excluded.data, created_at = excluded.created_at`,
      ).run({ profile_id: profileId, ride_id: rideId, sha256, sample_count: count, data: Buffer.from(bytes), created_at: at })
      return { status: 'ok', sha256 }
    })
    .immediate()
}

/** A ride's samples object as stored, or a 404 (no such ride, a deleted one, or one ridden without samples). */
export function readSamples(db: Db, profileId: string, rideId: string): { bytes: Buffer; sha256: string } {
  const row = db
    .prepare(
      `SELECT ride_samples.data AS data, ride_samples.sha256 AS sha256 FROM rides JOIN ride_samples ON ride_samples.profile_id = rides.profile_id AND ride_samples.ride_id = rides.id
       WHERE rides.profile_id = ? AND rides.id = ? AND rides.deleted_at IS NULL AND rides.samples_sha256 = ride_samples.sha256`,
    )
    .get(profileId, rideId) as { data: Buffer; sha256: string } | undefined
  if (row === undefined) throw notFound('samples_not_found')
  return { bytes: row.data, sha256: row.sha256 }
}

// MARK: The row

interface RideInsert {
  started_at: string
  ftp_watts: number | null
  workout_id: string | null
  workout_name: string | null
  source: string | null
  planned_seconds: number | null
  tolerance: number | null
  ending: string
  duration_seconds: number
  summary: string
  step_results: string
  events: string
  sample_count: number
  samples_sha256: string | null
  samples_bytes: number | null
  schema_version: number
  calc_version: number
}

const present = (body: Json, key: string): boolean => body[key] !== undefined && body[key] !== null

function optionalNumber(body: Json, key: string, options: { min: number; max: number }): number | null {
  return present(body, key) ? finite(body, key, options) : null
}

/** The row the browser sends, checked the way the hosted service's table checks it. A malformed one is a 400. */
function readRide(body: Json, rideId: string): RideInsert {
  if (body['id'] !== undefined && body['id'] !== rideId) throw badRequest('invalid_id')
  const schemaVersion = integer(body, 'schema_version', { min: 1, max: NEWEST_SCHEMA })
  const ftpWatts = present(body, 'ftp_watts') ? integer(body, 'ftp_watts', MANUAL_WATTS) : null
  // Only a ride ridden before an FTP was entered (the Ramp Test, or a free ride) has none, and it says so with the newer format.
  if (ftpWatts === null && schemaVersion < 2) throw badRequest('invalid_ftp_watts')
  const source = body['source']
  if (source !== undefined && source !== null && source !== 'trainer' && source !== 'simulated') throw badRequest('invalid_source')
  const ending = body['ending']
  if (ending !== 'completed' && ending !== 'ended_early' && ending !== 'interrupted') throw badRequest('invalid_ending')
  const summary = body['summary']
  if (!isRecord(summary) || typeof summary['duration'] !== 'number' || !Number.isFinite(summary['duration'])) throw badRequest('invalid_summary')
  const stepResults = body['step_results']
  if (!isRecord(stepResults) || !Array.isArray(stepResults['steps']) || !Array.isArray(stepResults['spans'])) throw badRequest('invalid_step_results')
  const events = body['events']
  if (!Array.isArray(events) || events.some((event) => !isRecord(event) || typeof event['kind'] !== 'string')) throw badRequest('invalid_events')
  const sampleCount = integer(body, 'sample_count', { min: 0, max: 1_000_000 })
  const hash = optionalText(body, 'samples_sha256', { max: 64, pattern: HASH_PATTERN })
  if ((sampleCount > 0) !== (hash !== null)) throw badRequest('invalid_samples_sha256')
  return {
    started_at: moment(body, 'started_at'),
    ftp_watts: ftpWatts,
    workout_id: optionalText(body, 'workout_id', { max: 200 }),
    workout_name: optionalText(body, 'workout_name', { max: 200 }),
    source: source ?? null,
    planned_seconds: optionalNumber(body, 'planned_seconds', { min: 0, max: 1e7 }),
    tolerance: optionalNumber(body, 'tolerance', { min: 0, max: 1 }),
    ending,
    duration_seconds: finite(body, 'duration_seconds', { min: 0, max: 1e7 }),
    summary: documentText(summary),
    step_results: documentText(stepResults),
    events: documentText(events),
    sample_count: sampleCount,
    samples_sha256: hash,
    samples_bytes: present(body, 'samples_bytes') ? integer(body, 'samples_bytes', { min: 1, max: MAXIMUM_SAMPLES_BYTES }) : null,
    schema_version: schemaVersion,
    calc_version: integer(body, 'calc_version', { min: 1, max: 1000 }),
  }
}

export interface RideOutcome {
  readonly status: 'ok' | 'deleted'
}

const newRidesToday = (db: Db, now: Date): number =>
  (db.prepare('SELECT COUNT(*) AS n FROM rides WHERE created_at > ?').get(timestamp(new Date(now.getTime() - DAY_MILLISECONDS))) as { n: number }).n

/**
 * Stores a ride's row, after its samples. The ride is immutable: the same ride again changes nothing,
 * a different one under the same id is a conflict, and a ride the rider deleted stays deleted. A row
 * that names samples the server doesn't have is refused, so the browser uploads them first. A row that
 * names the plan entry it was ridden from (`plan_entry_id`) links that entry to the new ride.
 */
export function putRide(db: Db, now: Date, profileId: string, rideId: string, body: Json): RideOutcome {
  const ride = readRide(body, rideId)
  const planEntryId = optionalText(body, 'plan_entry_id', { max: 64, pattern: ID_PATTERN })
  return db
    .transaction((): RideOutcome => {
      const existing = db.prepare('SELECT * FROM rides WHERE profile_id = ? AND id = ?').get(profileId, rideId) as RideDb | undefined
      if (existing !== undefined) {
        if (existing.deleted_at !== null) return { status: 'deleted' }
        if (existing.samples_sha256 === ride.samples_sha256 && existing.started_at === ride.started_at) return { status: 'ok' }
        throw conflict('ride_exists')
      }
      if (ride.sample_count > 0) {
        const samples = db.prepare('SELECT sha256, sample_count, length(data) AS bytes FROM ride_samples WHERE profile_id = ? AND ride_id = ?').get(profileId, rideId) as
          | { sha256: string; sample_count: number; bytes: number }
          | undefined
        if (samples === undefined || samples.sha256 !== ride.samples_sha256) throw conflict('samples_missing')
        if (samples.sample_count !== ride.sample_count || (ride.samples_bytes !== null && ride.samples_bytes !== samples.bytes)) throw badRequest('invalid_sample_count')
      }
      if (newRidesToday(db, now) >= MAXIMUM_NEW_RIDES_PER_DAY) throw badRequest('daily_ride_limit')
      db.prepare(
        `INSERT INTO rides (profile_id, id, started_at, ftp_watts, workout_id, workout_name, source, planned_seconds, tolerance, ending, duration_seconds, summary, step_results, events,
           sample_count, samples_sha256, samples_bytes, schema_version, calc_version, created_at, deleted_at, seq)
         VALUES (@profile_id, @id, @started_at, @ftp_watts, @workout_id, @workout_name, @source, @planned_seconds, @tolerance, @ending, @duration_seconds, @summary, @step_results, @events,
           @sample_count, @samples_sha256, @samples_bytes, @schema_version, @calc_version, @created_at, NULL, @seq)`,
      ).run({ ...ride, profile_id: profileId, id: rideId, created_at: timestamp(now), seq: nextSeq(db) })
      if (planEntryId !== null) linkRideToEntry(db, now, profileId, planEntryId, rideId)
      return { status: 'ok' }
    })
    .immediate()
}

export interface DeleteOutcome {
  readonly status: 'ok'
  readonly deleted_at: string
}

/**
 * Deletes a ride: its row becomes a tombstone, the id and the time of the delete with every other
 * field emptied, and its samples go in the same transaction. A tombstone never changes again, so
 * deleting twice answers with the first time; a ride the server never received gets a tombstone too,
 * so a device that still holds it can't bring it back (which counts as a new ride for the daily limit).
 */
export function deleteRide(db: Db, now: Date, profileId: string, rideId: string): DeleteOutcome {
  return db
    .transaction((): DeleteOutcome => {
      const existing = db.prepare('SELECT deleted_at FROM rides WHERE profile_id = ? AND id = ?').get(profileId, rideId) as { deleted_at: string | null } | undefined
      if (existing?.deleted_at !== undefined && existing.deleted_at !== null) return { status: 'ok', deleted_at: existing.deleted_at }
      const at = timestamp(now)
      if (existing === undefined) {
        if (newRidesToday(db, now) >= MAXIMUM_NEW_RIDES_PER_DAY) throw badRequest('daily_ride_limit')
        db.prepare('INSERT INTO rides (profile_id, id, created_at, deleted_at, seq) VALUES (?, ?, ?, ?, ?)').run(profileId, rideId, at, at, nextSeq(db))
      } else {
        db.prepare(
          `UPDATE rides SET started_at = NULL, ftp_watts = NULL, workout_id = NULL, workout_name = NULL, source = NULL, planned_seconds = NULL, tolerance = NULL, ending = NULL,
             duration_seconds = NULL, summary = NULL, step_results = NULL, events = NULL, sample_count = NULL, samples_sha256 = NULL, samples_bytes = NULL, schema_version = NULL,
             calc_version = NULL, deleted_at = ?, seq = ? WHERE profile_id = ? AND id = ?`,
        ).run(at, nextSeq(db), profileId, rideId)
      }
      db.prepare('DELETE FROM ride_samples WHERE profile_id = ? AND ride_id = ?').run(profileId, rideId)
      return { status: 'ok', deleted_at: at }
    })
    .immediate()
}
