import {
  type HeartRateConsent,
  type Timestamp,
  addDays,
  keepsHeartRate,
  normalizeTimestamp,
  zoneName,
  zonePercentText,
} from '@openhammy/domain'
import { type AnalysisSample, analysisBinSeconds, bestAverages, downsample, maximumAnalysisBins, powerCurveSeconds } from '@openhammy/domain/rideAnalysis'
import { timeInZone, zoneShares } from '@openhammy/domain/rideChart'
import { parseSamplesDocument } from '@openhammy/domain/rideSamples'
import { gunzipSync } from 'node:zlib'
import { readSamples } from '../sync/rides'
import type { RideDb } from '../sync/rows'
import {
  type Tool,
  type ToolContext,
  ToolError,
  clean,
  consentOf,
  count,
  currentFtpWatts,
  dayArgument,
  liveRides,
  optionalDay,
  required,
  rider,
  riderOf,
  rounded,
  text,
  tool,
} from './tools'

// The tools that look into a finished ride: its samples over time, its best powers and its time in each zone.
// They only read. They work on the ride's stored 1 Hz samples, cut or summed by `@openhammy/domain/rideAnalysis`
// (the ride page's own time model), and heart rate is in the samples only when `keepsHeartRate` allows it, as in
// every other tool. A ride ridden without samples has none of this.

/** The most samples a stored object may unpack to, so a small file cannot fill the memory (the same cap as on upload). */
const MAXIMUM_UNPACKED_BYTES = 64 * 1024 * 1024
/** The most rides one range call works through (newest first): each is decoded. */
const MAXIMUM_RIDES = 60
const DEFAULT_DAYS = 90
const MAXIMUM_DAYS = 366

type Loaded = { ride: RideDb; samples: AnalysisSample[] }

/** A ride's samples, or null when it has none stored or they cannot be read. */
function samplesOf(context: ToolContext, ride: RideDb): AnalysisSample[] | null {
  if ((ride.sample_count ?? 0) === 0) return null
  try {
    const { bytes } = readSamples(context.db, ride.profile_id, ride.id)
    const document: unknown = JSON.parse(gunzipSync(bytes, { maxOutputLength: MAXIMUM_UNPACKED_BYTES }).toString('utf8'))
    return parseSamplesDocument(document)
  } catch {
    // No object stored, or one that cannot be read: the ride has no samples to analyse.
    return null
  }
}

function oneRide(context: ToolContext, profileId: string, rideId: string): RideDb {
  const row = context.db.prepare('SELECT * FROM rides WHERE profile_id = ? AND id = ? AND deleted_at IS NULL').get(profileId, rideId) as RideDb | undefined
  if (row === undefined) throw new ToolError('No such ride for this rider.')
  return row
}

interface Scope {
  readonly rides: RideDb[]
  /** What the answer says it covered. */
  readonly described: Record<string, unknown>
}

/** The rides a call is about: one ride by `ride_id`, or the rides between two days (the last 90 days by default). */
function scopeOf(context: ToolContext, profileId: string, args: Record<string, unknown>): Scope {
  const rideId = text(args, 'ride_id', 64)
  if (rideId !== undefined && rideId !== '') {
    if (args['from'] !== undefined || args['to'] !== undefined) throw new ToolError('Send ride_id, or from and to, not both.')
    return { rides: [oneRide(context, profileId, rideId)], described: { ride_id: rideId } }
  }
  const to = dayArgument(args, 'to') ?? context.now.toISOString().slice(0, 10)
  const from = dayArgument(args, 'from') ?? addDays(to, -(DEFAULT_DAYS - 1))
  if (from > to) throw new ToolError('from must not be after to.')
  if (addDays(from, MAXIMUM_DAYS) < to) throw new ToolError(`The days can span at most ${MAXIMUM_DAYS} days.`)
  const rows = liveRides(context, profileId, from, to, MAXIMUM_RIDES + 1)
  return { rides: rows.slice(0, MAXIMUM_RIDES), described: { from, to, more_rides_exist: rows.length > MAXIMUM_RIDES, rides_limit: MAXIMUM_RIDES } }
}

const scopeProperties = {
  ride_id: { type: 'string', description: 'One ride, from list_rides. Leave it out to cover the rides between from and to instead.' },
  from: optionalDay('First day to include, YYYY-MM-DD. Default 90 days before to.'),
  to: optionalDay('Last day to include, YYYY-MM-DD, in UTC. Default today.'),
}

const startedAt = (ride: RideDb): Timestamp | null => (ride.started_at === null ? null : normalizeTimestamp(ride.started_at))

function loadAll(context: ToolContext, rides: readonly RideDb[]): { loaded: Loaded[]; withoutSamples: number } {
  const loaded: Loaded[] = []
  let withoutSamples = 0
  for (const ride of rides) {
    const samples = samplesOf(context, ride)
    if (samples === null) withoutSamples += 1
    else loaded.push({ ride, samples })
  }
  return { loaded, withoutSamples }
}

const heartRateAllowed = (consent: HeartRateConsent | null, ride: RideDb): boolean => {
  const started = startedAt(ride)
  return started !== null && keepsHeartRate(consent, started)
}

const getRideSamples = tool({
  name: 'get_ride_samples',
  title: 'Get a ride’s samples over time',
  description:
    'A finished ride cut into bins of 5, 15 or 30 seconds of workout time (pauses are left out): the mean power, the target power in force, cadence and, only if the rider shares heart rate, heart rate. ' +
    'Each row of "bins" follows the names in "columns" (time_seconds, power_watts, target_watts, cadence_rpm, and heart_rate_bpm only when the rider shares it); a reading the bin did not record is null, never 0. ' +
    `At most ${maximumAnalysisBins} bins come back; when the ride goes on, "next_start_seconds" is where to ask again with start_seconds.`,
  inputSchema: {
    type: 'object',
    properties: {
      rider,
      ride_id: { type: 'string', description: 'The ride’s id, from list_rides.' },
      bin_seconds: { type: 'integer', enum: [...analysisBinSeconds], description: 'The length of a bin. Default 15.' },
      start_seconds: { type: 'integer', minimum: 0, description: 'Workout seconds to start at, to read the next part of a long ride. Default 0.' },
      limit: { type: 'integer', minimum: 1, maximum: maximumAnalysisBins, description: `How many bins at most. Default 600, at most ${maximumAnalysisBins}.` },
    },
    required: ['ride_id'],
    additionalProperties: false,
  },
  run: (context, args) => {
    const profile = riderOf(context, args)
    const ride = oneRide(context, profile.id, required(args, 'ride_id'))
    const binSeconds = count(args, 'bin_seconds', 15, 5, 30)
    if (!analysisBinSeconds.includes(binSeconds)) throw new ToolError('bin_seconds must be 5, 15 or 30.')
    const startSeconds = count(args, 'start_seconds', 0, 0, 1_000_000)
    const limit = count(args, 'limit', 600, 1, maximumAnalysisBins)
    const samples = samplesOf(context, ride)
    if (samples === null) throw new ToolError('This ride has no samples saved, so there is nothing over time to read. get_ride has its figures.')
    const heartRate = heartRateAllowed(consentOf(context, profile.id), ride)
    const result = downsample(samples, { binSeconds, startSeconds, maximum: limit, heartRate })
    const columns = ['time_seconds', 'power_watts', 'target_watts', 'cadence_rpm', ...(heartRate ? ['heart_rate_bpm'] : [])]
    return {
      data: {
        rider: { id: profile.id, name: clean(profile.name, 80) },
        ride: { id: ride.id, started_at: ride.started_at, workout_name: ride.workout_name === null ? null : clean(ride.workout_name, 200), ftp_watts: ride.ftp_watts },
        bin_seconds: binSeconds,
        heart_rate_included: heartRate,
        workout_seconds: Math.round(result.end),
        columns,
        bins: result.bins.map((bin) => [bin.time, rounded(bin.power), rounded(bin.targetPower), rounded(bin.cadence), ...(heartRate ? [rounded(bin.heartRate)] : [])]),
        next_start_seconds: result.nextStart,
      },
      riderId: profile.id,
    }
  },
})

const LABELS: Record<number, string> = { 5: '5 s', 60: '1 min', 300: '5 min', 1200: '20 min', 3600: '60 min' }

const getPowerCurve = tool({
  name: 'get_power_curve',
  title: 'Get best powers',
  description:
    'The best average power for 5 seconds, 1, 5, 20 and 60 minutes, in one ride or across the rides between two days, with the ride each came from. ' +
    'A window counts only if power readings cover 90% of it, in workout time (pauses left out); a length longer than the ride, or without enough readings, is null. ' +
    `A range covers at most the ${MAXIMUM_RIDES} newest rides in it.`,
  inputSchema: { type: 'object', properties: { rider, ...scopeProperties }, additionalProperties: false },
  run: (context, args) => {
    const profile = riderOf(context, args)
    const scope = scopeOf(context, profile.id, args)
    const { loaded, withoutSamples } = loadAll(context, scope.rides)
    const ftp = currentFtpWatts(context, profile.id)
    const perRide = loaded.map(({ ride, samples }) => ({ ride, results: bestAverages(samples, powerCurveSeconds) }))
    const best = powerCurveSeconds.map((seconds, index) => {
      let found: { watts: number; ride: RideDb; start: number } | null = null
      for (const { ride, results } of perRide) {
        const result = results[index]!
        if (result.watts !== null && result.startSeconds !== null && (found === null || result.watts > found.watts)) found = { watts: result.watts, ride, start: result.startSeconds }
      }
      return {
        duration_seconds: seconds,
        label: LABELS[seconds] ?? `${seconds} s`,
        watts: found === null ? null : Math.round(found.watts),
        percent_of_current_ftp: found === null || ftp === null ? null : Math.round((found.watts / ftp) * 100),
        ride_id: found?.ride.id ?? null,
        ride_started_at: found?.ride.started_at ?? null,
        window_start_seconds: found === null ? null : Math.round(found.start),
      }
    })
    return {
      data: {
        rider: { id: profile.id, name: clean(profile.name, 80) },
        ...scope.described,
        rides_read: loaded.length,
        rides_without_samples: withoutSamples,
        current_ftp_watts: ftp,
        best,
      },
      riderId: profile.id,
    }
  },
})

const getTimeInZones = tool({
  name: 'get_time_in_zones',
  title: 'Get time in power zones',
  description:
    'Seconds with a power reading in each of the seven power zones (Coggan, shares of FTP), for one ride or summed over the rides between two days. ' +
    'Each ride is placed at the FTP stored on that ride, never the current one; a ride without an FTP or without samples is left out and counted. ' +
    `A range covers at most the ${MAXIMUM_RIDES} newest rides in it.`,
  inputSchema: { type: 'object', properties: { rider, ...scopeProperties }, additionalProperties: false },
  run: (context, args) => {
    const profile = riderOf(context, args)
    const scope = scopeOf(context, profile.id, args)
    const { loaded, withoutSamples } = loadAll(context, scope.rides)
    const total = Array.from({ length: 7 }, () => 0)
    const rides: { ride_id: string; started_at: string | null; ftp_watts: number | null; seconds: number[] }[] = []
    let withoutFtp = 0
    for (const { ride, samples } of loaded) {
      const zones = timeInZone(samples, ride.ftp_watts)
      if (zones.unavailable === 'noFTP') {
        withoutFtp += 1
        continue
      }
      zones.seconds.forEach((seconds, index) => {
        total[index]! += seconds
      })
      rides.push({ ride_id: ride.id, started_at: ride.started_at, ftp_watts: ride.ftp_watts, seconds: zones.seconds.map((seconds) => Math.round(seconds)) })
    }
    const recorded = total.reduce((sum, seconds) => sum + seconds, 0)
    const shares = zoneShares({ seconds: total, unavailable: recorded > 0 ? null : 'noPower' })
    return {
      data: {
        rider: { id: profile.id, name: clean(profile.name, 80) },
        ...scope.described,
        rides_counted: rides.length,
        rides_without_samples: withoutSamples,
        rides_without_ftp: withoutFtp,
        seconds_with_power: Math.round(recorded),
        zones: total.map((seconds, index) => ({
          zone: index + 1,
          name: zoneName(index + 1),
          share_of_ftp: zonePercentText(index + 1),
          seconds: Math.round(seconds),
          share: shares === null ? null : rounded(shares[index] ?? null, 3),
        })),
        ...(scope.rides.length > 1 ? { rides } : {}),
      },
      riderId: profile.id,
    }
  },
})

/** The tools that look into a ride. They only read. */
export const ANALYSIS_TOOLS: readonly Tool[] = [getRideSamples, getPowerCurve, getTimeInZones]
