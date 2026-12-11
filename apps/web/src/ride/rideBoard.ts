// What the ride screen reads and offers apart from the trainer's state (`rideStatusOf`): the interval
// header and the target's zone, the tiles' figures and notes, the footnotes under the cards, which
// controls act, and the timeline's steps, playhead and words. Ported from the Swift RideBoard,
// RideEndSummary and RideStrip. It holds no state of its own: the screen asks it with the ride's
// current state on every update. Pure data in, pure data out: no React, no DOM.

import { clock, roundHalfAway } from '@openhammy/domain/format'
import { type LibraryWorkout, type ProfileSegment, coolDownStep, freeRideName, isFreeRide, profileOf } from '@openhammy/domain/libraryWorkout'
import { zoneForRatio, zoneForWatts, zoneName } from '@openhammy/domain/powerZones'
import { type UnitSystem, wattsPerKilogram, wattsPerKilogramText, weightText } from '@openhammy/domain/weight'
import { type FlatStep, endSeconds, meanTarget, targetEnds, laidOut } from '@openhammy/domain/workout'
import type { WeightEntry } from '@openhammy/domain/details'
import { type PowerRange, clampPower } from '@openhammy/ride/ftms'
import type { FreeEffortReleaseState } from '@openhammy/ride/erg'
import type { RuntimeState } from '@openhammy/ride/runtime'
import { type Figure, unavailableText } from '@openhammy/ride/summary'
import type { TargetQualifier, Tone } from './rideStatus'

/** The FTP captured when the ride started. */
export interface RideFTP {
  readonly watts: number
}

/** How watts map to power zones (the Swift `PowerZoneSet`); the rider's zones are the fixed Coggan shares of FTP. */
export interface PowerZoneSet {
  /** Zone 1...7 for a power relative to FTP (1.0 is FTP). */
  readonly forRatio: (ratio: number) => number
  /** Zone for a measured or target power, or null without a usable FTP. */
  readonly forWatts: (watts: number, ftpWatts: number) => number | null
}

export const standardZones: PowerZoneSet = {
  forRatio: zoneForRatio,
  forWatts: zoneForWatts,
}

// MARK: The open-ended test
//
// The Swift `FTPTest` and `LibraryWorkout` helpers the ride board needs for the FTP-based Ramp Test,
// which has no planned end: step 0 is the warm-up, steps 1 up to the cool-down are the rising effort,
// and the cool-down is the last step.

/** How many steps past the current one the ride's timeline draws during the ramp (`FTPTest.rampLookaheadStepCount`). */
const rampLookaheadStepCount = 5
const effortStart = 1

/** The step that follows the open-ended effort, where ending the effort goes; undefined for any other workout (`FTPTest.coolDownFlatIndex`). */
export const coolDownFlatIndexOf = (workout: LibraryWorkout): number | undefined => coolDownStep(workout, effortStart)

/**
 * The flattened steps the ride's timeline draws once the steps in `entered` have been entered, in
 * order, or undefined to draw them all. For the open-ended ramp: the warm-up, the steps ridden so far
 * and the next few, or, once the cool-down has started, the steps ridden and the cool-down
 * (`FTPTest.rideFlatIndices`).
 */
function rideFlatIndices(workout: LibraryWorkout, entered: readonly number[]): number[] | undefined {
  const coolDown = coolDownFlatIndexOf(workout)
  if (!workout.openEnded || coolDown === undefined) return undefined
  const reached = Math.max(0, ...entered.filter((index) => index >= effortStart && index < coolDown))
  const through = (last: number): number[] => Array.from({ length: last + 1 }, (_, index) => index)
  if (entered.includes(coolDown)) return [...through(reached), coolDown]
  return through(Math.min(reached + rampLookaheadStepCount, coolDown - 1))
}

/** What VoiceOver reads for the open-ended test's profile in place of its listed steps; undefined for any other workout. */
export function openEndedSpokenProfile(workout: LibraryWorkout): string | undefined {
  if (!workout.openEnded) return undefined
  // The FTP-based ramp: a 5:00 warm-up, then from 50% of FTP rising 4% every minute, then a 5:00 cool-down.
  return `Warm-up ${clock(300)}, then from 50 percent of FTP, rises 4 percent of FTP every minute until you stop, then cool-down ${clock(300)}`
}

// MARK: The board

/** The target's zone beside the interval: "Z2 · 68%", read as "Zone 2, Endurance, 68 percent of FTP". */
export interface TargetZone {
  readonly text: string
  readonly accessibilityLabel: string
}

/**
 * The top bar's clock: the time left in the workout, "33:30 left". It is the time to go that the
 * timeline's playhead is read from, so it stands still while the ride is paused, grows by a minute
 * with +1:00, drops the rest of a step that is skipped, and reads 0:00 once the workout is over.
 *
 * Where the end is not known (an open-ended test's warm-up and effort) there is no time left to show,
 * and the clock keeps to the time ridden, "12:34 elapsed", rather than a made-up end.
 */
export interface TopClock {
  /** The clock, such as "33:30". */
  readonly time: string
  /** What it counts: "left", or "elapsed" while the end is not known. */
  readonly word: 'left' | 'elapsed'
}

/** "33:30 left". */
export const topClockText = (topClock: TopClock): string => `${topClock.time} ${topClock.word}`

/** The flattened steps the timeline draws, by index, and the same steps laid end to end. */
export interface Shown {
  readonly indices: readonly number[]
  readonly laidOut: readonly FlatStep[]
}

export class RideBoard {
  readonly workout: LibraryWorkout
  /** The FTP captured at start; null only for the Ramp Test ridden before an FTP was entered, and for a free ride ridden without one. */
  readonly ftp: RideFTP | null
  readonly zones: PowerZoneSet

  constructor(workout: LibraryWorkout, ftp: RideFTP | null, zones: PowerZoneSet = standardZones) {
    this.workout = workout
    this.ftp = ftp
    this.zones = zones
  }

  private get steps(): readonly FlatStep[] {
    return profileOf(this.workout).steps
  }

  // MARK: Interval and target

  /** "Interval 2 of 3", "Interval 5" for an open-ended test, or "Workout complete". */
  intervalTitle(state: RuntimeState): string {
    if (state.stepIndex === null) return 'Workout complete'
    if (isFreeRide(this.workout)) return freeRideName
    // An open-ended test has no number of intervals to count up to.
    return this.workout.openEnded ? `Interval ${state.stepIndex + 1}` : `Interval ${state.stepIndex + 1} of ${this.steps.length}`
  }

  /** Null without a target, an FTP or a zone for it. */
  targetZone(state: RuntimeState): TargetZone | null {
    const target = state.currentTarget
    if (target === null || this.ftp === null) return null
    const ftpWatts = this.ftp.watts
    const percent = roundHalfAway((target.watts / ftpWatts) * 100)
    const zone = this.zones.forWatts(target.watts, ftpWatts)
    if (zone === null) return null
    return {
      text: `Z${zone} · ${percent}%`,
      accessibilityLabel: `Zone ${zone}, ${zoneName(zone)}, ${percent} percent of FTP`,
    }
  }

  /** The target tile's number, such as "160"; null without a target. */
  static targetText(state: RuntimeState): string | null {
    return state.currentTarget === null ? null : `${roundHalfAway(state.currentTarget.watts)}`
  }

  // MARK: Live power

  /** The big number: the 3-s power, or "—" without a reading. */
  static powerText(power: number | null): string {
    return power === null ? '—' : `${roundHalfAway(power)}`
  }

  /** "180 watts", or "No power reading". */
  static powerAccessibilityLabel(power: number | null): string {
    return power === null ? 'No power reading' : `${roundHalfAway(power)} watts`
  }

  // MARK: Clock

  /** "12:34 elapsed". */
  static elapsedText(seconds: number): string {
    return `${clock(seconds)} elapsed`
  }

  topClock(state: RuntimeState, shown: Shown): TopClock {
    if (this.isOpenEndedNow(state)) return { time: clock(state.elapsedSeconds), word: 'elapsed' }
    return {
      time: clock(Math.max(0, RideBoard.progress(state, shown).remaining)),
      word: 'left',
    }
  }

  /** Left in step, never below 0:00. */
  static leftInStepText(state: RuntimeState): string {
    return clock(Math.max(0, (state.stepDurationSeconds ?? 0) - state.stepElapsedSeconds))
  }

  /** How far through the step the rider is, 0...1. */
  static stepFraction(state: RuntimeState): number {
    const duration = state.stepDurationSeconds
    if (duration === null || !(duration > 0)) return 0
    return Math.min(1, Math.max(0, state.stepElapsedSeconds / duration))
  }

  /** The step progress bar's spoken value, such as "40 percent". */
  static stepProgressValue(state: RuntimeState): string {
    return `${roundHalfAway(RideBoard.stepFraction(state) * 100)} percent`
  }

  /** The intensity readout, such as "101%". */
  static intensityText(bias: number): string {
    return `${roundHalfAway(bias * 100)}%`
  }

  // MARK: Sensor tiles

  /** The cadence tile's number, such as "90". */
  static cadenceText(cadence: number | null): string | null {
    return cadence === null ? null : `${roundHalfAway(cadence)}`
  }

  /** Under the cadence: where the reading comes from, or why there is none. */
  static cadenceNote(options: {
    readonly cadence: number | null
    readonly fromSensor: boolean
    readonly simulated: boolean
    readonly trainerReportsCadence: boolean
    readonly cadenceSensorPaired: boolean
  }): string {
    if (options.cadence !== null) return options.fromSensor ? 'Cadence sensor' : 'Trainer'
    return options.simulated || (!options.trainerReportsCadence && !options.cadenceSensorPaired) ? 'No sensor' : 'No reading'
  }

  /** The heart-rate tile's number, such as "140". */
  static heartRateText(heartRate: number | null): string | null {
    return heartRate === null ? null : `${roundHalfAway(heartRate)}`
  }

  /** Under the heart rate: the strap, a strap with no reading, or none. */
  static heartRateNote(options: { readonly heartRate: number | null; readonly simulated: boolean; readonly strapConnected: boolean }): string {
    if (options.heartRate !== null) return 'HR strap'
    return !options.simulated && options.strapConnected ? 'No reading' : 'No strap'
  }

  /** The Calories tile's number, such as "352"; null until the ride has carried power. */
  static kilocaloriesText(kilocalories: number | null): string | null {
    return kilocalories === null ? null : `${roundHalfAway(kilocalories)}`
  }

  /** The W/kg tile's number from the 3-s power and the rider's weight at the start, such as "2.50"; null without either. */
  static wattsPerKilogram(power: number | null, weight: Pick<WeightEntry, 'kilograms'> | null): string | null {
    if (power === null || weight === null) return null
    const value = wattsPerKilogram(power, weight.kilograms)
    return value === null ? null : wattsPerKilogramText(value)
  }

  /** Under the W/kg: the weight in the rider's unit, or "No weight". */
  static weightNote(weight: Pick<WeightEntry, 'kilograms'> | null, unit: UnitSystem): string {
    return weight === null ? 'No weight' : weightText(unit, weight.kilograms)
  }

  /** What a tapped sensor tile shows: "Van Rysel D100 · Connected", only the state without a paired device, and "Not paired" without either. */
  static sourceState(name: string | null, state: string | null): string {
    const shown = state ?? 'Not paired'
    return name === null ? shown : `${name} · ${shown}`
  }

  // MARK: Controls

  /** Skip acts on the current step unless the ride waits, is paused or over, or the step is the last: the last step ends with End, never with a skip. */
  canSkip(state: RuntimeState, waitingForPedalling: boolean): boolean {
    const lastStep = state.stepIndex === null ? true : state.stepIndex >= this.steps.length - 1
    return !(waitingForPedalling || state.paused || state.completed || lastStep)
  }

  /** +1:00 extends the step while the clock runs. */
  static canExtend(state: RuntimeState, waitingForPedalling: boolean): boolean {
    return !(waitingForPedalling || state.paused || state.completed)
  }

  // MARK: Timeline

  /** Every step, or for the open-ended test the warm-up, the steps ridden and the next few. */
  shownSteps(entered: readonly number[]): Shown {
    const indices = rideFlatIndices(this.workout, entered) ?? this.steps.map((_, index) => index)
    return { indices, laidOut: laidOut(profileOf(this.workout), indices) }
  }

  /** What a step's target is divided by to give its share of FTP: 1 for relative targets, the ride's FTP for fixed watts, null when that isn't known. */
  private get intensityReference(): number | null {
    return profileOf(this.workout).mode === 'relative' ? 1 : (this.ftp?.watts ?? null)
  }

  /** The blocks the timeline draws, with their zones. Fixed watts without an FTP are drawn to their own scale, with no zone. */
  segments(steps: readonly FlatStep[]): ProfileSegment[] {
    const reference = this.intensityReference
    const tallest = steps.length === 0 ? 1 : Math.max(...steps.map((step) => Math.max(...targetEnds(step))))
    const scale = reference ?? tallest / 1.1
    return steps.map((step) => {
      const [from, to] = targetEnds(step)
      return {
        start: step.startSeconds,
        duration: step.seconds,
        startIntensity: from / scale,
        endIntensity: to / scale,
        zone: reference === null ? null : this.zones.forRatio(meanTarget(step) / reference),
      }
    })
  }

  /** "Endurance · 5:00 · 160 W": a step's zone, length and target at the ride's intensity. */
  stepDescription(index: number, intensity: number): string {
    const step = this.steps[index]!
    const reference = this.intensityReference
    const name = reference === null ? `Interval ${index + 1}` : zoneName(this.zones.forRatio(meanTarget(step) / reference))
    const watts = (value: number): string | null => {
      if (profileOf(this.workout).mode === 'relative') return this.ftp === null ? null : `${roundHalfAway(value * this.ftp.watts * intensity)}`
      return `${roundHalfAway(value * intensity)}`
    }
    const parts = [name, clock(step.seconds)]
    const [from, to] = targetEnds(step)
    if (step.target.kind === 'steady') {
      const value = watts(from)
      if (value !== null) parts.push(`${value} W`)
    } else {
      const start = watts(from)
      const end = watts(to)
      if (start !== null && end !== null) parts.push(`${start}–${end} W`)
    }
    return parts.join(' · ')
  }

  /** The next step's description, "Finish" on the last step, null once the workout is over. */
  nextDescription(state: RuntimeState): string | null {
    if (state.stepIndex === null) return null
    if (state.stepIndex + 1 >= this.steps.length) return 'Finish'
    return this.stepDescription(state.stepIndex + 1, state.intensityBias)
  }

  /** The rider is in an open-ended test's warm-up or effort, where the time to go is unknown. Its cool-down has a known end. */
  isOpenEndedNow(state: RuntimeState): boolean {
    if (isFreeRide(this.workout)) return state.stepIndex !== null
    if (!this.workout.openEnded || state.stepIndex === null) return false
    return state.stepIndex < (coolDownFlatIndexOf(this.workout) ?? 0)
  }

  /** The playhead within the steps drawn, and the time to go to the end of the workout. */
  static progress(state: RuntimeState, shown: Shown): { position: number; remaining: number } {
    const last = shown.laidOut.at(-1)
    const total = last === undefined ? 0 : endSeconds(last)
    const drawn = state.stepIndex === null ? -1 : shown.indices.indexOf(state.stepIndex)
    if (state.stepIndex === null || state.stepDurationSeconds === null || drawn < 0) return { position: total, remaining: 0 }
    const duration = state.stepDurationSeconds
    const step = shown.laidOut[drawn]!
    const position = step.startSeconds + step.seconds * Math.min(1, state.stepElapsedSeconds / duration)
    const remaining = duration - state.stepElapsedSeconds + total - step.startSeconds - step.seconds
    return { position, remaining }
  }

  /**
   * Under the timeline on the right, now that the top bar says what is left: "1:04:00 total" (the time
   * ridden plus the time left, so +1:00 and a skip move it), or "Until you stop" while an open-ended
   * test's end is not known.
   */
  totalText(state: RuntimeState, shown: Shown): string {
    if (this.isOpenEndedNow(state)) return 'Until you stop'
    return `${clock(this.workoutSeconds(state, shown))} total`
  }

  /** The same caption on the wide board, where the axis already ends at the total: "48% done". */
  doneText(state: RuntimeState, shown: Shown): string {
    if (this.isOpenEndedNow(state)) return 'Until you stop'
    const total = this.workoutSeconds(state, shown)
    const fraction = total > 0 ? Math.min(1, Math.max(0, state.elapsedSeconds / total)) : 0
    return `${roundHalfAway(fraction * 100)}% done`
  }

  /** The workout's length as it stands: the time ridden plus the time left. */
  private workoutSeconds(state: RuntimeState, shown: Shown): number {
    return state.elapsedSeconds + Math.max(0, RideBoard.progress(state, shown).remaining)
  }

  /** The step a tap at `fraction` of the timeline's width names: only a step still to come, never the current or an earlier one. */
  static peek(fraction: number, state: RuntimeState, shown: Shown): number | null {
    const last = shown.laidOut.at(-1)
    const seconds = fraction * (last === undefined ? 0 : endSeconds(last))
    const drawn = shown.laidOut.findIndex((step) => seconds >= step.startSeconds && seconds < endSeconds(step))
    const current = state.stepIndex
    if (drawn < 0 || current === null) return null
    const index = shown.indices[drawn]!
    return index > current ? index : null
  }

  /** "Interval 3 · Endurance · 5:00 · 125 W", for a tapped future step. */
  peekText(index: number, intensity: number): string {
    return `Interval ${index + 1} · ${this.stepDescription(index, intensity)}`
  }

  /** What a screen reader reads for the timeline: each step drawn, or the open-ended test's shape, then where the playhead is. */
  accessibilityValue(state: RuntimeState, shown: Shown): string {
    const position = RideBoard.progress(state, shown).position
    const profile =
      openEndedSpokenProfile(this.workout) ??
      shown.indices.map((index) => `Interval ${index + 1}, ${this.stepDescription(index, state.intensityBias)}`).join('; ')
    return `${profile}; Profile position ${clock(position)}`
  }

  /** The wide timeline's time marks under its quarters: "0", "15′", "30′", "45′" and the end's clock. */
  static axisMarks(total: number): { fraction: number; text: string }[] {
    return [0, 0.25, 0.5, 0.75, 1].map((fraction) => ({
      fraction,
      text: fraction === 0 ? '0' : fraction === 1 ? clock(total) : `${roundHalfAway((total * fraction) / 60)}′`,
    }))
  }
}

// MARK: Messages

/** A footnote under the ride's cards, for a limit or a failure. */
export interface RideBoardMessage {
  readonly text: string
  readonly tone: Tone
  /** The footnote's fixed identifier, for those a test looks for. */
  readonly identifier: string | null
}

/** Everything the footnotes depend on, read from the engine and the sensors. */
export interface RideBoardMessageInputs {
  /** The trainer's control failure, such as "Trainer refused or failed a command · …". */
  readonly controlFailure?: string | null
  readonly controlsResistance?: boolean
  readonly inFreeEffort?: boolean
  readonly freeEffort?: FreeEffortReleaseState
  /** The ride is a free ride: no test is waiting on the release. */
  readonly freeRide?: boolean
  /** The step is a free ride block: no test is waiting on the release either. */
  readonly freeBlock?: boolean
  readonly trainerRange?: PowerRange | null
  /** The workout's current target in watts. */
  readonly target?: number | null
  /** What ERG asks the trainer for right now, which may be its idle floor. */
  readonly requested?: number | null
  /** The engine's error, such as a runtime failure. */
  readonly error?: string | null
  /** Why recording stopped, such as "Recording stopped: …". */
  readonly recordingFailure?: string | null
}

const message = (text: string, tone: Tone, identifier: string | null = null): RideBoardMessage => ({ text, tone, identifier })

/** The footnotes, in the order the screen lists them. */
export function rideBoardMessages(inputs: RideBoardMessageInputs): RideBoardMessage[] {
  const { controlFailure = null, controlsResistance = false, inFreeEffort = false, freeEffort = 'idle', freeRide = false, freeBlock = false } = inputs
  const { trainerRange = null, target = null, requested = null, error = null, recordingFailure = null } = inputs
  const messages: RideBoardMessage[] = []
  if (controlFailure !== null && controlsResistance) messages.push(message(controlFailure, 'danger'))
  if (inFreeEffort && freeEffort === 'failed') {
    messages.push(
      message(
        freeRide || freeBlock
          ? "The trainer didn't release resistance, so it may still hold an earlier ERG target."
          : "The trainer didn't release resistance for this effort, so it may still hold an earlier ERG target. This test won't suggest an FTP.",
        'danger',
        'free-effort-release-failed',
      ),
    )
  }
  if (trainerRange !== null && controlsResistance && target !== null && Math.abs(clampPower(trainerRange, target) - target) >= 1) {
    messages.push(message(`The trainer holds this target at ${clampPower(trainerRange, target)} W, its limit.`, 'neutral'))
  }
  if (trainerRange !== null && controlsResistance && requested !== null && requested < trainerRange.minimum) {
    messages.push(message(`The trainer's idle floor is ${clampPower(trainerRange, requested)} W, its lowest setting.`, 'neutral'))
  }
  if (error !== null) messages.push(message(error, 'danger'))
  if (recordingFailure !== null) messages.push(message(recordingFailure, 'danger', 'ride-recording-failure'))
  return messages
}

// MARK: The target tile

/** The target tile's label: "Target", or how the target reads right now. */
export function targetQualifierLabel(qualifier: TargetQualifier): string {
  switch (qualifier) {
    case 'none':
      return 'Target'
    case 'onHold':
      return 'Target · on hold'
    case 'returning':
      return 'Target · returning'
    case 'freeEffort':
      return 'Target · free effort'
  }
}

// MARK: End sheet

/** Where the ride's recording stands. */
export type RideRecordingState =
  /** The ride is recording to its journal. */
  | 'recording'
  /** A write failed; what was recorded is kept for recovery. */
  | 'keptUnfinished'
  /** There is no journal, as before the first pedal stroke or when it couldn't be created. */
  | 'none'

export interface RideEndSummaryOptions {
  readonly recording: RideRecordingState
  readonly waitingForPedalling: boolean
  readonly elapsedSeconds: number
  readonly stepIndex: number | null
  readonly workout: LibraryWorkout
  /** The training stress so far, read once as the sheet opens. */
  readonly stress: Figure | null
  /** The energy spent so far; null until the ride has carried power. */
  readonly kilocalories?: number | null
  /** The open-ended test's effort is running: its cool-down is the way to finish. */
  readonly offersCoolDown: boolean
  /** What the device is called where a ride "stays on this iPhone": "Mac" on a Mac. */
  readonly deviceName?: string
}

/** "End the ride?": what ending does and what the End button says, from what has been recorded. */
export class RideEndSummary {
  readonly recording: RideRecordingState
  readonly waitingForPedalling: boolean
  readonly elapsedSeconds: number
  /** "interval 2 of 3", or "interval 5" for an open-ended test; null once the workout is over. */
  readonly interval: string | null
  readonly stress: Figure | null
  readonly kilocalories: number | null
  readonly offersCoolDown: boolean
  readonly deviceName: string

  constructor(options: RideEndSummaryOptions) {
    this.deviceName = options.deviceName ?? 'iPhone'
    this.recording = options.recording
    this.waitingForPedalling = options.waitingForPedalling
    this.elapsedSeconds = options.elapsedSeconds
    const index = options.stepIndex
    this.interval =
      index === null || isFreeRide(options.workout) ? null : options.workout.openEnded ? `interval ${index + 1}` : `interval ${index + 1} of ${profileOf(options.workout).steps.length}`
    this.stress = options.stress
    this.kilocalories = options.kilocalories ?? null
    this.offersCoolDown = options.offersCoolDown
  }

  /** The End button: saving, ending a ride kept for recovery, or ending with nothing to save. */
  get endTitle(): string {
    switch (this.recording) {
      case 'recording':
        return 'End and save'
      case 'keptUnfinished':
        return 'End ride'
      case 'none':
        return 'End without saving'
    }
  }

  /** "30:30 ridden · interval 2 of 3 · 44 TSS · 352 kcal so far", then what ending does. */
  get message(): string {
    if (this.waitingForPedalling) return "The workout hasn't started, so nothing has been recorded."
    switch (this.recording) {
      case 'recording':
        break
      case 'keptUnfinished':
        return `Recording stopped. What was recorded stays on this ${this.deviceName}, and you can save it after ending.`
      case 'none':
        return "Recording isn't available. This ride won't appear in History."
    }
    const parts = [`${clock(this.elapsedSeconds)} ridden`]
    if (this.interval !== null) parts.push(this.interval)
    // The figures that read "so far" share one ending: "44 TSS · 352 kcal so far".
    const soFar: string[] = []
    if (this.stress !== null) {
      if ('value' in this.stress) soFar.push(`${roundHalfAway(this.stress.value)} TSS`)
      else parts.push(`no TSS yet (${unavailableText(this.stress.unavailable).toLowerCase()})`)
    }
    if (this.kilocalories !== null) soFar.push(`${roundHalfAway(this.kilocalories)} kcal`)
    if (soFar.length > 0) parts.push(`${soFar.join(' · ')} so far`)
    return `${parts.join(' · ')}. ${this.offersCoolDown ? 'Start the cool-down to finish the test, or end the ride now. ' : ''}Ending saves what you rode; openHammy never throws a ride away on its own.`
  }
}

// MARK: The strip behind the tabs

/** The strip above the tab bar while a ride runs behind the tabs, in words. */
export const rideStrip = {
  /** "Ride in progress", or "Ride complete" once the workout is over. */
  title(state: RuntimeState | null): string {
    return state?.completed === true ? 'Ride complete' : 'Ride in progress'
  },

  /** "30:30 ridden · running", "… · paused", "… · saved to History", or why it hasn't started. */
  detail(state: RuntimeState | null, waitingForPedalling: boolean, saved: boolean): string {
    if (state === null) return 'Starting'
    if (waitingForPedalling) return 'Waiting for pedalling'
    const ridden = `${clock(state.elapsedSeconds)} ridden`
    if (state.completed) return saved ? `${ridden} · saved to History` : ridden
    return `${ridden} · ${state.paused ? 'paused' : 'running'}`
  },

  /** The button: Resume, or Open once the workout is over. */
  action(state: RuntimeState | null): string {
    return state?.completed === true ? 'Open' : 'Resume'
  },
}
