// What the ride screen reads, worked out from the engine and the sensors in one place: the status
// (chip, card, line under the power, target label), the board's figures, the footnotes and which
// controls act. Every word comes from the ported presentation modules; this only gathers their inputs.
// Pure: it reads, and holds nothing, so the screen can never show a state the ride isn't in.

import type { WeightEntry } from '@openhammy/domain/details'
import type { UnitSystem } from '@openhammy/domain/weight'
import type { HeartRateTrace } from '@openhammy/ride/heartRateTrace'
import type { RuntimeState } from '@openhammy/ride/runtime'
import { RideBoard, type RideBoardMessage, type Shown, type TopClock, rideBoardMessages } from './rideBoard'
import { isControlAvailable } from './rideControls'
import type { RideEngineView, RideSensorsView } from './rideEngineView'
import { type RideStatus, rideStatusOf } from './rideStatus'
import { type ProfileSegment, isFreeRide } from '@openhammy/domain/libraryWorkout'

/** What the rider's profile adds to the board: their weight at the start (W/kg) and the unit it is shown in. */
export interface RiderFigures {
  readonly weight: WeightEntry | null
  readonly unit: UnitSystem
}

export interface SensorTile {
  /** The number, or null without a reading. */
  readonly value: string | null
  /** Under it: where the reading comes from, or why there is none. */
  readonly note: string
}

export interface ControlStates {
  readonly pause: { readonly enabled: boolean; readonly paused: boolean }
  readonly decrease: boolean
  readonly increase: boolean
  readonly extend: boolean
  readonly skip: boolean
}

/** The virtual gear control, which takes the Intensity pair's place while the rider sets the resistance. */
export interface GearControls {
  /** "Gear 12 of 24". */
  readonly text: string
  readonly easier: boolean
  readonly harder: boolean
}

export interface RideModel {
  readonly state: RuntimeState | null
  readonly status: RideStatus
  readonly board: RideBoard
  readonly shown: Shown
  readonly segments: readonly ProfileSegment[]
  readonly topClock: TopClock | null
  readonly intervalTitle: string
  readonly targetZone: { readonly text: string; readonly accessibilityLabel: string } | null
  readonly targetText: string | null
  readonly power: number | null
  readonly powerText: string
  readonly powerLabel: string
  readonly leftInStep: string
  readonly stepFraction: number
  readonly stepProgressValue: string
  readonly intensityText: string
  readonly cadence: SensorTile
  readonly heartRate: SensorTile
  readonly wattsPerKilogram: SensorTile
  readonly calories: SensorTile
  readonly messages: readonly RideBoardMessage[]
  readonly controls: ControlStates
  /** Set while the rider can shift virtual gears. */
  readonly gears: GearControls | null
  /** A free ride has no steps, targets or profile to show. */
  readonly freeRide: boolean
  /** The playhead's place on the timeline, 0...1, and the timeline's words. */
  readonly playhead: number
  readonly totalText: string
  readonly timelineLabel: string
  /** The heart rate read so far, and whether a strap is connected: with one the profile carries the line; without, it is as it always was. */
  readonly heartRateTrace: HeartRateTrace
  readonly powerTrace: readonly number[]
  readonly strapConnected: boolean
  readonly waitingForPedalling: boolean
  readonly completed: boolean
}

/** The model for one render. `now` is the engine's monotonic clock, in seconds, for "Clock running · 0:21". */
export function rideModelOf(engine: RideEngineView, sensors: RideSensorsView, figures: RiderFigures, now: number): RideModel {
  const state = engine.snapshot?.workout ?? null
  const board = new RideBoard(engine.workout, engine.ftp)
  const shown = board.shownSteps(engine.enteredSteps)
  const waiting = engine.waitingForPedalling
  const power = sensors.readings.power ?? null
  const planner = engine.erg?.planner ?? null
  const controlFailure = sensors.controlFailure
  const simulated = engine.source === 'simulated'
  const freeRide = isFreeRide(engine.workout)
  // A free ride on a trainer that only reads has nothing to release, so it reads as an ordinary ride without targets.
  const inFreeEffort = engine.inFreeEffort && (engine.controlsResistance || !freeRide)
  // A free ride block in a structured workout: not the whole free ride, and not the 20-minute test's effort.
  const freeBlock = !freeRide && inFreeEffort && engine.workout.test !== 'twentyMinute'
  const gearState = engine.gearState
  const gears: GearControls | null =
    gearState === undefined || waiting || state?.completed === true
      ? null
      : { text: `Gear ${gearState.gear} of ${gearState.count}`, easier: gearState.canShiftDown, harder: gearState.canShiftUp }
  const status = rideStatusOf({
    source: engine.source,
    controlsResistance: engine.controlsResistance,
    waitingForPedalling: waiting,
    inFreeEffort,
    freeRide,
    freeBlock,
    freeEffort: engine.freeEffortRelease.state,
    trainerConnected: sensors.trainerConnected,
    controlFailed: controlFailure !== undefined,
    planner,
    trainerRange: sensors.capabilities.range ?? null,
    state,
    // "Saved to History" is for a ride this screen knows History lists. The ride is uploaded after it ends, so while it runs it is only kept on this device.
    saved: false,
    power,
    next: state === null || freeRide ? null : board.nextDescription(state),
    now,
  })

  const cadence = sensors.readings.cadence ?? null
  const heartRate = sensors.readings.heartRate ?? null
  const kilocalories = engine.energy.kilocalories ?? null
  const wattsPerKilogram = RideBoard.wattsPerKilogram(power, figures.weight)
  const base = {
    state,
    status,
    board,
    shown,
    segments: board.segments(shown.laidOut),
    power,
    powerText: RideBoard.powerText(power),
    powerLabel: RideBoard.powerAccessibilityLabel(power),
    cadence: {
      value: RideBoard.cadenceText(cadence),
      note: RideBoard.cadenceNote({
        cadence,
        fromSensor: sensors.cadenceSource === 'sensor',
        simulated,
        trainerReportsCadence: sensors.trainerReportsCadence,
        cadenceSensorPaired: sensors.pairedName('cadence') !== undefined,
      }),
    },
    heartRate: {
      value: RideBoard.heartRateText(heartRate),
      note: RideBoard.heartRateNote({ heartRate, simulated, strapConnected: sensors.isConnected('heartRate') }),
    },
    wattsPerKilogram: { value: wattsPerKilogram, note: RideBoard.weightNote(figures.weight, figures.unit) },
    calories: { value: RideBoard.kilocaloriesText(kilocalories), note: 'Energy' },
    messages: rideBoardMessages({
      controlFailure: controlFailure ?? null,
      controlsResistance: engine.controlsResistance,
      inFreeEffort,
      freeRide,
      freeBlock,
      freeEffort: engine.freeEffortRelease.state,
      trainerRange: sensors.capabilities.range ?? null,
      target: freeRide ? null : (state?.currentTarget?.watts ?? null),
      requested: freeRide ? null : (planner?.request.watts ?? null),
      error: engine.error,
      recordingFailure: engine.recorder?.failure ?? null,
    }),
    heartRateTrace: engine.heartRateTrace,
    powerTrace: engine.powerTrace,
    strapConnected: engine.source === 'trainer' && sensors.isConnected('heartRate'),
    waitingForPedalling: waiting,
    completed: state?.completed === true,
    gears,
    freeRide,
  }
  if (state === null) {
    return {
      ...base,
      topClock: null,
      intervalTitle: '',
      targetZone: null,
      targetText: null,
      leftInStep: '',
      stepFraction: 0,
      stepProgressValue: '',
      intensityText: RideBoard.intensityText(1),
      controls: { pause: { enabled: false, paused: false }, decrease: false, increase: false, extend: false, skip: false },
      playhead: 0,
      totalText: '',
      timelineLabel: '',
    }
  }
  const { position } = RideBoard.progress(state, shown)
  const last = shown.laidOut.at(-1)
  const total = last === undefined ? 0 : last.startSeconds + last.seconds
  return {
    ...base,
    topClock: board.topClock(state, shown),
    intervalTitle: board.intervalTitle(state),
    targetZone: freeRide ? null : board.targetZone(state),
    targetText: freeRide ? null : RideBoard.targetText(state),
    leftInStep: RideBoard.leftInStepText(state),
    stepFraction: RideBoard.stepFraction(state),
    stepProgressValue: RideBoard.stepProgressValue(state),
    intensityText: RideBoard.intensityText(state.intensityBias),
    controls: {
      pause: { enabled: isControlAvailable('pauseOrResume', state, waiting), paused: state.paused },
      decrease: !freeRide && isControlAvailable('decreaseIntensity', state, waiting),
      increase: !freeRide && isControlAvailable('increaseIntensity', state, waiting),
      extend: !freeRide && RideBoard.canExtend(state, waiting),
      skip: !freeRide && board.canSkip(state, waiting),
    },
    playhead: total > 0 ? Math.min(1, Math.max(0, position / total)) : 0,
    totalText: board.totalText(state, shown),
    timelineLabel: board.accessibilityValue(state, shown),
  }
}
