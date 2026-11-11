// The built-in FTP tests and what a ridden one suggests, ported from the Swift `FTPTest`,
// `FTPTestSuggestion`, `FTPTestOutcome`, `FTPTestCalculator` and `FTPSuggestionStore`, with the one
// piece of `FTPProfile` a test ride reads (`readyForRide(workoutID:)`). Each test is a curated workout;
// the result is worked out afterwards from the power recorded on the saved ride, never from the
// workout's targets. Only recorded power readings are used: a missing reading is skipped, never
// counted as 0 W or filled in.
//
// Where a Swift store wrote a file, this one talks to a port (`FtpDecisionStorage`,
// `FtpProfileWriter`), so the web client can keep the answers in the server's `ftp_test_decisions`
// and the entries in `ftp_entries`. Nothing here runs without an explicit call: FTP never changes
// silently.

import { type FtpEntry, FtpProfileError, type FtpProfile, type RideFtp, type Timestamp, dateOf, timestampOf } from '@openhammy/domain'
import { roundHalfAway } from '@openhammy/domain/format'
import {
  type FtpTestKind,
  effortEnd,
  effortStart,
  ftpRampPreviewStepCount,
  ftpRampStartShare,
  ftpRampStepCount,
  ftpRampStepShare,
  riseDescription,
} from '@openhammy/domain/libraryWorkout'
import {
  type FlattenedWorkout,
  type Step,
  type TargetMode,
  flatten,
  makeWorkout,
  ramp,
  repeat,
  steady,
} from '@openhammy/domain/workout'
import { maximumSampleSpacing } from './energy'
import type { RideEventEntry, RideSampleEntry } from './recorder'
import { type RideRecord, RideSummaryMetrics, rideBlocks } from './summary'

// MARK: The tests

/** Between a test's id and the collection slot it was added from. */
const slotSeparator = '@'

/** How many steps past the current one the ride's timeline draws during the ramp. */
const rampLookaheadStepCount = 5

/**
 * The built-in FTP tests. The Ramp Test is the classic one: fixed watts, ending at its 500 W step.
 * The FTP-based Ramp Test scales its steps to the rider's FTP and has no top: the steps keep rising
 * until the rider ends the effort.
 */
export class FtpTest {
  static readonly rampStartWatts = 120
  static readonly rampStepWatts = 20
  static readonly rampStepSeconds = 60
  static readonly rampTopWatts = 500
  static readonly effortSeconds = 1_200

  // The FTP-based ramp, as shares of the rider's FTP. A rider who reaches the failing step has held
  // about 133% of FTP for a minute (the result is 75% of that minute), so starting at 50% and rising
  // 4% a minute puts the failure at roughly 20 minutes of ramp for a 150 W rider and a 350 W rider
  // alike. The steps and the share of FTP at the top are the domain's (`libraryWorkout`).
  static readonly ftpRampWarmUpShare = 0.45
  static readonly ftpRampStartShare = ftpRampStartShare
  static readonly ftpRampStepShare = ftpRampStepShare
  static readonly ftpRampCoolDownShare = 0.4
  static readonly warmUpSeconds = 300
  static readonly coolDownSeconds = 300
  /** The suggested FTP is this share of the best 1-minute power (ramps) or of the 20-minute power. */
  static readonly rampFactor = 0.75
  static readonly twentyMinuteFactor = 0.95
  /** Share of an averaging window that must carry a recorded power reading for a suggestion. */
  static readonly minimumCoverage = RideSummaryMetrics.minimumPowerCoverage
  /**
   * Effort time a trainer that held ERG may spend before its release is confirmed (on entry, or again
   * after losing control) without the result being withheld.
   */
  static readonly releaseAllowanceSeconds = 10
  /** How many of the ramp's first steps a preview of the open-ended test draws. */
  static readonly ftpRampPreviewStepCount = ftpRampPreviewStepCount
  /** How many steps past the current one the ride's timeline draws during the ramp. */
  static readonly rampLookaheadStepCount = rampLookaheadStepCount
  /** Between a test's id and the collection slot it was added from. */
  static readonly slotSeparator = slotSeparator

  static readonly ramp = new FtpTest('ramp')
  static readonly ftpRamp = new FtpTest('ftpRamp')
  static readonly twentyMinute = new FtpTest('twentyMinute')
  static readonly allCases: readonly FtpTest[] = [FtpTest.ramp, FtpTest.ftpRamp, FtpTest.twentyMinute]

  private flat: FlattenedWorkout | undefined

  private constructor(readonly kind: FtpTestKind) {}

  /** The share of FTP the FTP-based ramp's `index`-th one-minute step asks for (0 is the first). */
  static ftpRampStepShareAt(index: number): number {
    return ftpRampStartShare + index * ftpRampStepShare
  }

  /** The test a workout id names: exactly its own id, as a ride records it. */
  static withWorkoutId(workoutId: string): FtpTest | undefined {
    return FtpTest.allCases.find((test) => test.workoutId === workoutId)
  }

  /** The test a Plan entry's workout id names: its own id, or one a collection slot added it under (`workoutIdInSlot`). */
  static withPlannedId(plannedId: string): FtpTest | undefined {
    // Swift's `split(separator:maxSplits: 1)` leaves out an empty first piece.
    const at = plannedId.indexOf(slotSeparator)
    const base = at < 0 ? plannedId : at === 0 ? plannedId.slice(1) : plannedId.slice(0, at)
    return base === '' ? undefined : FtpTest.withWorkoutId(base)
  }

  /** Whether `workoutId` names an open-ended test. */
  static isOpenEnded(workoutId: string): boolean {
    return FtpTest.withWorkoutId(workoutId)?.isOpenEnded === true
  }

  get workoutId(): string {
    switch (this.kind) {
      case 'ramp':
        return 'ftp-test-ramp'
      case 'ftpRamp':
        return 'ftp-test-ramp-ftp'
      case 'twentyMinute':
        return 'ftp-test-20min'
    }
  }

  /**
   * The id of a Plan entry for this test that a collection added from one of its slots: the test's
   * own id, then the slot after an "@". Only the Plan entry carries it, to say which collection it
   * came from; `withPlannedId` reads it back as the test, and the entry is ridden and recorded under
   * the test's own id. A test from Curated keeps the plain id.
   */
  workoutIdInSlot(slot: string): string {
    return `${this.workoutId}${slotSeparator}${slot}`
  }

  get name(): string {
    switch (this.kind) {
      case 'ramp':
        return 'Ramp Test'
      case 'ftpRamp':
        return 'Ramp Test (FTP-based)'
      case 'twentyMinute':
        return '20-Minute Test'
    }
  }

  get detail(): string {
    switch (this.kind) {
      case 'ramp':
        return "Warm up, then ride one-minute steps that rise by 20 W each minute until you can't hold the step. End the ride at that point; your FTP is suggested as 75% of your best recorded minute."
      case 'ftpRamp':
        return "Like the Ramp Test, but the steps are set from your current FTP and rise 4% of it each minute with no top, until you can't hold the step. Then start the cool-down; your FTP is suggested as 75% of your best recorded minute."
      case 'twentyMinute':
        return "Warm up, open the legs, then ride 20 minutes as hard as you can hold steadily. For the effort a controllable trainer leaves ERG: it switches to a flat road (or its lowest resistance level) and you set the resistance with your gears. Trainers that can do neither can't run this test; use the Ramp Test. Your FTP is suggested as 95% of your recorded 20-minute average."
    }
  }

  /**
   * Whether the test may be ridden with no FTP entered. Only the classic Ramp Test: its targets are
   * fixed watts, so a new rider who doesn't know their FTP can ride it to find one. The ride then
   * stores no FTP (IF and TSS stay unavailable) and FTP is set only if the rider accepts the result.
   * FTP is never guessed.
   */
  get ridesWithoutFtp(): boolean {
    return this.kind === 'ramp'
  }

  get targetMode(): TargetMode {
    return this.kind === 'ramp' ? 'absolute' : 'relative'
  }

  get factor(): number {
    return this.kind === 'twentyMinute' ? FtpTest.twentyMinuteFactor : FtpTest.rampFactor
  }

  /**
   * Whether the test has no planned length: the FTP-based Ramp Test lasts until the rider ends the
   * effort, so its duration, training stress and top power are unknown until it is ridden.
   */
  get isOpenEnded(): boolean {
    return this.kind === 'ftpRamp'
  }

  /** Flattened indices of the open-ended effort's rising steps (empty for any other test). Step 0 is the warm-up. */
  get effortFlatIndices(): readonly number[] {
    return this.kind === 'ftpRamp' ? range(effortStart, effortEnd) : []
  }

  /** The step that follows the open-ended effort, where ending the effort goes. */
  get coolDownFlatIndex(): number | undefined {
    return this.isOpenEnded ? effortEnd : undefined
  }

  /** The flattened steps a preview of the test draws, in order, or undefined to draw them all: for the open-ended ramp, the warm-up and its first steps, never its ceiling. */
  get previewFlatIndices(): readonly number[] | undefined {
    return this.isOpenEnded ? range(0, effortStart + ftpRampPreviewStepCount) : undefined
  }

  /**
   * The flattened steps the ride's timeline draws once the steps in `entered` have been entered, in
   * order, or undefined to draw them all. For the open-ended ramp: the warm-up, the steps ridden so
   * far and the next `rampLookaheadStepCount`, or, once the cool-down has started, the steps ridden
   * and the cool-down.
   */
  rideFlatIndices(entered: Iterable<number>): readonly number[] | undefined {
    const coolDown = this.coolDownFlatIndex
    if (!this.isOpenEnded || coolDown === undefined) return undefined
    const seen = new Set(entered)
    const reached = Math.max(0, ...[...seen].filter((index) => index >= effortStart && index < effortEnd))
    if (seen.has(coolDown)) return [...range(0, reached + 1), coolDown]
    return range(0, Math.min(reached + rampLookaheadStepCount, effortEnd - 1) + 1)
  }

  /** The cool-down to jump to when the rider ends the effort during the step at `index`, or undefined when that step isn't part of an open-ended effort. */
  coolDownStep(endingEffortAt: number): number | undefined {
    return this.effortFlatIndices.includes(endingEffortAt) ? this.coolDownFlatIndex : undefined
  }

  /** What the open-ended test's steps do, for a row in Structure and for VoiceOver. */
  get riseDescription(): string | undefined {
    return this.isOpenEnded ? riseDescription : undefined
  }

  get steps(): readonly Step[] {
    switch (this.kind) {
      case 'ramp': {
        const steps: Step[] = [steady(300, 100)]
        for (let watts = FtpTest.rampStartWatts; watts <= FtpTest.rampTopWatts; watts += FtpTest.rampStepWatts) {
          steps.push(steady(FtpTest.rampStepSeconds, watts))
        }
        steps.push(steady(300, 80))
        return steps
      }
      case 'ftpRamp': {
        const steps: Step[] = [steady(FtpTest.warmUpSeconds, FtpTest.ftpRampWarmUpShare)]
        for (let index = 0; index < ftpRampStepCount; index += 1) {
          steps.push(steady(FtpTest.rampStepSeconds, FtpTest.ftpRampStepShareAt(index)))
        }
        steps.push(steady(FtpTest.coolDownSeconds, FtpTest.ftpRampCoolDownShare))
        return steps
      }
      case 'twentyMinute':
        return [
          ramp(600, 0.5, 0.75),
          repeat(3, [steady(60, 1.05), steady(60, 0.5)]),
          steady(300, 0.5),
          steady(FtpTest.effortSeconds, 1),
          steady(600, 0.45),
        ]
    }
  }

  /** Top-level step whose resistance is left to the rider: the app shows its target, releases a controllable trainer from ERG and sends it no target power while it runs. */
  private get freeEffortPath(): readonly number[] | undefined {
    return this.kind === 'twentyMinute' ? [3] : undefined
  }

  /** Whether the top-level step at `index` is the free effort. */
  isFreeEffort(topLevelIndex: number): boolean {
    const path = this.freeEffortPath
    return path !== undefined && path.length === 1 && path[0] === topLevelIndex
  }

  /** Flattened step indices (as recorded in `stepEntered` events) of the free effort. */
  get freeEffortFlatIndices(): ReadonlySet<number> {
    const path = this.freeEffortPath
    if (path === undefined) return new Set()
    const matches = (sourcePath: readonly number[]): boolean => sourcePath.length === path.length && sourcePath.every((part, index) => part === path[index])
    return new Set(this.flattened().steps.flatMap((step, index) => (matches(step.sourcePath) ? [index] : [])))
  }

  /** The test as a flattened workout, worked out once. */
  flattened(): FlattenedWorkout {
    this.flat ??= flatten(makeWorkout(this.steps, this.targetMode))
    return this.flat
  }
}

/** `0..<end` shifted to start at `from`: the integers from `from` up to, not including, `to`. */
function range(from: number, to: number): number[] {
  return Array.from({ length: Math.max(0, to - from) }, (_, index) => from + index)
}

// MARK: What a test ride suggests

/** A suggested FTP and the recorded evidence behind it. */
export interface FtpTestSuggestion {
  readonly test: FtpTest
  readonly watts: number
  /** Best 1-minute average (ramp) or 20-minute average (20-minute test), from recorded power. */
  readonly measuredWatts: number
  /** Workout time at which the measured window starts. */
  readonly windowStart: number
  /** Share of the measured window that carried a power reading. */
  readonly coverage: number
}

/** Why a test ride gives no suggestion (`FTPTestOutcome.Unavailable`). */
export type FtpTestUnavailable =
  | { readonly kind: 'noPower' }
  /** No 1-minute window of the ramp test had enough recorded power, or the ride was shorter. */
  | { readonly kind: 'noCompleteMinute' }
  | { readonly kind: 'effortNotReached' }
  | { readonly kind: 'effortSkipped' }
  /** The 20-minute effort had `covered` seconds of recorded power out of `ridden` seconds ridden (of the `FtpTest.effortSeconds` needed). */
  | { readonly kind: 'incompleteEffort'; readonly ridden: number; readonly covered: number }
  | { readonly kind: 'outsideFtpRange'; readonly watts: number }
  /** The trainer held ERG on this ride and refused, failed or timed out the release for the effort, so the recorded power may be capped at an earlier target. */
  | { readonly kind: 'releaseFailed' }
  /** The trainer held ERG on this ride and no confirmed release covered `seconds` of the effort. */
  | { readonly kind: 'notReleased'; readonly seconds: number }

export type FtpTestOutcome =
  | { readonly kind: 'suggestion'; readonly suggestion: FtpTestSuggestion }
  | { readonly kind: 'unavailable'; readonly reason: FtpTestUnavailable }

const unavailable = (reason: FtpTestUnavailable): FtpTestOutcome => ({ kind: 'unavailable', reason })

/** "14:40": whole minutes and seconds of a number of seconds. */
function minutesText(seconds: number): string {
  const total = Math.max(0, roundHalfAway(seconds))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/** What a rider reads when the ride gives no suggestion (`Unavailable.text`). */
export function ftpTestUnavailableText(reason: FtpTestUnavailable): string {
  switch (reason.kind) {
    case 'noPower':
      return 'No power was recorded on this ride, so there is nothing to base a suggestion on.'
    case 'noCompleteMinute':
      return 'No full minute of the ramp had recorded power (at least 95% of it), so no FTP is suggested.'
    case 'effortNotReached':
      return 'The 20-minute effort was not reached, so no FTP is suggested.'
    case 'effortSkipped':
      return 'The 20-minute effort was skipped, so no FTP is suggested.'
    case 'incompleteEffort':
      return (
        `Power was recorded for ${minutesText(reason.covered)} of the 20:00 effort` +
        (reason.ridden < FtpTest.effortSeconds - 1e-9 ? ` (${minutesText(reason.ridden)} ridden)` : '') +
        '. At least 95% of the effort needs recorded power, so no FTP is suggested.'
      )
    case 'outsideFtpRange':
      return `The result of ${reason.watts} W is outside the supported FTP range of 50–2000 W, so no FTP is suggested.`
    case 'releaseFailed':
      return "The trainer didn't release resistance for the 20-minute effort (the command was refused, failed or timed out), so the recorded power may have been held to an earlier ERG target. No FTP is suggested."
    case 'notReleased':
      return `The trainer's release from ERG wasn't confirmed for ${minutesText(reason.seconds)} of the 20:00 effort, so the recorded power may have been held to an earlier ERG target. No FTP is suggested.`
  }
}

/** One span of workout time between two recorded samples. */
interface Span {
  readonly start: number
  readonly end: number
  readonly power: number | undefined
}

interface Window {
  readonly average: number | undefined
  readonly coverage: number
  readonly ridden: number
}

/**
 * Workout-time spans between recorded samples. Time that did not advance (paused) is left out, and a
 * span longer than the 1 Hz stream's tolerance is ridden time without a reading.
 */
class PowerTimeline {
  readonly spans: Span[] = []

  constructor(samples: readonly RideSampleEntry[]) {
    let previous: number | undefined
    for (const sample of samples) {
      const elapsed = sample.elapsed
      if (elapsed === undefined) continue
      if (previous !== undefined && elapsed > previous) {
        this.spans.push({ start: previous, end: elapsed, power: elapsed - previous <= maximumSampleSpacing ? sample.power : undefined })
      }
      if (previous === undefined || elapsed > previous) previous = elapsed
    }
  }

  get hasPower(): boolean {
    return this.spans.some((span) => span.power !== undefined)
  }

  /** Index of the first span that ends after `time` (spans are in time order). */
  private firstSpan(endingAfter: number): number {
    let low = 0
    let high = this.spans.length
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (this.spans[middle]!.end > endingAfter) high = middle
      else low = middle + 1
    }
    return low
  }

  /** Mean of the readings recorded in the window, the share of the window they cover, and how much of it had been ridden. The window can run past the end of the ride. */
  window(start: number, seconds: number): Window {
    const end = start + seconds
    let energy = 0
    let covered = 0
    let ridden = 0
    for (let index = this.firstSpan(start); index < this.spans.length; index += 1) {
      const span = this.spans[index]!
      if (!(span.start < end)) break
      const length = Math.min(span.end, end) - Math.max(span.start, start)
      ridden += length
      if (span.power !== undefined) {
        energy += span.power * length
        covered += length
      }
    }
    return { average: covered > 0 ? energy / covered : undefined, coverage: covered / seconds, ridden }
  }

  /** The highest-average window of `seconds` that has enough recorded power, ending at a sample. */
  bestWindow(seconds: number): { average: number; start: number; coverage: number } | undefined {
    const first = this.spans[0]?.start
    if (first === undefined) return undefined
    let best: { average: number; start: number; coverage: number } | undefined
    for (const span of this.spans) {
      if (!(span.end - first >= seconds - 1e-9)) continue
      const candidate = this.window(span.end - seconds, seconds)
      if (!(candidate.coverage >= FtpTest.minimumCoverage - 1e-9) || candidate.average === undefined) continue
      if (best === undefined || candidate.average > best.average) best = { average: candidate.average, start: span.end - seconds, coverage: candidate.coverage }
    }
    return best
  }
}

/** Events showing that the trainer held ERG on this ride. A ride without them (a read-only trainer) needed no release. */
const controlKinds: ReadonlySet<string> = new Set(['controlGranted', 'ergResumed', 'freeEffortReleased', 'freeEffortReleaseFailed'])
/** Losing the trainer or its control means the release must be confirmed again. */
const lossKinds: ReadonlySet<string> = new Set(['dropout', 'controlLost', 'commandFailed'])

/**
 * Whether a release in the 20-minute effort failed, and how much of the effort no confirmed release
 * covered. Both are zero for a ride whose trainer never held ERG.
 */
export function releaseCover(events: readonly RideEventEntry[], effortStart: number): { failed: boolean; unreleased: number } {
  if (!events.some((event) => controlKinds.has(event.kind))) return { failed: false, unreleased: 0 }
  const end = effortStart + FtpTest.effortSeconds
  let unreleased = 0
  let since: number | undefined = effortStart
  for (const event of events) {
    const elapsed = event.elapsed
    if (elapsed === undefined || !(elapsed >= effortStart - 1e-9) || !(elapsed < end)) continue
    if (event.kind === 'freeEffortReleaseFailed') return { failed: true, unreleased: 0 }
    if (event.kind === 'freeEffortReleased') {
      if (since !== undefined) unreleased += Math.max(0, elapsed - since)
      since = undefined
    } else if (lossKinds.has(event.kind)) {
      since ??= elapsed
    }
  }
  if (since !== undefined) unreleased += Math.max(0, end - since)
  return { failed: false, unreleased }
}

/** The test a saved ride belongs to, or undefined for any other ride. */
export function ftpTestOf(ride: Pick<RideRecord, 'context'>): FtpTest | undefined {
  return ride.context === undefined ? undefined : FtpTest.withWorkoutId(ride.context.workoutId)
}

/** The suggestion for a saved test ride, or why there is none; undefined when the ride is not a test. */
export function evaluateFtpTest(ride: RideRecord): { test: FtpTest; outcome: FtpTestOutcome } | undefined {
  const test = ftpTestOf(ride)
  return test === undefined ? undefined : { test, outcome: evaluateFtpTestAs(ride, test) }
}

export function evaluateFtpTestAs(ride: RideRecord, test: FtpTest): FtpTestOutcome {
  const timeline = new PowerTimeline(ride.samples)
  if (!timeline.hasPower) return unavailable({ kind: 'noPower' })
  let found: { average: number; start: number; coverage: number }
  if (test.kind === 'ramp' || test.kind === 'ftpRamp') {
    const best = timeline.bestWindow(60)
    if (best === undefined) return unavailable({ kind: 'noCompleteMinute' })
    found = best
  } else {
    const indices = test.freeEffortFlatIndices
    const entered = ride.events.find((event) => event.kind === 'stepEntered' && event.value !== undefined && Number.isInteger(event.value) && indices.has(event.value))
    const start = entered?.elapsed
    if (start === undefined) return unavailable({ kind: 'effortNotReached' })
    if (rideBlocks(ride).some((block) => indices.has(block.index) && block.status === 'skipped')) return unavailable({ kind: 'effortSkipped' })
    const release = releaseCover(ride.events, start)
    if (release.failed) return unavailable({ kind: 'releaseFailed' })
    const window = timeline.window(start, FtpTest.effortSeconds)
    if (!(window.coverage >= FtpTest.minimumCoverage - 1e-9) || window.average === undefined) {
      return unavailable({ kind: 'incompleteEffort', ridden: window.ridden, covered: window.coverage * FtpTest.effortSeconds })
    }
    if (release.unreleased > FtpTest.releaseAllowanceSeconds + 1e-9) return unavailable({ kind: 'notReleased', seconds: release.unreleased })
    found = { average: window.average, start, coverage: window.coverage }
  }
  const watts = roundHalfAway(found.average * test.factor)
  if (!(watts >= 50 && watts <= 2000)) return unavailable({ kind: 'outsideFtpRange', watts })
  return { kind: 'suggestion', suggestion: { test, watts, measuredWatts: found.average, windowStart: found.start, coverage: found.coverage } }
}

// MARK: Riding a test with or without an FTP

/**
 * The FTP the ride of `workoutId` starts with (`FTPProfile.readyForRide(workoutID:)`). Every ride
 * needs an explicitly entered FTP, except a test that rides without one (`FtpTest.ridesWithoutFtp`,
 * the Ramp Test): with no FTP entered it returns null, and the ride stores none. With an FTP entered
 * every ride, the Ramp Test included, captures it.
 */
export function readyForRide(profile: FtpProfile, workoutId: string, at: Date = new Date()): RideFtp | null {
  try {
    return profile.readyForRide(at)
  } catch (error) {
    if (error instanceof FtpProfileError && error.kind === 'noExplicitFtp' && FtpTest.withWorkoutId(workoutId)?.ridesWithoutFtp === true) return null
    throw error
  }
}

// MARK: Accepting and dismissing

export type FtpSuggestionErrorKind = 'alreadyDecided' | 'unsupportedVersion' | 'invalidHistory'

export class FtpSuggestionError extends Error {
  readonly kind: FtpSuggestionErrorKind

  constructor(kind: FtpSuggestionErrorKind) {
    super(kind)
    this.name = 'FtpSuggestionError'
    this.kind = kind
  }
}

/** What the rider decided about one ride's suggestion (`FTPSuggestionDecision`). */
export interface FtpSuggestionDecision {
  readonly rideId: string
  readonly choice: 'accepted' | 'dismissed'
  /** The suggested value the rider saw. */
  readonly watts: number
  readonly date: Date
  /** The FTP entry an acceptance created. */
  readonly entryId: string | null
}

/** Where the answers are kept. `read` is undefined before anything was written; a write that fails throws and changes nothing. */
export interface FtpDecisionStorage {
  read(): Promise<string | undefined>
  write(text: string): Promise<void>
}

/**
 * Adds an FTP entry to the rider's history. A write that fails throws and adds nothing. `rideId` is
 * the test ride the entry comes from: writing again for the same ride is the same entry, not a second one.
 */
export interface FtpProfileWriter {
  addManual(watts: number, date: Date, rideId: string): Promise<FtpEntry>
}

const schemaVersion = 1

interface StoredDecision {
  readonly rideId: string
  readonly choice: 'accepted' | 'dismissed'
  readonly watts: number
  readonly date: Timestamp
  readonly entryId: string | null
}

const byDate = (left: FtpSuggestionDecision, right: FtpSuggestionDecision): number => left.date.getTime() - right.date.getTime()

function encodeDecisions(decisions: Iterable<FtpSuggestionDecision>): string {
  const ordered = [...decisions].sort(byDate)
  const stored: StoredDecision[] = ordered.map((decision) => ({ ...decision, date: timestampOf(decision.date) }))
  return JSON.stringify({ schemaVersion, decisions: stored })
}

function decodeDecisions(text: string): FtpSuggestionDecision[] {
  let document: unknown
  try {
    document = JSON.parse(text)
  } catch {
    throw new FtpSuggestionError('invalidHistory')
  }
  if (typeof document !== 'object' || document === null) throw new FtpSuggestionError('invalidHistory')
  const { schemaVersion: version, decisions } = document as { schemaVersion?: unknown; decisions?: unknown }
  if (version !== schemaVersion) throw new FtpSuggestionError('unsupportedVersion')
  if (!Array.isArray(decisions)) throw new FtpSuggestionError('invalidHistory')
  return decisions.map((raw: unknown): FtpSuggestionDecision => {
    const item = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<Record<keyof StoredDecision, unknown>>
    const { rideId, choice, watts, date, entryId } = item
    if (typeof rideId !== 'string' || (choice !== 'accepted' && choice !== 'dismissed') || typeof watts !== 'number' || typeof date !== 'string') throw new FtpSuggestionError('invalidHistory')
    if (entryId !== null && typeof entryId !== 'string') throw new FtpSuggestionError('invalidHistory')
    const moment = dateOf(date)
    if (!Number.isFinite(moment.getTime())) throw new FtpSuggestionError('invalidHistory')
    return { rideId, choice, watts, date: moment, entryId }
  })
}

/**
 * Records the rider's accept or dismiss for each test ride's suggestion, and is the only path by
 * which a suggestion can reach the FTP profile. Accepting adds a dated manual-style entry through
 * the profile writer, which keeps every earlier entry; rides already saved keep the FTP stored on
 * them. One answer per ride: the first one stands. A suggestion an AI app made is answered the same way, under
 * its own id in place of a ride's: only its watts matter here.
 */
export class FtpSuggestionStore {
  private decisions: Map<string, FtpSuggestionDecision>
  /** The Swift store is an actor: its changes run one at a time, and so do these. */
  private queue: Promise<unknown> = Promise.resolve()

  private constructor(
    private readonly storage: FtpDecisionStorage,
    private readonly profile: FtpProfileWriter,
    decisions: Map<string, FtpSuggestionDecision>,
  ) {
    this.decisions = decisions
  }

  /** Opens the answers kept in `storage`. Throws `unsupportedVersion` for a newer file and `invalidHistory` for one that can't be read or answers a ride twice. */
  static async open(storage: FtpDecisionStorage, profile: FtpProfileWriter): Promise<FtpSuggestionStore> {
    const text = await storage.read()
    const stored = text === undefined ? [] : decodeDecisions(text)
    if (new Set(stored.map((decision) => decision.rideId)).size !== stored.length) throw new FtpSuggestionError('invalidHistory')
    return new FtpSuggestionStore(storage, profile, new Map(stored.map((decision) => [decision.rideId, decision])))
  }

  decision(rideId: string): FtpSuggestionDecision | undefined {
    return this.decisions.get(rideId)
  }

  /** Every decision, oldest first. */
  all(): FtpSuggestionDecision[] {
    return [...this.decisions.values()].sort(byDate)
  }

  /**
   * Adds decisions another device recorded. A ride the rider already answered here keeps the local
   * answer; only a missing entry id is filled in. Repeating it changes nothing. Never touches the FTP
   * profile (the entry itself syncs on its own). Returns how many changed.
   */
  adopt(incoming: readonly FtpSuggestionDecision[]): Promise<number> {
    return this.exclusive(async () => {
      const next = new Map(this.decisions)
      let changed = 0
      for (const decision of incoming) {
        const existing = next.get(decision.rideId)
        if (existing === undefined) {
          next.set(decision.rideId, decision)
        } else {
          if (existing.entryId !== null || decision.entryId === null || existing.choice !== decision.choice) continue
          next.set(decision.rideId, { ...existing, entryId: decision.entryId })
        }
        changed += 1
      }
      if (changed === 0) return 0
      await this.write(next)
      this.decisions = next
      return changed
    })
  }

  /**
   * Adds the suggested FTP to the profile as a manual-style entry dated `date`. The decision is
   * recorded first and withdrawn if the profile write fails, so one suggestion can never add two
   * entries and a failure changes nothing.
   */
  async accept<Suggestion extends { readonly watts: number }>(suggestion: Suggestion, rideId: string, date: Date = new Date()): Promise<FtpEntry> {
    await this.exclusive(() => this.recordNew({ rideId, choice: 'accepted', watts: suggestion.watts, date, entryId: null }))
    const entry = await this.profile.addManual(suggestion.watts, date, rideId).catch(async (error: unknown) => {
      await this.exclusive(() => this.withdraw(rideId)).catch(() => undefined)
      throw error
    })
    // Traceability only: the acceptance already stands if this second write fails.
    await this.exclusive(() => this.record({ rideId, choice: 'accepted', watts: suggestion.watts, date, entryId: entry.id })).catch(() => undefined)
    return entry
  }

  /** Leaves the FTP profile untouched. */
  dismiss<Suggestion extends { readonly watts: number }>(suggestion: Suggestion, rideId: string, date: Date = new Date()): Promise<void> {
    return this.exclusive(() => this.recordNew({ rideId, choice: 'dismissed', watts: suggestion.watts, date, entryId: null }))
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work)
    this.queue = result.catch(() => undefined)
    return result
  }

  private async recordNew(decision: FtpSuggestionDecision): Promise<void> {
    if (this.decisions.has(decision.rideId)) throw new FtpSuggestionError('alreadyDecided')
    await this.record(decision)
  }

  private async record(decision: FtpSuggestionDecision): Promise<void> {
    const next = new Map(this.decisions)
    next.set(decision.rideId, decision)
    await this.write(next)
    this.decisions = next
  }

  private async withdraw(rideId: string): Promise<void> {
    const next = new Map(this.decisions)
    next.delete(rideId)
    this.decisions = next
    await this.write(next)
  }

  private write(decisions: ReadonlyMap<string, FtpSuggestionDecision>): Promise<void> {
    return this.storage.write(encodeDecisions(decisions.values()))
  }
}

/** Keeps the answers in memory: for tests and for a client that holds them elsewhere. */
export class MemoryFtpDecisionStorage implements FtpDecisionStorage {
  text: string | undefined

  read(): Promise<string | undefined> {
    return Promise.resolve(this.text)
  }

  write(text: string): Promise<void> {
    this.text = text
    return Promise.resolve()
  }
}
