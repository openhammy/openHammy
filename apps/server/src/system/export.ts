import {
  type FtpEntry,
  type HeartRateConsent,
  type ProfileDetails,
  type Timestamp,
  currentFtp,
  detailsFromRow,
  keepsHeartRate,
  normalizeTimestamp,
  parseWorkout,
} from '@openhammy/domain'
import { encodeFitWorkout, fileNameSlug, fitWorkoutFileName } from '@openhammy/ride/fitWorkout'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import type { Db } from '../db'
import { RideFileError, rideFile } from '../strava/rideFile'
import {
  type CollectionDb,
  type DetailsDb,
  type PlanEntryDb,
  type ProfileDb,
  type RideDb,
  type WorkoutDb,
  wireCollection,
  wireDetails,
  wirePlanEntry,
  wireRide,
  wireWorkout,
} from '../sync/rows'
import { StreamingZip } from './zip'

const gunzipAsync = promisify(gunzip)

/** The name of the JSON file inside the archive and its format, as the browser-built export wrote them. */
export const EXPORT_JSON_NAME = 'openhammy-export.json'
export const EXPORT_FORMAT = 'openhammy-export'
export const EXPORT_VERSION = 1

export interface HouseholdExport {
  readonly path: string
  readonly size: number
  /** "openhammy-export-2026-10-30.zip" */
  readonly filename: string
  dispose(): Promise<void>
}

/** `openhammy-export-<day>.zip`, the day being the one in UTC. */
export const exportFileName = (now: Date): string => `openhammy-export-${now.toISOString().slice(0, 10)}.zip`

/** Hands out each path once: a second claim for the same path gets "-2", "-3" before the extension. */
class Paths {
  private readonly taken = new Set<string>()

  claim(path: string): string {
    const dot = path.lastIndexOf('.')
    const stem = dot > path.lastIndexOf('/') ? path.slice(0, dot) : path
    const extension = dot > path.lastIndexOf('/') ? path.slice(dot) : ''
    let candidate = path
    for (let n = 2; this.taken.has(candidate.toLowerCase()); n += 1) candidate = `${stem}-${n}${extension}`
    this.taken.add(candidate.toLowerCase())
    return candidate
  }
}

/** The rider's details as the export names them (not the sync wire's). */
function detailsDocument(details: ProfileDetails): Record<string, unknown> {
  return {
    unit: details.unit,
    age: details.age,
    goals: details.goals,
    weights: details.weights,
    onboardingStep: details.onboardingStep,
    onboardedAt: details.onboardedAt,
    heartRateConsent: details.heartRateConsent,
  }
}

interface SamplesDocument {
  heartRate?: unknown
  [column: string]: unknown
}

/** A ride's stored samples object as the document inside it, or null when it can't be read. */
async function samplesDocument(data: Buffer | undefined): Promise<SamplesDocument | null> {
  if (data === undefined) return null
  try {
    const jsonBytes = await gunzipAsync(data)
    const document: unknown = JSON.parse(jsonBytes.toString('utf8'))
    if (typeof document !== 'object' || document === null || Array.isArray(document)) return null
    return document as SamplesDocument
  } catch {
    return null
  }
}

function withoutHeartRate(summary: unknown): unknown {
  if (typeof summary !== 'object' || summary === null || Array.isArray(summary)) return summary
  const { averageHeartRate: _average, maximumHeartRate: _maximum, ...rest } = summary as Record<string, unknown>
  return rest
}

/**
 * Everything the household holds, as one zip: `openhammy-export.json` (every rider's details, FTP
 * history, workouts, plan, collections and rides with their samples), every ride as a FIT activity
 * file under `rides/<rider>/` and every one of the rider's own workouts as a FIT workout file under
 * `workouts/<rider>/`. Heart rate is in a ride (the JSON and the FIT file) only for a rider who
 * consents and has not had it deleted from that ride, as for every other way a ride leaves the app.
 * A ride with no samples has no FIT file, and a workout the FIT format can't hold has none either;
 * both are still in the JSON.
 *
 * The JSON is written incrementally through async deflate into a temporary archive file so large
 * histories never materialize one oversized string or hold every ride's samples in memory at once.
 */
export async function buildHouseholdExport(db: Db, now: Date): Promise<HouseholdExport> {
  const household = db.prepare('SELECT household_id FROM household').get() as { household_id: string } | undefined
  const profiles = db.prepare('SELECT * FROM profiles ORDER BY slot').all() as ProfileDb[]
  const files = new Paths()
  files.claim(EXPORT_JSON_NAME)
  const folders = new Paths()
  const archive = await StreamingZip.create(now)

  try {
    const json = archive.openFirstStream(EXPORT_JSON_NAME)
    await json.write(`{"format":${JSON.stringify(EXPORT_FORMAT)},"version":${JSON.stringify(EXPORT_VERSION)},"exportedAt":${JSON.stringify(now.toISOString())},"account":{"id":${JSON.stringify(household?.household_id ?? null)}},"riders":[`)

    for (let riderIndex = 0; riderIndex < profiles.length; riderIndex += 1) {
      const profile = profiles[riderIndex]!
      if (riderIndex > 0) await json.write(',')
      const folder = folders.claim(fileNameSlug(profile.name, `rider-${profile.slot}`))
      const detailsRow = db.prepare('SELECT * FROM profile_details WHERE profile_id = ?').get(profile.id) as DetailsDb | undefined
      const details = detailsRow === undefined ? null : (detailsFromRow(wireDetails(detailsRow))?.details ?? null)
      const consent: HeartRateConsent | null = details?.heartRateConsent ?? null

      const ftpRows = db.prepare('SELECT id, entry_date, watts FROM ftp_entries WHERE profile_id = ? ORDER BY entry_date, created_at, id').all(profile.id) as { id: string; entry_date: string; watts: number }[]
      const ftp: FtpEntry[] = ftpRows.map((row) => ({ id: row.id, date: row.entry_date, watts: row.watts }))
      const ftpWatts = currentFtp(ftp, now)?.watts ?? null

      const workouts = db.prepare('SELECT * FROM workouts WHERE profile_id = ? AND deleted_at IS NULL ORDER BY created_at, id').all(profile.id) as WorkoutDb[]
      const planEntries = db.prepare('SELECT * FROM plan_entries WHERE profile_id = ? AND deleted_at IS NULL ORDER BY created_at, id').all(profile.id) as PlanEntryDb[]
      const collections = db.prepare('SELECT * FROM collections WHERE profile_id = ? AND deleted_at IS NULL ORDER BY created_at, id').all(profile.id) as CollectionDb[]
      const rideRows = db.prepare('SELECT * FROM rides WHERE profile_id = ? AND deleted_at IS NULL ORDER BY started_at, id').all(profile.id) as RideDb[]

      for (const workout of workouts) {
        try {
          const bytes = encodeFitWorkout({ id: workout.id, name: workout.name, document: parseWorkout(JSON.parse(workout.document)) }, { createdAt: now, ftpWatts })
          await archive.addFile(files.claim(`workouts/${folder}/${fitWorkoutFileName(workout.name)}`), bytes)
        } catch {
          // A workout the FIT format can't hold stays in the JSON only.
        }
      }

      await json.write(
        `{"id":${JSON.stringify(profile.id)},"slot":${JSON.stringify(profile.slot)},"name":${JSON.stringify(profile.name)},"details":${JSON.stringify(details === null ? null : detailsDocument(details))},"ftpEntries":${JSON.stringify(ftp)},"workouts":${JSON.stringify(workouts.map(wireWorkout))},"planEntries":${JSON.stringify(planEntries.map(wirePlanEntry))},"collections":${JSON.stringify(collections.map(wireCollection))},"rides":[`,
      )

      const sampleQuery = db.prepare('SELECT data FROM ride_samples WHERE profile_id = ? AND ride_id = ? AND sha256 = ?')
      for (let rideIndex = 0; rideIndex < rideRows.length; rideIndex += 1) {
        const row = rideRows[rideIndex]!
        if (rideIndex > 0) await json.write(',')
        const startedAt: Timestamp | null = row.started_at === null ? null : normalizeTimestamp(row.started_at)
        const keeps = startedAt !== null && keepsHeartRate(consent, startedAt)
        const { samples_path: _path, ...wire } = wireRide(row) as ReturnType<typeof wireRide> & { samples_path?: unknown }
        const summary = keeps ? (wire as { summary?: unknown }).summary : withoutHeartRate((wire as { summary?: unknown }).summary)
        let samples: SamplesDocument | null = null
        let unreadable = false
        if ((row.sample_count ?? 0) > 0) {
          const stored = sampleQuery.get(profile.id, row.id, row.samples_sha256) as { data: Buffer } | undefined
          samples = await samplesDocument(stored?.data)
          unreadable = samples === null
          if (samples !== null && !keeps) {
            const { heartRate: _heartRate, ...rest } = samples
            samples = rest
          }
        }
        await json.write(JSON.stringify({ ...wire, summary, samples, ...(unreadable ? { samplesUnreadable: true } : {}) }))

        if (!unreadable && (row.sample_count ?? 0) > 0) {
          try {
            const file = await rideFile(db, profile.id, row.id, null, { withoutHeartRate: !keeps })
            const day = (startedAt ?? row.created_at).slice(0, 10)
            await archive.addFile(files.claim(`rides/${folder}/${day}-${fileNameSlug(file.name, 'Ride')}-${row.id.slice(0, 8)}.fit`), file.bytes)
          } catch (error) {
            if (!(error instanceof RideFileError)) throw error
          }
        }
      }

      await json.write(']}')
    }

    await json.write(']}')
    await json.end()
    const built = await archive.finalize()
    return { path: built.path, size: built.size, filename: exportFileName(now), dispose: built.dispose }
  } catch (error) {
    await archive.dispose()
    throw error
  }
}
