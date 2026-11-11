// Reading a finished ride's samples for the AI connection: the ride cut into short bins, and the best
// average power over a span of time (the points of a power curve). Both use the ride page's time model
// (`timeline` in rideChart.ts): workout time excludes paused time, a sample covers the seconds since the
// one before, and a gap longer than `maximumSampleSpacing` is ridden time with no reading. A bin or a
// window without a reading has none, never 0 W.

import { type ChartSample, type Span, timeline } from './rideChart'

/** The readings of a sample that the analysis reads. A stored `RideSample` has them all. */
export interface AnalysisSample extends ChartSample {
  readonly cadence: number | null
}

/** The bin lengths a call may ask for, in seconds. */
export const analysisBinSeconds: readonly number[] = [5, 15, 30]
/** The most bins one call returns. */
export const maximumAnalysisBins = 2000

export interface AnalysisBin {
  /** Workout seconds at the bin's start. */
  readonly time: number
  /** Means of the readings recorded in the bin, each null when the bin recorded none. */
  readonly power: number | null
  readonly targetPower: number | null
  readonly cadence: number | null
  readonly heartRate: number | null
}

export interface AnalysisBins {
  readonly bins: AnalysisBin[]
  /** The ride's length in workout seconds. */
  readonly end: number
  /** Where the next call starts to get the rest, or null when this call reached the end. */
  readonly nextStart: number | null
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

/** The spans of the ride's cadence, which line up one to one with the spans of its power (both depend on the clock alone). */
function cadenceSpans(samples: readonly AnalysisSample[]): Span[] {
  return timeline(samples.map((sample) => ({ power: sample.cadence, targetPower: null, heartRate: null, elapsed: sample.elapsed })))
}

/** The ride's length in workout seconds: where its last span ends. */
export function analysisEnd(samples: readonly ChartSample[]): number {
  return timeline(samples).at(-1)?.end ?? 0
}

/**
 * The ride in bins of `binSeconds` from `startSeconds`, at most `maximum` of them. `heartRate: false` leaves
 * heart rate out of every bin (a rider who does not share it). A bin without a reading has none.
 */
export function downsample(
  samples: readonly AnalysisSample[],
  options: { binSeconds: number; startSeconds?: number; maximum?: number; heartRate: boolean },
): AnalysisBins {
  const { binSeconds, heartRate } = options
  if (!analysisBinSeconds.includes(binSeconds)) throw new RangeError('binSeconds must be 5, 15 or 30')
  const maximum = Math.min(options.maximum ?? maximumAnalysisBins, maximumAnalysisBins)
  const startSeconds = Math.max(0, Math.floor((options.startSeconds ?? 0) / binSeconds) * binSeconds)
  const spans = timeline(samples)
  const cadences = cadenceSpans(samples)
  const end = spans.at(-1)?.end ?? 0
  if (!(end > startSeconds)) return { bins: [], end, nextStart: null }
  const count = Math.min(maximum, Math.ceil((end - startSeconds) / binSeconds))
  const bins: AnalysisBin[] = []
  let first = 0
  for (let index = 0; index < count; index += 1) {
    const start = startSeconds + index * binSeconds
    const stop = start + binSeconds
    while (first < spans.length && spans[first]!.end <= start) first += 1
    const power = new Mean()
    const target = new Mean()
    const cadence = new Mean()
    const beats = new Mean()
    for (let cursor = first; cursor < spans.length && spans[cursor]!.start < stop; cursor += 1) {
      const span = spans[cursor]!
      const seconds = Math.min(stop, span.end) - Math.max(start, span.start)
      if (!(seconds > 0)) continue
      if (span.power !== null) power.add(span.power, seconds)
      if (span.target !== null) target.add(span.target, seconds)
      const pedalling = cadences[cursor]?.power ?? null
      if (pedalling !== null) cadence.add(pedalling, seconds)
      if (heartRate && span.heartRate !== null) beats.add(span.heartRate, seconds)
    }
    bins.push({ time: start, power: power.value, targetPower: target.value, cadence: cadence.value, heartRate: beats.value })
  }
  const reached = startSeconds + count * binSeconds
  return { bins, end, nextStart: reached < end ? reached : null }
}

// MARK: Best average power

/** The spans a window must cover with readings to count: a window with more than one tenth missing is not a best effort. */
export const minimumWindowCoverage = 0.9

/** The best-effort lengths of a power curve, in seconds: 5 s, 1, 5, 20 and 60 minutes. */
export const powerCurveSeconds: readonly number[] = [5, 60, 300, 1200, 3600]

export interface BestAverage {
  readonly seconds: number
  /** The best average power over a window of this length, in watts; null when the ride had no such window. */
  readonly watts: number | null
  /** Workout seconds at the window's start; null when `watts` is. */
  readonly startSeconds: number | null
}

/**
 * The best average power over each length in `lengths`. A window slides one second at a time over the ride's
 * workout time; it counts only if readings cover at least `minimumWindowCoverage` of it, and its average is
 * over those readings. The first window wins a tie.
 */
export function bestAverages(samples: readonly ChartSample[], lengths: readonly number[] = powerCurveSeconds): BestAverage[] {
  const spans = timeline(samples)
  const end = Math.ceil(spans.at(-1)?.end ?? 0)
  // Per whole second of workout time: the watts-seconds and the seconds with a reading.
  const sum = new Float64Array(end + 1)
  const covered = new Float64Array(end + 1)
  for (const span of spans) {
    if (span.power === null) continue
    for (let second = Math.floor(span.start); second < span.end; second += 1) {
      const seconds = Math.min(second + 1, span.end) - Math.max(second, span.start)
      if (seconds <= 0) continue
      sum[second]! += span.power * seconds
      covered[second]! += seconds
    }
  }
  // Prefix sums, so any window is two subtractions.
  const sumUpTo = new Float64Array(end + 2)
  const coveredUpTo = new Float64Array(end + 2)
  for (let second = 0; second <= end; second += 1) {
    sumUpTo[second + 1] = sumUpTo[second]! + sum[second]!
    coveredUpTo[second + 1] = coveredUpTo[second]! + covered[second]!
  }
  return lengths.map((seconds): BestAverage => {
    let best: { watts: number; start: number } | null = null
    for (let start = 0; start + seconds <= end; start += 1) {
      const seen = coveredUpTo[start + seconds]! - coveredUpTo[start]!
      if (seen < seconds * minimumWindowCoverage) continue
      const watts = (sumUpTo[start + seconds]! - sumUpTo[start]!) / seen
      if (best === null || watts > best.watts) best = { watts, start }
    }
    return { seconds, watts: best === null ? null : best.watts, startSeconds: best === null ? null : best.start }
  })
}
