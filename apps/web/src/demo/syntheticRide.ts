// A ride of the demo's history, made up second by second and then put through the same encoder the app
// uses to upload a real ride (`RideSyncCodec.encode`), so its figures (average and normalized power, TSS,
// time in band per interval) are worked out by the real code, not typed in. Nothing here is a recording.
import type { LibraryWorkout } from '@openhammy/domain/libraryWorkout'
import { flatten } from '@openhammy/domain/workout'
import { RideSyncCodec, type RideUploadRow, summarizeRide } from '@openhammy/ride/codec'
import { type RideEvent, type RideSample, type StoredRide, rideEvent, rideSample } from '@openhammy/ride/journal'

export interface SyntheticRideOptions {
  readonly id: string
  readonly profileId: string
  /** When the ride started. */
  readonly startedAt: Date
  readonly workout: LibraryWorkout
  readonly ftpWatts: number
  /** Ends the ride at this fraction of the workout (the rider stopped early). Absent: it is ridden to the end. */
  readonly stopAt?: number
  /** Any number: the same seed gives the same ride. */
  readonly seed: number
  /** The plan entry the ride was started from. */
  readonly planEntryId?: string
  /** Whether the rider's heart rate was saved with the ride. */
  readonly heartRate?: boolean
}

export interface SyntheticRide {
  readonly row: RideUploadRow
  /** The gzip samples object `row.samples_path` names. */
  readonly samples: Uint8Array
}

/** A small deterministic random generator (mulberry32), so the demo looks the same every time it is opened. */
export function randoms(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export async function syntheticRide(options: SyntheticRideOptions): Promise<SyntheticRide> {
  const { workout, ftpWatts } = options
  const random = randoms(options.seed)
  const flat = flatten(workout.document)
  const targetAt = (second: number): number | null => {
    const step = flat.steps.find((candidate) => second >= candidate.startSeconds && second < candidate.startSeconds + candidate.seconds)
    if (step === undefined) return null
    const fraction = step.target.kind === 'steady' ? step.target.value : step.target.from + (step.target.to - step.target.from) * ((second - step.startSeconds) / step.seconds)
    return Math.round(flat.mode === 'relative' ? fraction * ftpWatts : fraction)
  }
  const startedAt = Math.floor(options.startedAt.getTime() / 1000)
  const total = flat.totalSeconds
  const length = Math.max(60, Math.round(total * Math.min(1, options.stopAt ?? 1)))
  const samples: RideSample[] = []
  let heartRate = 96
  let wobble = 0
  for (let second = 0; second < length; second += 1) {
    const target = targetAt(second) ?? 0
    // The legs follow the trainer closely; a late effort is a little softer.
    wobble = wobble * 0.8 + (random() - 0.5) * 0.05
    const tired = 1 - 0.02 * (second / total)
    const power = Math.max(0, Math.round(target * tired * (1 + wobble)))
    const effort = target / ftpWatts
    heartRate += (96 + Math.min(1.1, effort) * 82 - heartRate) * 0.012 + (random() - 0.5) * 0.8
    samples.push(
      rideSample(startedAt + second, {
        elapsed: second,
        power,
        targetPower: target,
        cadence: Math.round(effort > 1 ? 92 + random() * 6 : 84 + random() * 8),
        ...(options.heartRate === false ? {} : { heartRate: Math.round(heartRate) }),
      }),
    )
  }
  const events: RideEvent[] = []
  flat.steps.forEach((step, index) => {
    if (step.startSeconds >= length) return
    events.push(rideEvent(startedAt + step.startSeconds, 'stepEntered', { value: index, elapsed: step.startSeconds }))
    const end = Math.min(length, step.startSeconds + step.seconds)
    events.push(rideEvent(startedAt + end, 'stepExited', { value: index, elapsed: end }))
  })
  events.push(rideEvent(startedAt + length, length >= total ? 'workoutCompleted' : 'ended', { elapsed: length }))
  const ride: StoredRide = {
    id: options.id,
    startedAt,
    ftpWatts,
    context: {
      workoutId: workout.id,
      workoutName: workout.name,
      plannedSeconds: total,
      source: 'trainer',
      tolerance: flat.tolerance,
      ...(options.planEntryId === undefined ? {} : { planEntryId: options.planEntryId }),
    },
    samples,
    events,
    outcome: 'finalized',
  }
  const { row, samplesObject } = await RideSyncCodec.encode(ride, { account: 'demo', profile: options.profileId, summarize: summarizeRide })
  if (samplesObject === null) throw new Error('The demo ride has no samples.')
  return { row, samples: samplesObject }
}
