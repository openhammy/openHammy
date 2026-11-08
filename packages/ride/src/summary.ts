// What a saved ride says about itself, worked out on read from its journal and the FTP stored on
// the ride: the summary figures (NP, IF, TSS, work, calories, heart rate and cadence), how each
// workout step went, the Completion screen's ring, bins, gaps and intensity, and the time in each
// power zone. Ported from the Swift RideRecord's derived figures, RideSummaryMetrics,
// RideIntervalResults, RideCompletion and TimeInZone. The energy is `RideEnergy` (energy.ts); the
// 20 s bins and the zone seconds are the domain's (`@openhammy/domain/rideChart`), which the web
// client draws from too.
//
// Only recorded readings are used. A missing reading is never filled in, interpolated or
// estimated; a figure the recording cannot support is `unavailable` with a reason, or undefined.
//
// Time model: a sample's `elapsed` is workout time and already excludes paused time. Each sample
// after the first covers the seconds since the previous one and carries that sample's reading, so
// a gapless 1 Hz ride of N seconds has N covered seconds. Samples that do not advance `elapsed`
// were taken while paused and are left out of every figure. A spacing above
// `maximumSampleSpacing` (for example while the app was suspended) is ridden time without a power
// reading, so it lowers coverage instead of being filled with the next reading.

import { defaultTolerance, type FlattenedWorkout, type FlatStep, targetEnds } from '@openhammy/domain/workout'
import { openEndedTestId } from '@openhammy/domain/planWeek'
import { type ChartSample, type PlanPiece, type TimeInZone, bins as chartBins, timeInZone, timeline as chartTimeline } from '@openhammy/domain/rideChart'
import { RideEnergy, maximumSampleSpacing } from './energy'
import type { RideContext, RideEventEntry, RideEventKind, RideSampleEntry } from './recorder'

// MARK: The ride

/** The journal header's context; a journal written before the tolerance was recorded has none. */
export type RideRecordContext = Omit<RideContext, 'tolerance'> & { readonly tolerance?: number }

/** One saved ride as the summary reads it (`RideRecord`): the journal's header, samples and events. */
export interface RideRecord {
  /** The ride's UUID. */
  readonly id: string
  readonly startedAt: Date
  /** The real, ride-time FTP; null only for a test ridden without one. */
  readonly ftpWatts: number | null
  /** Absent in journals written before it existed. */
  readonly context?: RideRecordContext | undefined
  readonly samples: readonly RideSampleEntry[]
  readonly events: readonly RideEventEntry[]
}

/** Workout time covered by recorded samples, or undefined when no sample carried it. */
export function recordedSecondsOf(ride: Pick<RideRecord, 'samples'>): number | undefined {
  let latest: number | undefined
  for (const sample of ride.samples) {
    if (sample.elapsed !== undefined && (latest === undefined || sample.elapsed > latest)) latest = sample.elapsed
  }
  return latest
}

/** The latest workout second any event carries. */
function latestEventElapsed(events: readonly RideEventEntry[]): number | undefined {
  let latest: number | undefined
  for (const event of events) {
    if (event.elapsed !== undefined && (latest === undefined || event.elapsed > latest)) latest = event.elapsed
  }
  return latest
}

/** The ride's end in workout seconds: the last sample's clock or the last event's, whichever is later. */
function endOf(ride: RideRecord): number {
  return Math.max(recordedSecondsOf(ride) ?? 0, latestEventElapsed(ride.events) ?? 0)
}

export type RideEnding = 'completed' | 'endedEarly' | 'interrupted'

/** A ride with neither a completion nor an end event was closed by launch recovery. */
export function endingOf(ride: Pick<RideRecord, 'events'>): RideEnding {
  if (ride.events.some((event) => event.kind === 'workoutCompleted')) return 'completed'
  if (ride.events.some((event) => event.kind === 'ended')) return 'endedEarly'
  return 'interrupted'
}

/** The workout step an event names: a whole number from 0. */
export function stepIndex(value: number): number | undefined {
  if (!Number.isFinite(value) || value < 0 || value >= 2 ** 63 || Math.floor(value) !== value) return undefined
  return value
}

const stepOf = (event: RideEventEntry): number | undefined => (event.value === undefined ? undefined : stepIndex(event.value))

export type BlockStatus = 'completed' | 'skipped' | 'partial'

export interface RideBlock {
  readonly index: number
  readonly elapsedSeconds: number
  readonly status: BlockStatus
}

/**
 * Only transitions actually recorded by the runtime become blocks; an authored workout profile
 * alone cannot establish that an interval was ridden.
 */
export function rideBlocks(ride: RideRecord): RideBlock[] {
  const blocks: RideBlock[] = []
  let active: { index: number; start: number } | undefined
  let skippedIndex: number | undefined
  for (const event of ride.events) {
    switch (event.kind) {
      case 'stepEntered': {
        const index = stepOf(event)
        if (index !== undefined && event.elapsed !== undefined) active = { index, start: event.elapsed }
        break
      }
      case 'stepSkipped':
        skippedIndex = stepOf(event) ?? active?.index
        break
      case 'stepExited': {
        const index = stepOf(event)
        if (index === undefined || event.elapsed === undefined || active === undefined || active.index !== index || !(event.elapsed >= active.start)) break
        blocks.push({ index, elapsedSeconds: event.elapsed - active.start, status: skippedIndex === index ? 'skipped' : 'completed' })
        active = undefined
        skippedIndex = undefined
        break
      }
      default:
        break
    }
  }
  if (active !== undefined) {
    const observed = Math.max(recordedSecondsOf(ride) ?? active.start, latestEventElapsed(ride.events) ?? active.start)
    blocks.push({ index: active.index, elapsedSeconds: Math.max(0, observed - active.start), status: 'partial' })
  }
  return blocks
}

// MARK: Summary metrics

export type UnavailableReason = 'noPower' | 'incompletePower' | 'tooShort' | 'noFTP'

/** What a rider reads for a figure that is unavailable (`UnavailableReason.text`). */
export function unavailableText(reason: UnavailableReason): string {
  switch (reason) {
    case 'noPower':
      return 'No power data'
    case 'incompletePower':
      return 'Incomplete power data'
    case 'tooShort':
      return 'Ride under 1 min'
    case 'noFTP':
      return 'No FTP on this ride'
  }
}

/** A load figure: a value, or why there is none. */
export type Figure = { readonly value: number } | { readonly unavailable: UnavailableReason }

/** The figure's value, or undefined when it is unavailable. */
export const figureValue = (figure: Figure): number | undefined => ('value' in figure ? figure.value : undefined)

/** One sample's span of workout time; `power` is undefined where the spacing was too long to trust. */
export interface Interval {
  readonly end: number
  readonly seconds: number
  readonly power: number | undefined
  /** The target in force at the span's start (the last one recorded at or before it), if any. */
  readonly target: number | undefined
  /** The target recorded with the sample, in force after a step boundary inside the span. */
  readonly endTarget: number | undefined
}

/** The samples a ride was ridden with, and the spans of workout time they cover. */
export class Timeline {
  /**
   * Samples taken while riding. Paused repeats of the workout clock are excluded; a sample
   * without a workout clock (older journals) cannot be placed in time and is kept as ridden.
   */
  readonly ridden: RideSampleEntry[] = []
  readonly intervals: Interval[] = []

  constructor(samples: readonly RideSampleEntry[]) {
    let previous: number | undefined
    let target: number | undefined
    for (const sample of samples) {
      if (sample.elapsed === undefined) {
        this.ridden.push(sample)
        continue
      }
      const { elapsed } = sample
      if (previous !== undefined) {
        const seconds = elapsed - previous
        if (!(seconds > 0)) {
          target = sample.targetPower ?? target
          continue
        }
        this.intervals.push({
          end: elapsed,
          seconds,
          power: seconds <= maximumSampleSpacing ? sample.power : undefined,
          target,
          endTarget: sample.targetPower,
        })
      }
      previous = elapsed
      target = sample.targetPower ?? target
      this.ridden.push(sample)
    }
  }

  get duration(): number {
    return this.intervals.reduce((total, interval) => total + interval.seconds, 0)
  }
}

function mean(readings: readonly number[]): number | undefined {
  if (readings.length === 0) return undefined
  let result = 0
  readings.forEach((reading, index) => {
    result += (reading - result) / (index + 1)
  })
  return result
}

function maximum(readings: readonly number[]): number | undefined {
  let result: number | undefined
  for (const reading of readings) if (result === undefined || reading > result) result = reading
  return result
}

const defined = (values: readonly (number | undefined)[]): number[] => values.filter((value): value is number => value !== undefined)

/**
 * Mean of the fourth powers of the 30 s rolling average power, fourth-rooted. Each window averages
 * the readings recorded in it, so a missing reading is skipped, not counted as 0 W.
 */
export function normalizedPowerOf(intervals: readonly Pick<Interval, 'end' | 'seconds' | 'power'>[]): number | undefined {
  const first = intervals[0]
  if (first === undefined) return undefined
  const start = first.end - first.seconds
  let total = 0
  let count = 0
  for (const [index, interval] of intervals.entries()) {
    if (!(interval.end - start >= RideSummaryMetrics.normalizationWindow - 1e-9)) continue
    let energy = 0
    let seconds = 0
    for (let earlier = index; earlier >= 0; earlier -= 1) {
      const candidate = intervals[earlier] as Pick<Interval, 'end' | 'seconds' | 'power'>
      if (!(candidate.end > interval.end - RideSummaryMetrics.normalizationWindow + 1e-9)) break
      if (candidate.power !== undefined) {
        energy += candidate.power * candidate.seconds
        seconds += candidate.seconds
      }
    }
    if (!(seconds > 0)) continue
    total += Math.pow(energy / seconds, 4)
    count += 1
  }
  return count > 0 ? Math.pow(total / count, 0.25) : undefined
}

/**
 * The summary of one saved ride, computed from its recorded samples and the FTP stored on the ride
 * (never the rider's current FTP, so later FTP changes never rescale old rides). A ride without an
 * FTP (the Ramp Test ridden before one was entered) has NP but no IF or TSS.
 */
export class RideSummaryMetrics {
  /** Share of the ride's seconds that must carry a power reading for load figures and work. */
  static readonly minimumPowerCoverage = 0.95
  /** Shortest ride that gets NP, IF and TSS. */
  static readonly minimumLoadSeconds = 60
  /** The standard normalised-power rolling window. */
  static readonly normalizationWindow = 30
  /** The longest spacing between samples that still counts as the 1 Hz stream. */
  static readonly maximumSampleSpacing = maximumSampleSpacing

  /** Moving duration: workout time with paused time excluded. */
  readonly duration: number
  /** Share of `duration` that carries a power reading; undefined when no time was recorded. */
  readonly powerCoverage: number | undefined
  /** The FTP stored on the ride; null for a ride without one. */
  readonly ftpWatts: number | null
  readonly averagePower: number | undefined
  readonly normalizedPower: Figure
  readonly intensityFactor: Figure
  readonly trainingStressScore: Figure
  readonly workKilojoules: Figure
  /**
   * The energy spent, in kilocalories, from the power recorded (`RideEnergy`); undefined when the
   * ride recorded none. Unlike `workKilojoules` it needs no near-complete power coverage: a
   * second without a reading counts as nothing, so it is a lower bound, never an estimate.
   */
  readonly kilocalories: number | undefined
  readonly averageHeartRate: number | undefined
  readonly maximumHeartRate: number | undefined
  readonly averageCadence: number | undefined
  readonly maximumCadence: number | undefined

  constructor(ride: Pick<RideRecord, 'ftpWatts' | 'samples'>) {
    this.ftpWatts = ride.ftpWatts
    const timeline = new Timeline(ride.samples)
    const { duration } = timeline
    this.duration = duration
    const covered = timeline.intervals.reduce((total, interval) => total + (interval.power === undefined ? 0 : interval.seconds), 0)
    this.powerCoverage = duration > 0 ? covered / duration : undefined

    this.kilocalories = RideEnergy.fromSamples(ride.samples).kilocalories
    const power = defined(timeline.ridden.map((sample) => sample.power))
    const heartRate = defined(timeline.ridden.map((sample) => sample.heartRate))
    const cadence = defined(timeline.ridden.map((sample) => sample.cadence))
    this.averagePower = mean(power)
    this.averageHeartRate = mean(heartRate)
    this.maximumHeartRate = maximum(heartRate)
    this.averageCadence = mean(cadence)
    this.maximumCadence = maximum(cadence)

    const coverageGap: UnavailableReason | undefined =
      power.length === 0
        ? 'noPower'
        : duration <= 0
          ? 'tooShort'
          : covered < RideSummaryMetrics.minimumPowerCoverage * duration - 1e-9
            ? 'incompletePower'
            : undefined
    const loadGap = coverageGap ?? (duration < RideSummaryMetrics.minimumLoadSeconds - 1e-9 ? 'tooShort' : undefined)

    if (coverageGap !== undefined) {
      this.workKilojoules = { unavailable: coverageGap }
    } else {
      this.workKilojoules = { value: timeline.intervals.reduce((total, interval) => total + (interval.power ?? 0) * interval.seconds, 0) / 1_000 }
    }
    const normalized = loadGap === undefined ? normalizedPowerOf(timeline.intervals) : undefined
    if (loadGap !== undefined) {
      this.normalizedPower = { unavailable: loadGap }
      this.intensityFactor = { unavailable: loadGap }
      this.trainingStressScore = { unavailable: loadGap }
    } else if (normalized !== undefined) {
      this.normalizedPower = { value: normalized }
      const ftp = ride.ftpWatts
      if (ftp !== null) {
        const intensity = normalized / ftp
        this.intensityFactor = { value: intensity }
        this.trainingStressScore = { value: ((duration * normalized * intensity) / (ftp * 3_600)) * 100 }
      } else {
        this.intensityFactor = { unavailable: 'noFTP' }
        this.trainingStressScore = { unavailable: 'noFTP' }
      }
    } else {
      this.normalizedPower = { unavailable: 'incompletePower' }
      this.intensityFactor = { unavailable: 'incompletePower' }
      this.trainingStressScore = { unavailable: 'incompletePower' }
    }
  }
}

// MARK: Time in zone

const chartSamples = (samples: readonly RideSampleEntry[]): ChartSample[] =>
  samples.map((sample) => ({
    power: sample.power ?? null,
    targetPower: sample.targetPower ?? null,
    heartRate: sample.heartRate ?? null,
    elapsed: sample.elapsed ?? null,
  }))

/**
 * How much of one saved ride's recorded power fell in each of the seven power zones, at the FTP
 * stored on the ride (never the rider's current FTP). The time model is the summary's; the zones
 * are the domain's (`timeInZone`), so the client and this agree. Use `zoneShares` for the shares.
 */
export function rideTimeInZone(ride: Pick<RideRecord, 'ftpWatts' | 'samples'>): TimeInZone {
  return timeInZone(chartSamples(ride.samples), ride.ftpWatts)
}

// MARK: Interval results

export interface StepResult {
  /** The workout's step index, as recorded by the runtime. */
  readonly index: number
  /** `skipped` when the rider skipped it, `partial` when the ride ended during it. */
  readonly status: BlockStatus
  readonly startSeconds: number
  readonly endSeconds: number
  /** Seconds added by extensions; already part of the duration. */
  readonly extendedSeconds: number
  /** The target at the start and the end of the step; they differ for a ramp. */
  readonly targetStartWatts: number | undefined
  readonly targetEndWatts: number | undefined
  /** Seconds with a recorded power reading. */
  readonly recordedPowerSeconds: number
  readonly averagePower: number | undefined
  /** Only for a step with at least `minimumNormalizedSeconds` of recorded power. */
  readonly normalizedPower: number | undefined
  /** Share (0...1) of the step's recorded power seconds within the tolerance band around the recorded target, with released seconds left out of the denominator. */
  readonly timeInBand: number | undefined
  /** Seconds ERG was released during the step; undefined on a ride with no ERG events (read-only). */
  readonly releasedSeconds: number | undefined
}

export const stepDuration = (step: StepResult): number => step.endSeconds - step.startSeconds
export const stepIsExtended = (step: StepResult): boolean => step.extendedSeconds > 0
/** A ramp or a mid-step intensity change: the target moved by at least 1 W. */
export function stepTargetMoves(step: StepResult): boolean {
  if (step.targetStartWatts === undefined || step.targetEndWatts === undefined) return false
  return Math.abs(step.targetEndWatts - step.targetStartWatts) >= 1
}

export type SpanKind = 'ergReleased' | 'sensorDropout'

/** A stretch of workout time during which ERG was released or the trainer was disconnected. */
export interface SpanResult {
  readonly kind: SpanKind
  readonly startSeconds: number
  readonly endSeconds: number
  /** Never closed by a re-engage or reconnect; it runs to the end of the recording. */
  readonly isOpen: boolean
}

export const spanDuration = (span: SpanResult): number => span.endSeconds - span.startSeconds

const ergKinds: ReadonlySet<RideEventKind> = new Set<RideEventKind>(['ergReleased', 'ergResumed', 'spinningUp', 'heldOff', 'ergHeldOff', 'manualErgResume'])

interface Segment {
  readonly index: number
  readonly status: BlockStatus
  readonly start: number
  readonly end: number
  readonly extended: number
  readonly startBias: number
  readonly endBias: number
}

const overlap = (a: number, b: number, c: number, d: number): number => Math.max(0, Math.min(b, d) - Math.max(a, c))

/** Only steps the runtime recorded entering become rows, as in `rideBlocks`. */
function segmentsOf(events: readonly RideEventEntry[], end: number): Segment[] {
  const segments: Segment[] = []
  let active: { index: number; start: number; extended: number; bias: number } | undefined
  let skippedIndex: number | undefined
  let bias = 1
  for (const event of events) {
    switch (event.kind) {
      case 'biasChanged':
        if (event.value !== undefined && Number.isFinite(event.value) && event.value > 0) bias = event.value
        break
      case 'stepEntered': {
        const index = stepOf(event)
        if (index !== undefined && event.elapsed !== undefined) active = { index, start: event.elapsed, extended: 0, bias }
        break
      }
      case 'stepSkipped':
        skippedIndex = stepOf(event) ?? active?.index
        break
      case 'stepExtended':
      case 'intervalExtended':
        if (event.value !== undefined && active !== undefined) active.extended += event.value
        break
      case 'stepExited': {
        const index = stepOf(event)
        if (index === undefined || event.elapsed === undefined || active === undefined || active.index !== index || !(event.elapsed >= active.start)) break
        segments.push({
          index,
          status: skippedIndex === index ? 'skipped' : 'completed',
          start: active.start,
          end: event.elapsed,
          extended: active.extended,
          startBias: active.bias,
          endBias: bias,
        })
        active = undefined
        skippedIndex = undefined
        break
      }
      default:
        break
    }
  }
  if (active !== undefined) {
    segments.push({
      index: active.index,
      status: 'partial',
      start: active.start,
      end: Math.max(active.start, end),
      extended: active.extended,
      startBias: active.bias,
      endBias: bias,
    })
  }
  return segments
}

/**
 * Release runs from `ergReleased` (or `ergHeldOff`, or the legacy `heldOff`) to the next
 * `ergResumed`, including the spin-up between them, or to the free effort's release (or failed
 * release), after which the trainer is deliberately out of ERG. A dropout runs to the next
 * `reconnect`. A second start inside an open span does not begin another; events without a
 * workout clock cannot be placed. ERG let go at the second of a pause, completion or end is
 * stopping, not a release, and a span without duration is not shown.
 */
function spansOf(events: readonly RideEventEntry[], end: number): SpanResult[] {
  const stops = new Set(events.filter((event) => event.kind === 'paused' || event.kind === 'workoutCompleted' || event.kind === 'ended').flatMap((event) => (event.elapsed === undefined ? [] : [event.elapsed])))
  const spans: SpanResult[] = []
  let openRelease: number | undefined
  let openDropout: number | undefined
  const close = (kind: SpanKind, start: number, stop: number | undefined): void => {
    spans.push({ kind, startSeconds: start, endSeconds: Math.max(start, stop ?? end), isOpen: stop === undefined })
  }
  for (const event of events) {
    const { elapsed } = event
    if (elapsed === undefined) continue
    switch (event.kind) {
      case 'ergReleased':
      case 'heldOff':
      case 'ergHeldOff':
        if (openRelease === undefined && !stops.has(elapsed)) openRelease = elapsed
        break
      case 'ergResumed':
      case 'freeEffortReleased':
      case 'freeEffortReleaseFailed':
        if (openRelease !== undefined) close('ergReleased', openRelease, elapsed)
        openRelease = undefined
        break
      case 'dropout':
        if (openDropout === undefined) openDropout = elapsed
        break
      case 'reconnect':
        if (openDropout !== undefined) close('sensorDropout', openDropout, elapsed)
        openDropout = undefined
        break
      default:
        break
    }
  }
  if (openRelease !== undefined) close('ergReleased', openRelease, undefined)
  if (openDropout !== undefined) close('sensorDropout', openDropout, undefined)
  return spans.filter((span) => spanDuration(span) > 0).sort((a, b) => a.startSeconds - b.startSeconds || a.endSeconds - b.endSeconds)
}

/**
 * The step's planned endpoints, or undefined when the planned workout has no such step or the
 * target recorded at the step's start is not its planned start (a changed workout), or the ride
 * has no FTP to scale relative targets with. The first recorded target may be up to one sample
 * spacing into a ramp, so the check allows that much movement.
 */
function plannedTargets(
  segment: Segment,
  workout: FlattenedWorkout,
  ftpWatts: number | null,
  recordedStart: number | undefined,
): { start: number; end: number } | undefined {
  const step = workout.steps[segment.index]
  if (step === undefined) return undefined
  const scale = workout.mode === 'relative' ? ftpWatts : 1
  if (scale === null) return undefined
  const [from, to] = targetEnds(step)
  const start = from * scale * segment.startBias
  const slope = (Math.abs(to - from) * scale * segment.startBias) / step.seconds
  if (recordedStart !== undefined && Math.abs(recordedStart - start) > 1 + slope * maximumSampleSpacing) return undefined
  return { start, end: to * scale * segment.endBias }
}

function stepResult(
  segment: Segment,
  intervals: readonly Interval[],
  released: readonly SpanResult[],
  controlled: boolean,
  tolerance: number,
  workout: FlattenedWorkout | undefined,
  ftpWatts: number | null,
): StepResult {
  const clipped: Interval[] = []
  let inBand = 0
  let eligible = 0
  for (const interval of intervals) {
    const start = interval.end - interval.seconds
    const seconds = overlap(start, interval.end, segment.start, segment.end)
    if (!(seconds > 1e-9)) continue
    const stop = Math.min(interval.end, segment.end)
    const target = segment.start > start ? interval.endTarget : interval.target
    clipped.push({ end: stop, seconds, power: interval.power, target, endTarget: undefined })
    if (interval.power === undefined || target === undefined) continue
    const free = Math.max(0, seconds - released.reduce((total, span) => total + overlap(stop - seconds, stop, span.startSeconds, span.endSeconds), 0))
    eligible += free
    if (interval.power >= target * (1 - tolerance) - 1e-9 && interval.power <= target * (1 + tolerance) + 1e-9) inBand += free
  }
  const powered = clipped.filter((interval) => interval.power !== undefined)
  const recorded = powered.reduce((total, interval) => total + interval.seconds, 0)
  const targets = defined(clipped.map((interval) => interval.target))
  const planned = workout === undefined ? undefined : plannedTargets(segment, workout, ftpWatts, targets[0])
  return {
    index: segment.index,
    status: segment.status,
    startSeconds: segment.start,
    endSeconds: segment.end,
    extendedSeconds: segment.extended,
    targetStartWatts: planned?.start ?? targets[0],
    targetEndWatts: planned?.end ?? targets.at(-1),
    recordedPowerSeconds: recorded,
    averagePower: recorded > 0 ? powered.reduce((total, interval) => total + (interval.power ?? 0) * interval.seconds, 0) / recorded : undefined,
    normalizedPower: recorded >= RideIntervalResults.minimumNormalizedSeconds - 1e-9 ? normalizedPowerOf(clipped) : undefined,
    timeInBand: eligible > 0 ? inBand / eligible : undefined,
    releasedSeconds: controlled ? released.reduce((total, span) => total + overlap(segment.start, segment.end, span.startSeconds, span.endSeconds), 0) : undefined,
  }
}

/**
 * How each workout step of one saved ride went, and where ERG was released or a sensor dropped
 * out, computed on read from the journal alone (never stored, so it always agrees with it).
 *
 * A step's target start and end are its planned endpoints, resolved with the ride's FTP and the
 * intensity bias recorded in force at the step's start and end, when the caller supplies the
 * planned workout and its step agrees with the recorded target. Otherwise they fall back to the
 * first and last targets recorded during the step, which for a ramp stops short of its end. Time
 * in band always uses the targets recorded with the ride's own samples.
 */
export class RideIntervalResults {
  /** Shortest recorded power a step needs for a normalised power of its own. */
  static readonly minimumNormalizedSeconds = RideSummaryMetrics.normalizationWindow

  /** The band the rider rode with, or the default for an older ride recorded without it. */
  readonly tolerance: number
  /** One row per executed step, in the order the rider entered them. */
  readonly steps: StepResult[]
  /** Release and dropout spans in start order. */
  readonly spans: SpanResult[]
  /** False for a read-only ride, which never controlled resistance and has no release figures. */
  readonly controlledResistance: boolean

  constructor(ride: RideRecord, planned?: FlattenedWorkout) {
    const tolerance = ride.context?.tolerance ?? defaultTolerance
    this.tolerance = tolerance
    const end = endOf(ride)
    this.spans = spansOf(ride.events, end)
    const controlled = ride.events.some((event) => ergKinds.has(event.kind))
    this.controlledResistance = controlled
    const released = this.spans.filter((span) => span.kind === 'ergReleased')
    const { intervals } = new Timeline(ride.samples)
    this.steps = segmentsOf(ride.events, end).map((segment) => stepResult(segment, intervals, released, controlled, tolerance, planned, ride.ftpWatts))
  }
}

// MARK: Completion

export interface CompletionBin {
  /** Workout seconds at the bin's start. */
  readonly time: number
  /** Mean of the power readings recorded in the bin, or null when there were none. */
  readonly power: number | null
  /** Mean target in force over the bin, or the plan's target after an early end. */
  readonly target: number | null
  /** Mean of the heart rate readings recorded in the bin, or null when there were none. */
  readonly heartRate: number | null
}

export type GapKind =
  /** Ridden time without a power reading. */
  | 'missing'
  /** ERG released the trainer. */
  | 'released'

export interface CompletionGap {
  readonly kind: GapKind
  readonly start: number
  readonly end: number
}

/** The intensity the ride was ridden at, when the rider changed it during the ride. */
export interface CompletionIntensity {
  /** The share of the written targets in force at the end of the ride (0.95 for 95%). */
  readonly atEnd: number
  /** More than one intensity was ridden for some time. */
  readonly changed: boolean
}

/** The target `fraction` (0...1) of the way through the step. */
function targetAt(step: FlatStep, fraction: number): number {
  const [from, to] = targetEnds(step)
  return from + (to - from) * Math.min(Math.max(fraction, 0), 1)
}

/** The step's target integrated over its first `seconds`. */
function workOver(step: FlatStep, seconds: number): number {
  if (!(step.seconds > 0) || !(seconds > 0)) return 0
  const reached = targetAt(step, seconds / step.seconds)
  return ((targetEnds(step)[0] + reached) / 2) * seconds
}

/** The written target at `seconds`, unscaled (a share of FTP or watts); undefined past the end. */
function rawAt(workout: FlattenedWorkout, seconds: number): number | undefined {
  const step = workout.steps.find((candidate) => seconds >= candidate.startSeconds && seconds < candidate.startSeconds + candidate.seconds)
  if (step === undefined) return undefined
  return targetAt(step, (seconds - step.startSeconds) / Math.max(step.seconds, 1e-9))
}

/** The seconds ridden of each planned step, up to its planned length; extensions excluded. */
function plannedSecondsRidden(workout: FlattenedWorkout, ridden: readonly StepResult[]): number[] {
  const done = workout.steps.map(() => 0)
  for (const step of ridden) {
    if (step.index < workout.steps.length) done[step.index] = (done[step.index] ?? 0) + Math.max(0, stepDuration(step) - step.extendedSeconds)
  }
  return workout.steps.map((step, index) => Math.min(step.seconds, done[index] ?? 0))
}

/** The intensity in force at `time`: the last valid change at or before it, or 100%. */
function biasAt(time: number, events: readonly RideEventEntry[]): number {
  let bias = 1
  for (const event of events) {
    if (event.kind !== 'biasChanged') continue
    if (event.elapsed === undefined || !(event.elapsed <= time + 1e-9)) continue
    if (event.value !== undefined && Number.isFinite(event.value) && event.value > 0) bias = event.value
  }
  return bias
}

function intensityOf(events: readonly RideEventEntry[], end: number): CompletionIntensity | undefined {
  const changes: { time: number; value: number }[] = []
  for (const event of events) {
    if (event.kind !== 'biasChanged') continue
    if (event.elapsed === undefined || event.value === undefined || !Number.isFinite(event.value) || !(event.value > 0)) continue
    changes.push({ time: Math.min(Math.max(event.elapsed, 0), end), value: event.value })
  }
  if (changes.length === 0 || !(end > 0)) return undefined
  // The intensities ridden for some time, in order.
  const ridden: number[] = []
  let time = 0
  let value = 1
  for (const change of changes) {
    if (change.time - time > 1e-9) ridden.push(value)
    time = change.time
    value = change.value
  }
  if (end - time > 1e-9) ridden.push(value)
  // Changed and changed back before any time passed: ridden as written.
  const atEnd = ridden.at(-1)
  if (atEnd === undefined || !ridden.some((share) => Math.abs(share - 1) > 1e-9)) return undefined
  return { atEnd, changed: ridden.some((share) => Math.abs(share - atEnd) > 1e-9) }
}

/**
 * Ridden stretches without a power reading, merged when they touch, of at least
 * `RideCompletion.minimumGapSeconds`.
 */
function missingStretches(samples: readonly ChartSample[]): CompletionGap[] {
  const gaps: CompletionGap[] = []
  let open: { start: number; end: number } | undefined
  for (const span of chartTimeline(samples)) {
    if (span.power === null) {
      if (open !== undefined && open.end >= span.start - 1e-9) {
        open = { start: open.start, end: span.end }
      } else {
        if (open !== undefined) gaps.push({ kind: 'missing', start: open.start, end: open.end })
        open = { start: span.start, end: span.end }
      }
    } else if (open !== undefined) {
      gaps.push({ kind: 'missing', start: open.start, end: open.end })
      open = undefined
    }
  }
  if (open !== undefined) gaps.push({ kind: 'missing', start: open.start, end: open.end })
  return gaps.filter((gap) => gap.end - gap.start >= RideCompletion.minimumGapSeconds - 1e-9)
}

/**
 * What the Completion screen shows about one saved ride, computed from its journal and the workout
 * it was ridden from: how much of the plan was ridden, the workout's shape for the completion ring,
 * power, target and heart rate in fixed bins, the gaps in between, and the intensity the ride was
 * ridden at when the rider changed it.
 *
 * Only recorded readings are used. A bin without a power reading has no power, never 0 W; a
 * stretch without power is a gap, never bridged. The one thing drawn that was not recorded is the
 * rest of the plan after a ride ended early, which is the plan's own target, at the ride's FTP and
 * its last intensity.
 */
export class RideCompletion {
  /** The ring's bar count, one per evenly spaced moment of the workout. */
  static readonly ringBars = 60
  /** The chart's bin length. */
  static readonly binSeconds = 20
  /** The shortest stretch without power that is drawn and labelled as a gap. */
  static readonly minimumGapSeconds = 5

  /**
   * Share (0...1) of the plan's work ridden: 1 for a workout ridden to its end, the ridden part of
   * each step's target work over the plan's whole target work otherwise. Undefined without a plan,
   * and for an open-ended test, which has none to measure against.
   */
  readonly planShare: number | undefined
  /**
   * Whether each of the `ringBars` evenly spaced moments of the plan was ridden: its step was
   * ridden past it (extensions excluded), so the bars stop where the ride ended and skip what was
   * skipped. After an early end the last moment is never ridden. Empty without a plan.
   */
  readonly ringRidden: boolean[]
  /** The target at `ringBars` evenly spaced moments of the plan, as shares of FTP; empty without a plan. A fixed-watt workout ridden without an FTP uses its own peak as 100%. */
  readonly ringIntensities: number[]
  /** Fixed `binSeconds` bins from the ride's start to its end, or to the plan's end after an early end. */
  readonly bins: CompletionBin[]
  readonly gaps: CompletionGap[]
  /** Workout seconds when the rider ended the ride early; undefined for a workout ridden to its end. */
  readonly endedAt: number | undefined
  readonly intensity: CompletionIntensity | undefined

  constructor(ride: RideRecord, planned: FlattenedWorkout | undefined) {
    const samples = chartSamples(ride.samples)
    const end = endOf(ride)
    const ending = endingOf(ride)
    const completed = ending === 'completed'
    const endedEarly = ending === 'endedEarly'
    this.endedAt = endedEarly ? end : undefined
    const results = new RideIntervalResults(ride, planned)
    // An open-ended test has no planned length to measure the ride against: its listed steps run
    // to a ceiling no rider reaches, so the share of them ridden or the remainder of them would
    // read as a mostly unridden plan.
    const isOpenEnded = ride.context !== undefined && ride.context.workoutId === openEndedTestId
    const plan = isOpenEnded ? undefined : planned
    this.planShare = plan === undefined ? undefined : completed ? 1 : RideCompletion.planShare(plan, results.steps)
    if (plan === undefined) {
      this.ringRidden = []
    } else {
      const ridden = RideCompletion.ringRidden(plan, results.steps)
      if (endedEarly && ridden.length > 0) ridden[ridden.length - 1] = false
      this.ringRidden = ridden
    }
    this.ringIntensities = plan === undefined ? [] : RideCompletion.ringIntensities(plan, ride.ftpWatts)
    const remainder = this.endedAt === undefined || plan === undefined ? [] : RideCompletion.remainingPlan(plan, results.steps, end, ride.ftpWatts, biasAt(end, ride.events))
    this.bins = chartBins(samples, end, remainder)
    const hasPower = chartTimeline(samples).some((span) => span.power !== null)
    const released: CompletionGap[] = results.spans.filter((span) => span.kind === 'ergReleased').map((span) => ({ kind: 'released', start: span.startSeconds, end: span.endSeconds }))
    this.gaps = [...(hasPower ? missingStretches(samples) : []), ...released].sort((a, b) => a.start - b.start || a.end - b.end)
    this.intensity = intensityOf(ride.events, end)
  }

  // MARK: Plan

  /** The target at `count` evenly spaced moments (each bar's middle) as a share of FTP. */
  static ringIntensities(workout: FlattenedWorkout, ftpWatts: number | null, count: number = RideCompletion.ringBars): number[] {
    if (!(workout.totalSeconds > 0) || !(count > 0)) return []
    let reference: number
    if (workout.mode === 'relative') {
      reference = 1
    } else {
      const peak = workout.steps.reduce((highest, step) => Math.max(highest, ...targetEnds(step)), Number.NEGATIVE_INFINITY)
      reference = ftpWatts !== null && ftpWatts > 0 ? ftpWatts : peak > 0 ? peak : 1
    }
    return Array.from({ length: count }, (_, index) => {
      const time = ((index + 0.5) / count) * workout.totalSeconds
      return (rawAt(workout, time) ?? 0) / reference
    })
  }

  /** Each planned step's target work over the part of it ridden (extensions excluded), over the plan's whole target work. */
  static planShare(workout: FlattenedWorkout, ridden: readonly StepResult[]): number {
    const done = plannedSecondsRidden(workout, ridden)
    let planned = 0
    let work = 0
    workout.steps.forEach((step, index) => {
      planned += workOver(step, step.seconds)
      work += workOver(step, done[index] ?? 0)
    })
    if (!(planned > 0)) {
      // A plan with no target work (all 0%) is measured by its time instead.
      if (!(workout.totalSeconds > 0)) return 0
      return Math.min(1, done.reduce((total, seconds) => total + seconds, 0) / workout.totalSeconds)
    }
    return Math.min(1, Math.max(0, work / planned))
  }

  /** Whether the plan was ridden at `count` evenly spaced moments (each bar's middle): the step holding the moment was ridden at least that far into it, extensions excluded. */
  static ringRidden(workout: FlattenedWorkout, ridden: readonly StepResult[], count: number = RideCompletion.ringBars): boolean[] {
    if (!(workout.totalSeconds > 0) || !(count > 0)) return []
    const done = plannedSecondsRidden(workout, ridden)
    return Array.from({ length: count }, (_, index) => {
      const time = ((index + 0.5) / count) * workout.totalSeconds
      const step = workout.steps.findIndex((candidate) => time >= candidate.startSeconds && time < candidate.startSeconds + candidate.seconds)
      if (step < 0) return false
      return time - (workout.steps[step] as FlatStep).startSeconds < (done[step] ?? 0)
    })
  }

  /**
   * The plan after an early end, from where the ride stopped: the rest of the step it ended in
   * (with the extensions added to it) and every later step, as watts at the ride's FTP and
   * intensity. Empty when the plan can't be placed or its targets need an FTP the ride lacks.
   */
  static remainingPlan(workout: FlattenedWorkout, ridden: readonly StepResult[], end: number, ftpWatts: number | null, bias: number): PlanPiece[] {
    let scale: number
    if (workout.mode === 'relative') {
      if (ftpWatts === null || !(ftpWatts > 0)) return []
      scale = ftpWatts * bias
    } else {
      scale = bias
    }
    const last = ridden.at(-1)
    if (last === undefined || last.index >= workout.steps.length) return []
    const pieces: PlanPiece[] = []
    let time = end
    if (last.status === 'partial') {
      const current = workout.steps[last.index] as FlatStep
      const duration = current.seconds + last.extendedSeconds
      const into = Math.min(duration, Math.max(0, end - last.startSeconds))
      if (duration > into) {
        pieces.push({ start: time, end: time + duration - into, from: targetAt(current, into / duration) * scale, to: targetEnds(current)[1] * scale })
        time += duration - into
      }
    }
    for (const step of workout.steps.slice(last.index + 1)) {
      const [from, to] = targetEnds(step)
      pieces.push({ start: time, end: time + step.seconds, from: from * scale, to: to * scale })
      time += step.seconds
    }
    return pieces
  }
}
