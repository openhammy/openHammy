// The heart rate read over the ride so far, for the line drawn over the ride's profile strip. Ported
// from the Swift HeartRateTrace.
//
// It is kept in memory from the live readings, the ones the heart-rate tile shows, so it is there
// whether or not the rider consents to saving heart rate with the ride (the ride records it only with
// that consent). It is never written down.
//
// Each point remembers where on the profile it was read, as a step and the seconds into that step, not
// as workout seconds: the strip lays its steps end to end and a skip or a +1:00 changes that layout, so
// the line is mapped through the layout as it stands, each step scaled by its latest duration the way
// the playhead is, and always ends under the playhead.

import { maximumSampleSpacing } from './energy'
import type { RuntimeState } from './runtime'

/** One reading: where the workout clock was, the flat step being ridden and the seconds into it. */
export interface HeartRatePoint {
  /** The workout clock when read, in seconds, excluding paused time. */
  readonly elapsed: number
  readonly stepIndex: number
  readonly stepElapsed: number
  readonly bpm: number
}

/** A reading on the strip: seconds along the profile as laid out, and the beats per minute. */
export interface PlottedHeartRate {
  readonly position: number
  readonly bpm: number
}

/** The steps the strip draws, by flat index, and the same steps laid end to end (the ride board's `Shown`). */
export interface StripLayout {
  readonly indices: readonly number[]
  readonly laidOut: readonly { readonly startSeconds: number; readonly seconds: number }[]
}

/**
 * Where the line is drawn in the strip's height: fixed guides at 120 and 160 bpm, over a range that is
 * 100...180 bpm and only grows, in steps of 20, when the ride reads outside it. A fixed range keeps the
 * line comparable from one ride to the next and the guides where the rider expects them; growing it
 * means a hard effort or a low start is never clipped.
 */
export class HeartRateScale {
  static readonly guides: readonly number[] = [120, 160]
  static readonly step = 20
  readonly lower: number
  readonly upper: number

  constructor(lower = 100, upper = 180) {
    this.lower = lower
    this.upper = upper
  }

  /** The scale that holds `minimum...maximum` (the default one without readings). */
  static holding(minimum: number | undefined, maximum: number | undefined): HeartRateScale {
    const defaults = new HeartRateScale()
    const lower = minimum === undefined ? defaults.lower : Math.min(defaults.lower, Math.floor(minimum / HeartRateScale.step) * HeartRateScale.step)
    const upper = maximum === undefined ? defaults.upper : Math.max(defaults.upper, Math.ceil(maximum / HeartRateScale.step) * HeartRateScale.step)
    return new HeartRateScale(lower, upper)
  }

  /** Where `bpm` sits, 0 at the bottom and 1 at the top. */
  fraction(bpm: number): number {
    return Math.min(1, Math.max(0, (bpm - this.lower) / (this.upper - this.lower)))
  }
}

/** What a heart rate can be and still be a reading; anything else is a gap. */
const plausible = { min: 20, max: 250 } as const

export class HeartRateTrace {
  /** Every reading so far, in order. */
  readonly points: HeartRatePoint[] = []
  minimum: number | undefined
  maximum: number | undefined
  private sum = 0
  private readonly stepDurations = new Map<number, number>()

  /** Whether any second of the ride has carried a heart rate. */
  get hasReadings(): boolean {
    return this.points.length > 0
  }

  get count(): number {
    return this.points.length
  }

  /** The mean of the readings, the same figure the saved ride's average heart rate is. */
  get average(): number | undefined {
    return this.points.length === 0 ? undefined : this.sum / this.points.length
  }

  get scale(): HeartRateScale {
    return HeartRateScale.holding(this.minimum, this.maximum)
  }

  /**
   * Takes the next 1 Hz reading (absent, or an implausible one, is a second with none) at `state`.
   * Seconds that do not advance the workout clock were taken while paused and add nothing, and neither
   * does one with no step under it, such as the instant the workout completes. Every second still notes
   * the step's duration, so a +1:00 rescales the step's earlier readings.
   */
  add(heartRate: number | null | undefined, state: RuntimeState): void {
    const { stepIndex, stepDurationSeconds: duration } = state
    if (stepIndex === null || duration === null || !(duration > 0)) return
    this.stepDurations.set(stepIndex, duration)
    if (heartRate === null || heartRate === undefined || !(heartRate >= plausible.min && heartRate <= plausible.max) || !Number.isFinite(state.elapsedSeconds)) return
    const last = this.points.at(-1)
    if (last !== undefined && state.elapsedSeconds <= last.elapsed) return
    this.points.push({ elapsed: state.elapsedSeconds, stepIndex, stepElapsed: Math.max(0, state.stepElapsedSeconds), bpm: heartRate })
    this.sum += heartRate
    this.minimum = Math.min(this.minimum ?? heartRate, heartRate)
    this.maximum = Math.max(this.maximum ?? heartRate, heartRate)
  }

  /**
   * The reading to name as the current one at workout time `elapsed`: the last, unless it is older than a
   * sample gap (the strap dropped out, and the old number is not "now").
   */
  current(elapsed: number): number | undefined {
    const last = this.points.at(-1)
    return last !== undefined && elapsed - last.elapsed <= maximumSampleSpacing ? last.bpm : undefined
  }

  /**
   * The readings laid on the strip's steps, as runs of connected points. A run ends where the readings
   * did: a spacing beyond `maximumSampleSpacing` (a dropout, or the app suspended) is a gap, never joined
   * across, and a reading from a step the strip does not draw (the open-ended test shows only some) ends
   * the run too.
   */
  runs(shown: StripLayout): PlottedHeartRate[][] {
    const runs: PlottedHeartRate[][] = []
    let run: PlottedHeartRate[] = []
    let previous: number | undefined
    for (const point of this.points) {
      const drawn = shown.indices.indexOf(point.stepIndex)
      if (drawn < 0) {
        if (run.length > 0) runs.push(run)
        run = []
        previous = undefined
        continue
      }
      if (previous !== undefined && point.elapsed - previous > maximumSampleSpacing) {
        if (run.length > 0) runs.push(run)
        run = []
      }
      const step = shown.laidOut[drawn]!
      const duration = this.stepDurations.get(point.stepIndex)
      const fraction = duration === undefined ? 0 : Math.min(1, point.stepElapsed / duration)
      run.push({ position: step.startSeconds + step.seconds * fraction, bpm: point.bpm })
      previous = point.elapsed
    }
    if (run.length > 0) runs.push(run)
    return runs
  }
}
