// What a ride's page draws from its stored samples: power, target and heart rate in 20 s bins, and
// the time in each power zone. Ports of the app's RideCompletion.bins (Sources/WorkoutDomain/
// RideCompletion.swift) and TimeInZone, with the same time model; the tests check them against
// figures the Swift code computed for rides its own encoder wrote. The ride's summary figures
// (NP, TSS, work…) are not computed here: they are read from the stored row.

import { zoneCount, zoneForWatts } from './powerZones'

/** The readings of a sample that the chart and the zones read; a stored `RideSample` has them all. */
export interface ChartSample {
  readonly power: number | null
  readonly targetPower: number | null
  readonly heartRate: number | null
  /** Workout seconds, which exclude paused time; null for a sample from an older journal. */
  readonly elapsed: number | null
}

/** The chart's bin length (`RideCompletion.binSeconds`). */
export const binSeconds = 20
/** The longest spacing between samples that still counts as the 1 Hz stream (`RideSummaryMetrics.maximumSampleSpacing`). */
export const maximumSampleSpacing = 2

export interface Bin {
  /** Workout seconds at the bin's start. */
  readonly time: number
  /** Mean of the power readings recorded in the bin, or null when there were none. */
  readonly power: number | null
  /** Mean target in force over the bin, or the plan's target after an early end. */
  readonly target: number | null
  readonly heartRate: number | null
}

/** One sample's span of workout time and what it recorded. */
export interface Span {
  readonly start: number
  readonly end: number
  readonly power: number | null
  readonly heartRate: number | null
  /** The target in force at the span's start: the last one recorded at or before it. */
  readonly target: number | null
}

/**
 * Workout time is `elapsed`, which excludes paused time. A sample covers the seconds since the
 * previous one and carries its readings; a spacing above `maximumSampleSpacing` is ridden time
 * without readings. Samples that do not advance the clock were taken while paused and are left
 * out; a sample with no clock cannot be placed and is skipped.
 */
export function timeline(samples: readonly ChartSample[]): Span[] {
  const spans: Span[] = []
  let previous: number | null = null
  let target: number | null = null
  for (const sample of samples) {
    const elapsed = sample.elapsed
    if (elapsed === null) continue
    if (previous !== null) {
      if (!(elapsed > previous)) {
        // Taken while paused: it may still carry the target in force after the pause.
        target = sample.targetPower ?? target
        continue
      }
      const trusted = elapsed - previous <= maximumSampleSpacing
      spans.push({
        start: previous,
        end: elapsed,
        power: trusted ? sample.power : null,
        heartRate: trusted ? sample.heartRate : null,
        target,
      })
    }
    previous = elapsed
    target = sample.targetPower ?? target
  }
  return spans
}

/** A mean weighted by the seconds each reading covers. */
class Mean {
  private sum = 0
  private weight = 0

  add(value: number, seconds: number): void {
    this.sum += value * seconds
    this.weight += seconds
  }

  get value(): number | null {
    return this.weight > 0 ? this.sum / this.weight : null
  }
}

/** The ride's end in workout seconds: the last sample's clock or the last event's, whichever is later. */
export function rideEnd(samples: readonly ChartSample[], events: readonly { elapsed: number | null }[]): number {
  let end = 0
  for (const sample of samples) if (sample.elapsed !== null && sample.elapsed > end) end = sample.elapsed
  for (const event of events) if (event.elapsed !== null && event.elapsed > end) end = event.elapsed
  return end
}

/** The plan left to ride after an early end: a piece of it in workout seconds, as the target ramps from `from` to `to` watts. */
export interface PlanPiece {
  readonly start: number
  readonly end: number
  readonly from: number
  readonly to: number
}

/**
 * Fixed `binSeconds` bins from the ride's start to its end, or to the end of the plan's `remainder`
 * after an early end. A bin without a power reading has no power, never 0 W. The remainder is the
 * rest of the plan after an early end, drawn as target only; the web does not have the workout, so
 * it passes none and stops where the ride did.
 */
export function bins(samples: readonly ChartSample[], end: number, remainder: readonly PlanPiece[] = []): Bin[] {
  const spans = timeline(samples)
  const last = Math.max(end, remainder.at(-1)?.end ?? 0)
  if (!(last > 0)) return []
  const count = Math.ceil(last / binSeconds)
  const result: Bin[] = []
  let first = 0
  for (let index = 0; index < count; index += 1) {
    const start = index * binSeconds
    const stop = start + binSeconds
    while (first < spans.length && spans[first]!.end <= start) first += 1
    const power = new Mean()
    const heartRate = new Mean()
    const target = new Mean()
    for (let cursor = first; cursor < spans.length && spans[cursor]!.start < stop; cursor += 1) {
      const span = spans[cursor]!
      const seconds = Math.min(stop, span.end) - Math.max(start, span.start)
      if (seconds > 0) {
        if (span.power !== null) power.add(span.power, seconds)
        if (span.heartRate !== null) heartRate.add(span.heartRate, seconds)
        if (span.target !== null) target.add(span.target, seconds)
      }
    }
    for (const piece of remainder) {
      if (!(piece.start < stop && piece.end > start)) continue
      const from = Math.max(start, piece.start)
      const to = Math.min(stop, piece.end)
      if (!(to > from && piece.end > piece.start)) continue
      // A ramp's mean over the overlap is its value at the overlap's middle.
      const middle = ((from + to) / 2 - piece.start) / (piece.end - piece.start)
      target.add(piece.from + (piece.to - piece.from) * middle, to - from)
    }
    result.push({ time: start, power: power.value, target: target.value, heartRate: heartRate.value })
  }
  return result
}

// MARK: Zones

export type TimeInZoneUnavailable = 'noFTP' | 'noPower'

export interface TimeInZone {
  /** Seconds with a power reading in each zone, Z1 first. */
  readonly seconds: readonly number[]
  readonly unavailable: TimeInZoneUnavailable | null
}

/**
 * How much of the ride's recorded power fell in each zone, at the FTP stored on the ride (never
 * the rider's current one). Only seconds with a power reading count, so the shares are of recorded
 * time and a missing reading is never put in a zone.
 */
export function timeInZone(samples: readonly ChartSample[], ftpWatts: number | null): TimeInZone {
  const seconds = Array.from({ length: zoneCount }, () => 0)
  if (ftpWatts === null || !Number.isFinite(ftpWatts) || ftpWatts <= 0) return { seconds, unavailable: 'noFTP' }
  for (const span of timeline(samples)) {
    if (span.power === null) continue
    const zone = zoneForWatts(span.power, ftpWatts)
    if (zone !== null) seconds[zone - 1]! += span.end - span.start
  }
  return { seconds, unavailable: seconds.reduce((sum, value) => sum + value, 0) > 0 ? null : 'noPower' }
}

/** Each zone's share (0...1) of the recorded seconds, or null when the zones cannot be shown. */
export function zoneShares(result: TimeInZone): number[] | null {
  if (result.unavailable !== null) return null
  const total = result.seconds.reduce((sum, value) => sum + value, 0)
  return result.seconds.map((value) => value / total)
}
