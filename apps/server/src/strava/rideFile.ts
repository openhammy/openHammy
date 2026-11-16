import { RideSyncCodec, RowFormatError, RideSyncError, parseRemoteRide } from '@openhammy/ride/codec'
import { FitFailure, encodeFitActivity, fitSoftwareVersion } from '@openhammy/ride/fit'
import { rideRecord } from '@openhammy/ride/journal'
import type { Db } from '../db'
import type { RideDb } from '../sync/rows'
import { VERSION } from '../version'

/** Why a ride has no file to send: `gone` (deleted, or never here), `noSamples`, or `unreadable` (a row or samples this build can't turn into a file). */
export class RideFileError extends Error {
  readonly kind: 'gone' | 'noSamples' | 'unreadable'

  constructor(kind: RideFileError['kind']) {
    super(kind)
    this.name = 'RideFileError'
    this.kind = kind
  }
}

/** Whether `name` is a time zone this server knows. */
export function isTimeZone(name: unknown): name is string {
  if (typeof name !== 'string' || name.length === 0 || name.length > 64) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name })
    return true
  } catch {
    return false
  }
}

/** How far `timeZone` is from UTC at `at`, in seconds; undefined when there is no zone to ask. */
export function utcOffsetSeconds(timeZone: string | null, at: Date): number | undefined {
  if (timeZone === null || !isTimeZone(timeZone)) return undefined
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at)
  const value = (type: string): number => Number(parts.find((part) => part.type === type)?.value ?? 0)
  const local = Date.UTC(value('year'), value('month') - 1, value('day'), value('hour'), value('minute'), value('second'))
  return Math.round((local - Math.floor(at.getTime() / 1000) * 1000) / 1000)
}

export interface RideFile {
  readonly bytes: Uint8Array
  /** What the activity is called on Strava: the workout's name. */
  readonly name: string
}

/**
 * The FIT activity file of a saved ride, built from what the server holds: the ride's row and its
 * samples. The rider's heart rate goes in only when they have said yes to saving it; without that
 * yes, whatever the samples carry is left out, and `withoutHeartRate` leaves it out whatever the rider said
 * (the export, for a ride whose heart rate the rider had deleted). `timeZone` gives the activity its local time.
 */
export async function rideFile(db: Db, profileId: string, rideId: string, timeZone: string | null, options: { readonly withoutHeartRate?: boolean } = {}): Promise<RideFile> {
  const row = db.prepare('SELECT * FROM rides WHERE profile_id = ? AND id = ?').get(profileId, rideId) as RideDb | undefined
  if (row === undefined || row.deleted_at !== null) throw new RideFileError('gone')
  if (row.sample_count === null || row.sample_count === 0) throw new RideFileError('noSamples')
  const samples = db.prepare('SELECT data FROM ride_samples WHERE profile_id = ? AND ride_id = ? AND sha256 = ?').get(profileId, rideId, row.samples_sha256) as { data: Buffer } | undefined
  if (samples === undefined) throw new RideFileError('unreadable')
  const consent = options.withoutHeartRate !== true && (db.prepare('SELECT heart_rate_consent AS consent FROM profile_details WHERE profile_id = ?').get(profileId) as { consent: number | null } | undefined)?.consent === 1
  try {
    const remote = parseRemoteRide({
      id: row.id,
      started_at: row.started_at,
      ftp_watts: row.ftp_watts,
      workout_id: row.workout_id,
      workout_name: row.workout_name,
      source: row.source,
      planned_seconds: row.planned_seconds,
      tolerance: row.tolerance,
      events: JSON.parse(row.events ?? '[]'),
      sample_count: row.sample_count,
      samples_sha256: row.samples_sha256,
      samples_bytes: row.samples_bytes,
      schema_version: row.schema_version,
    })
    const stored = await RideSyncCodec.decode(remote, new Uint8Array(samples.data))
    const ride = consent ? stored : { ...stored, samples: stored.samples.map((sample) => ({ ...sample, heartRate: null })) }
    const record = rideRecord(ride)
    const bytes = encodeFitActivity(record, { ...utcOffset(timeZone, record.startedAt), softwareVersion: fitSoftwareVersion(VERSION) })
    return { bytes, name: row.workout_name === null || row.workout_name.trim() === '' ? 'Ride' : row.workout_name }
  } catch (error) {
    if (error instanceof FitFailure) throw new RideFileError(error.kind === 'noSamples' ? 'noSamples' : 'unreadable')
    if (error instanceof RowFormatError || error instanceof RideSyncError || error instanceof SyntaxError) throw new RideFileError('unreadable')
    throw error
  }
}

function utcOffset(timeZone: string | null, at: Date): { utcOffsetSeconds?: number } {
  const offset = utcOffsetSeconds(timeZone, at)
  return offset === undefined ? {} : { utcOffsetSeconds: offset }
}
