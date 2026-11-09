// Ported one to one from the Swift suite RideBoardTests (40 cases). Each case keeps its Swift name
// (those with the app's name in them have a neutral one, the Swift name in a comment above it) and
// its figures. The ride screen's words and rules: the interval header and target zone, the tiles, the
// footnotes, Skip and +1:00, the timeline and the End sheet.
//
// The Swift `LibraryWorkout.samples` are the curated workouts of the catalog; the Ramp Test
// (FTP-based) is its open-ended test.
import catalogFile from '@openhammy/catalog/catalog.json'
import { parseCatalog } from '@openhammy/domain/catalog'
import { clock } from '@openhammy/domain/format'
import { type LibraryWorkout, profileOf } from '@openhammy/domain/libraryWorkout'
import { wattsPerKilogramText, weightText } from '@openhammy/domain/weight'
import { makeWorkout, steady } from '@openhammy/domain/workout'
import { parsePowerRange } from '@openhammy/ride/ftms'
import { ReadOnlyRideDriver, type RuntimeState } from '@openhammy/ride/runtime'
import type { Figure } from '@openhammy/ride/summary'
import { TestClock } from '@openhammy/ride/testing'
import { describe, expect, it } from 'vitest'
import {
  type RideBoardMessage,
  type RideFTP,
  RideBoard,
  RideEndSummary,
  type RideRecordingState,
  coolDownFlatIndexOf,
  openEndedSpokenProfile,
  rideBoardMessages,
  rideStrip,
  standardZones,
  targetQualifierLabel,
  topClockText,
} from './rideBoard'

const library = parseCatalog(catalogFile).library

function workout(id: string): LibraryWorkout {
  const found = library.find((candidate) => candidate.id === id)
  if (found === undefined) throw new Error(`The catalog has no ${id} workout`)
  return found
}

/** The Ramp Test (FTP-based), `FTPTest.ftpRamp.workoutID`. */
const ftpRampID = 'ftp-test-ramp-ftp'
/** The classic Ramp Test, `FTPTest.ramp.workoutID`. */
const rampID = 'ftp-test-ramp'

const ftp: RideFTP = { watts: 250 }

/** A ride of `workout` at 250 W FTP on a clock the test moves. */
class Ride {
  readonly clock = new TestClock()
  readonly driver: ReadOnlyRideDriver
  readonly board: RideBoard

  constructor(id: string, rideFtp: RideFTP | null = ftp) {
    const chosen = workout(id)
    this.driver = new ReadOnlyRideDriver(profileOf(chosen), rideFtp === null ? null : rideFtp.watts, this.clock.source)
    this.board = new RideBoard(chosen, rideFtp, standardZones)
  }

  state(seconds: number): RuntimeState {
    this.clock.time = seconds
    return this.driver.poll().workout
  }

  skip(): RuntimeState {
    return this.driver.skip().workout
  }
}

const message = (text: string, tone: RideBoardMessage['tone'], identifier: string | null = null): RideBoardMessage => ({ text, tone, identifier })

describe('RideBoardTests', () => {
  // MARK: Header

  it('theHeaderCountsIntervalsAndSaysWhenTheWorkoutIsComplete', () => {
    const ride = new Ride('end')
    expect(ride.board.intervalTitle(ride.state(0))).toBe('Interval 1 of 3')
    expect(ride.board.intervalTitle(ride.skip())).toBe('Interval 2 of 3')
    expect(ride.board.intervalTitle(ride.state(10_000))).toBe('Workout complete')
  })

  it('anOpenEndedTestCountsWithoutATotal', () => {
    const ride = new Ride(ftpRampID)
    expect(ride.board.intervalTitle(ride.state(0))).toBe('Interval 1')
  })

  /** Endurance 60 starts on a ramp from 45% of FTP: zone 1, said in words, not colour alone. */
  it('theTargetZoneIsShownWithItsName', () => {
    const ride = new Ride('end')
    const zone = ride.board.targetZone(ride.state(0))
    expect(zone).not.toBeNull()
    expect(zone?.text).toBe('Z1 · 45%')
    expect(zone?.accessibilityLabel).toBe('Zone 1, Active recovery, 45 percent of FTP')
  })

  it('withoutAnFTPThereIsNoTargetZone', () => {
    const ride = new Ride(rampID, null)
    expect(ride.board.targetZone(ride.state(0))).toBeNull()
  })

  // MARK: Power and clock

  it('livePowerReadsTheMeasuredWattsAndNeverInventsOne', () => {
    expect(RideBoard.powerText(180.4)).toBe('180')
    expect(RideBoard.powerAccessibilityLabel(180.4)).toBe('180 watts')
    expect(RideBoard.powerText(0)).toBe('0')
    expect(RideBoard.powerAccessibilityLabel(0)).toBe('0 watts')
    expect(RideBoard.powerText(null)).toBe('—')
    expect(RideBoard.powerAccessibilityLabel(null)).toBe('No power reading')
  })

  /** Recovery Spin 40 before the first pedal stroke: nothing has run yet. */
  it('beforeTheClockStartsTheBoardShowsTheWholeFirstStep', () => {
    const ride = new Ride('rec')
    const state = ride.state(0)
    expect(RideBoard.elapsedText(state.elapsedSeconds)).toBe('0:00 elapsed')
    expect(RideBoard.leftInStepText(state)).toBe('5:00')
    expect(RideBoard.stepProgressValue(state)).toBe('0 percent')
    const shown = ride.board.shownSteps([])
    expect(topClockText(ride.board.topClock(state, shown))).toBe('40:00 left')
    expect(ride.board.totalText(state, shown)).toBe('40:00 total')
    expect(ride.board.doneText(state, shown)).toBe('0% done')
  })

  it('theClockCountsDownTheStepAndTheWorkout', () => {
    const ride = new Ride('rec')
    const state = ride.state(120)
    expect(RideBoard.elapsedText(state.elapsedSeconds)).toBe('2:00 elapsed')
    expect(RideBoard.leftInStepText(state)).toBe('3:00')
    expect(RideBoard.stepProgressValue(state)).toBe('40 percent')
    const shown = ride.board.shownSteps([0])
    expect(topClockText(ride.board.topClock(state, shown))).toBe('38:00 left')
    expect(ride.board.totalText(state, shown)).toBe('40:00 total')
    expect(ride.board.doneText(state, shown)).toBe('5% done')
  })

  // MARK: Time left in the workout

  /** Recovery Spin 40 is 5:00 steps; the top bar counts the workout down, not the ride up. */
  it('theTopBarCountsTheWorkoutDownAsTheRideGoesOn', () => {
    const ride = new Ride('rec')
    const shown = ride.board.shownSteps([0])
    const first = ride.state(0)
    expect(ride.board.topClock(first, shown)).toEqual({
      time: '40:00',
      word: 'left',
    })
    const later = ride.state(754)
    expect(topClockText(ride.board.topClock(later, shown))).toBe('27:26 left')
    expect(RideBoard.elapsedText(later.elapsedSeconds)).toBe('12:34 elapsed')
  })

  it('timeLeftStandsStillWhilePaused', () => {
    const ride = new Ride('rec')
    const shown = ride.board.shownSteps([0])
    ride.state(100)
    ride.driver.pause()
    const paused = ride.state(400)
    expect(paused.paused).toBe(true)
    expect(topClockText(ride.board.topClock(paused, shown))).toBe('38:20 left')
    ride.driver.resumeWorkout()
    const resumed = ride.state(410)
    expect(topClockText(ride.board.topClock(resumed, shown))).toBe('38:10 left')
  })

  it('plusOneMinuteAddsAMinuteToTheTimeLeft', () => {
    const ride = new Ride('rec')
    const shown = ride.board.shownSteps([0])
    const before = ride.state(60)
    expect(topClockText(ride.board.topClock(before, shown))).toBe('39:00 left')
    const extended = ride.driver.extend(60).workout
    expect(topClockText(ride.board.topClock(extended, shown))).toBe('40:00 left')
    expect(ride.board.totalText(extended, shown)).toBe('41:00 total')
    // Time still runs down at the same pace afterwards.
    expect(topClockText(ride.board.topClock(ride.state(120), shown))).toBe('39:00 left')
  })

  it('skippingAStepTakesItsRemainingTimeOffTheTimeLeft', () => {
    const ride = new Ride('rec')
    const shown = ride.board.shownSteps([0])
    const state = ride.state(120)
    expect(topClockText(ride.board.topClock(state, shown))).toBe('38:00 left')
    const skipped = ride.skip()
    expect(skipped.stepIndex).toBe(1)
    expect(topClockText(ride.board.topClock(skipped, shown))).toBe('35:00 left')
    // What was ridden is not given back: the total shrinks by the skipped three minutes.
    expect(ride.board.totalText(skipped, shown)).toBe('37:00 total')
  })

  it('timeLeftIsZeroOnceTheWorkoutIsOver', () => {
    const ride = new Ride('rec')
    const shown = ride.board.shownSteps([0])
    const over = ride.state(40 * 60 + 30)
    expect(over.completed).toBe(true)
    expect(topClockText(ride.board.topClock(over, shown))).toBe('0:00 left')
    expect(ride.board.doneText(over, shown)).toBe('100% done')
  })

  it('anHourLongWorkoutReadsInHoursOnTheTopBar', () => {
    const ride = new Ride('end')
    const shown = ride.board.shownSteps([0])
    const state = ride.state(30)
    const seconds = profileOf(ride.board.workout).steps.reduce((total, step) => total + step.seconds, 0) - 30
    expect(ride.board.topClock(state, shown).time).toBe(clock(seconds))
    expect(ride.board.topClock(state, shown).word).toBe('left')
  })

  it('intensityReadsAsAPercent', () => {
    expect(RideBoard.intensityText(1)).toBe('100%')
    expect(RideBoard.intensityText(1.01)).toBe('101%')
    expect(RideBoard.intensityText(0.95)).toBe('95%')
  })

  // MARK: Sensor tiles

  it('cadenceSaysWhereItComesFromOrWhyThereIsNone', () => {
    const note = (
      cadence: number | null,
      options: {
        sensor?: boolean
        simulated?: boolean
        trainerReports?: boolean
        sensorPaired?: boolean
      } = {},
    ): string =>
      RideBoard.cadenceNote({
        cadence,
        fromSensor: options.sensor ?? false,
        simulated: options.simulated ?? false,
        trainerReportsCadence: options.trainerReports ?? false,
        cadenceSensorPaired: options.sensorPaired ?? false,
      })
    expect(note(86, { sensor: true, sensorPaired: true })).toBe('Cadence sensor')
    expect(note(90, { trainerReports: true })).toBe('Trainer')
    expect(note(null, { simulated: true })).toBe('No sensor')
    // a trainer that reports no cadence and no sensor
    expect(note(null)).toBe('No sensor')
    expect(note(null, { trainerReports: true })).toBe('No reading')
    expect(note(null, { sensorPaired: true })).toBe('No reading')
    expect(RideBoard.cadenceText(89.6)).toBe('90')
    expect(RideBoard.cadenceText(null)).toBeNull()
  })

  it('heartRateSaysWhetherAStrapIsThere', () => {
    expect(RideBoard.heartRateText(140)).toBe('140')
    expect(
      RideBoard.heartRateNote({
        heartRate: 140,
        simulated: false,
        strapConnected: true,
      }),
    ).toBe('HR strap')
    expect(
      RideBoard.heartRateNote({
        heartRate: null,
        simulated: false,
        strapConnected: true,
      }),
    ).toBe('No reading')
    expect(
      RideBoard.heartRateNote({
        heartRate: null,
        simulated: false,
        strapConnected: false,
      }),
    ).toBe('No strap')
    expect(
      RideBoard.heartRateNote({
        heartRate: null,
        simulated: true,
        strapConnected: true,
      }),
    ).toBe('No strap')
  })

  /** 180 W at 72 kg is 2.50 W/kg, under the weight in the rider's unit. */
  it('wattsPerKiloUsesTheRidersWeightAtTheStart', () => {
    const weight = { kilograms: 72 }
    expect(RideBoard.wattsPerKilogram(180, weight)).toBe(wattsPerKilogramText(2.5))
    expect(RideBoard.weightNote(weight, 'metric')).toBe(weightText('metric', 72))
    expect(RideBoard.weightNote(weight, 'metric').endsWith(' kg')).toBe(true)
    expect(RideBoard.weightNote(weight, 'imperial').endsWith(' lb')).toBe(true)
  })

  it('withoutAWeightOrAPowerThereIsNoWattsPerKilo', () => {
    const weight = { kilograms: 72 }
    expect(RideBoard.wattsPerKilogram(180, null)).toBeNull()
    expect(RideBoard.wattsPerKilogram(null, weight)).toBeNull()
    expect(RideBoard.weightNote(null, 'metric')).toBe('No weight')
  })

  it('aTappedTileNamesItsSourceAndItsState', () => {
    expect(RideBoard.sourceState('Van Rysel D100', 'Connected')).toBe('Van Rysel D100 · Connected')
    expect(RideBoard.sourceState(null, 'Looking')).toBe('Looking')
    expect(RideBoard.sourceState(null, null)).toBe('Not paired')
  })

  // MARK: Messages

  const range = (minimum = 0, maximum = 1000) => {
    const bytes = (value: number): number[] => [value & 0xff, (value >> 8) & 0xff]
    return parsePowerRange([...bytes(minimum), ...bytes(maximum), 1, 0])
  }

  // Swift: aControlFailureShowsOnlyWhileHammyControlsResistance
  it('aControlFailureShowsOnlyWhileTheAppControlsResistance', () => {
    const failure = 'Trainer refused or failed a command · Close other cycling apps · Retrying'
    expect(rideBoardMessages({ controlFailure: failure, controlsResistance: true })).toEqual([message(failure, 'danger')])
    expect(rideBoardMessages({ controlFailure: failure, controlsResistance: false })).toEqual([])
  })

  it('aRefusedReleaseIsSaidDuringTheEffort', () => {
    const messages = rideBoardMessages({
      inFreeEffort: true,
      freeEffort: 'failed',
    })
    expect(messages).toHaveLength(1)
    expect(messages[0]?.identifier).toBe('free-effort-release-failed')
    expect(messages[0]?.tone).toBe('danger')
    expect(messages[0]?.text.endsWith("This test won't suggest an FTP.")).toBe(true)
    expect(rideBoardMessages({ inFreeEffort: true, freeEffort: 'released' })).toEqual([])
    expect(rideBoardMessages({ inFreeEffort: false, freeEffort: 'failed' })).toEqual([])
  })

  it('targetsBeyondTheTrainersRangeAreHeldAtItsLimit', () => {
    const limits = range(50, 400)
    expect(
      rideBoardMessages({
        controlsResistance: true,
        trainerRange: limits,
        target: 500,
      }),
    ).toEqual([message('The trainer holds this target at 400 W, its limit.', 'neutral')])
    expect(
      rideBoardMessages({
        controlsResistance: true,
        trainerRange: limits,
        target: 300,
      }),
    ).toEqual([])
    expect(
      rideBoardMessages({
        controlsResistance: true,
        trainerRange: limits,
        requested: 40,
      }),
    ).toEqual([message("The trainer's idle floor is 50 W, its lowest setting.", 'neutral')])
    // a read-only trainer holds nothing
    expect(
      rideBoardMessages({
        controlsResistance: false,
        trainerRange: limits,
        target: 500,
      }),
    ).toEqual([])
  })

  it('errorsAndARecordingFailureAreListedLast', () => {
    const messages = rideBoardMessages({
      error: 'Invalid time',
      recordingFailure: 'Recording stopped: simulated write failure',
    })
    expect(messages).toEqual([message('Invalid time', 'danger'), message('Recording stopped: simulated write failure', 'danger', 'ride-recording-failure')])
  })

  // MARK: Controls

  it('skipActsOnlyWhileTheClockRunsAndNeverOnTheLastStep', () => {
    const ride = new Ride('end')
    const first = ride.state(10)
    expect(ride.board.canSkip(first, false)).toBe(true)
    expect(ride.board.canSkip(first, true)).toBe(false)
    ride.skip()
    const last = ride.skip()
    expect(last.stepIndex).toBe(2)
    // the last step ends with End
    expect(ride.board.canSkip(last, false)).toBe(false)
    const paused = ride.driver.pause().workout
    expect(ride.board.canSkip(paused, false)).toBe(false)
    expect(RideBoard.canExtend(paused, false)).toBe(false)
    const resumed = ride.driver.resumeWorkout().workout
    expect(RideBoard.canExtend(resumed, false)).toBe(true)
    expect(RideBoard.canExtend(resumed, true)).toBe(false)
  })

  /** A one-step workout's only step is its last: it can't be skipped. */
  it('aOneStepWorkoutCannotBeSkipped', () => {
    const single: LibraryWorkout = {
      id: 'one',
      name: 'One',
      focus: 'Custom',
      detail: '',
      document: makeWorkout([steady(300, 0.5)]),
      test: null,
      openEnded: false,
      curated: false,
    }
    const testClock = new TestClock()
    const driver = new ReadOnlyRideDriver(profileOf(single), 250, testClock.source)
    const board = new RideBoard(single, ftp, standardZones)
    expect(board.canSkip(driver.poll().workout, false)).toBe(false)
  })

  // MARK: Timeline

  it('theNextStepIsNamedByZoneLengthAndTargetThenFinish', () => {
    const ride = new Ride('end')
    const start = ride.state(0)
    expect(ride.board.nextDescription(start)).toBe('Endurance · 50:00 · 170 W')
    ride.skip()
    const last = ride.skip()
    expect(ride.board.nextDescription(last)).toBe('Finish')
    expect(ride.board.nextDescription(ride.state(10_000))).toBeNull()
  })

  it('targetsFollowTheIntensityAndRampsShowBothEnds', () => {
    const board = new RideBoard(workout('end'), ftp, standardZones)
    expect(board.stepDescription(0, 1)).toBe('Active recovery · 5:00 · 113–163 W')
    expect(board.stepDescription(1, 1.01)).toBe('Endurance · 50:00 · 172 W')
  })

  /** A timeline tap names a step still to come, never the current or an earlier one, and never skips. */
  it('aTapOnTheTimelineNamesOnlyAFutureStep', () => {
    const ride = new Ride('end')
    const state = ride.state(10)
    const shown = ride.board.shownSteps([0])
    expect(RideBoard.peek(0.99, state, shown)).toBe(2)
    expect(RideBoard.peek(0.5, state, shown)).toBe(1)
    // the current step
    expect(RideBoard.peek(0.01, state, shown)).toBeNull()
    expect(ride.board.peekText(2, 1)).toBe('Interval 3 · Active recovery · 5:00 · 125 W')
    const later = ride.skip()
    // now the current step
    expect(RideBoard.peek(0.5, later, shown)).toBeNull()
  })

  it('thePlayheadFollowsTheStepAndIsSpoken', () => {
    const ride = new Ride('end')
    const shown = ride.board.shownSteps([0])
    const skipped = ride.skip()
    expect(RideBoard.progress(skipped, shown).position).toBe(300)
    const value = ride.board.accessibilityValue(skipped, shown)
    expect(value.startsWith('Interval 1, Active recovery · 5:00 · 113–163 W; Interval 2, ')).toBe(true)
    expect(value.endsWith('; Profile position 5:00')).toBe(true)
    const last = ride.skip()
    expect(ride.board.accessibilityValue(last, shown).endsWith('; Profile position 55:00')).toBe(true)
  })

  it('segmentsCarryTheirZonesAndFixedWattsWithoutAnFTPHaveNone', () => {
    const board = new RideBoard(workout('end'), ftp, standardZones)
    const segments = board.segments(profileOf(board.workout).steps)
    expect(segments.map((segment) => segment.zone)).toEqual([1, 2, 1])
    expect(segments[1]?.startIntensity).toBe(0.68)
    const watts: LibraryWorkout = {
      id: 'w',
      name: 'Watts',
      focus: 'Custom',
      detail: '',
      document: makeWorkout([steady(60, 100), steady(60, 220)], 'absolute'),
      test: null,
      openEnded: false,
      curated: false,
    }
    const noFTP = new RideBoard(watts, null, standardZones)
    const drawn = noFTP.segments(profileOf(watts).steps)
    expect(drawn.map((segment) => segment.zone)).toEqual([null, null])
    // the tallest block is drawn at 110%
    expect(Math.abs((drawn[1]?.startIntensity ?? 0) - 1.1)).toBeLessThan(1e-9)
    expect(noFTP.stepDescription(1, 1)).toBe('Interval 2 · 1:00 · 220 W')
  })

  it('theOpenEndedTestHasNoTimeToGoUntilItsCoolDown', () => {
    const ride = new Ride(ftpRampID)
    const warmUp = ride.state(10)
    const shown = ride.board.shownSteps([0])
    expect(ride.board.isOpenEndedNow(warmUp)).toBe(true)
    // There is no end to count down to: the top bar keeps to the time ridden.
    expect(ride.board.topClock(warmUp, shown)).toEqual({
      time: '0:10',
      word: 'elapsed',
    })
    expect(ride.board.totalText(warmUp, shown)).toBe('Until you stop')
    expect(ride.board.doneText(warmUp, shown)).toBe('Until you stop')
    const coolDown = coolDownFlatIndexOf(ride.board.workout)
    expect(coolDown).toBeDefined()
    const cooling = ride.driver.skipTo(coolDown as number).workout
    expect(ride.board.isOpenEndedNow(cooling)).toBe(false)
    expect(ride.board.topClock(cooling, shown).word).toBe('left')
    expect(ride.board.totalText(cooling, shown).endsWith(' total')).toBe(true)
    const spoken = openEndedSpokenProfile(ride.board.workout)
    expect(spoken).toBeDefined()
    expect(ride.board.accessibilityValue(warmUp, shown).startsWith(spoken as string)).toBe(true)
  })

  it('theWideAxisMarksTheQuarters', () => {
    expect(RideBoard.axisMarks(3600).map((mark) => mark.text)).toEqual(['0', '15′', '30′', '45′', '1:00:00'])
    expect(RideBoard.axisMarks(3600).map((mark) => mark.fraction)).toEqual([0, 0.25, 0.5, 0.75, 1])
  })

  it('theTargetTileSaysHowTheTargetReads', () => {
    expect(targetQualifierLabel('none')).toBe('Target')
    expect(targetQualifierLabel('onHold')).toBe('Target · on hold')
    expect(targetQualifierLabel('returning')).toBe('Target · returning')
    expect(targetQualifierLabel('freeEffort')).toBe('Target · free effort')
  })

  // MARK: End sheet

  function summary(
    recording: RideRecordingState,
    options: {
      waiting?: boolean
      step?: number | null
      stress?: Figure | null
      kilocalories?: number | null
      coolDown?: boolean
      workout?: string
    } = {},
  ): RideEndSummary {
    return new RideEndSummary({
      recording,
      waitingForPedalling: options.waiting ?? false,
      elapsedSeconds: 1830,
      stepIndex: options.step === undefined ? 1 : options.step,
      workout: workout(options.workout ?? 'end'),
      stress: options.stress ?? null,
      kilocalories: options.kilocalories ?? null,
      offersCoolDown: options.coolDown ?? false,
    })
  }

  it('endingBeforePedallingSavesNothing', () => {
    const end = summary('none', { waiting: true })
    expect(end.endTitle).toBe('End without saving')
    expect(end.message).toBe("The workout hasn't started, so nothing has been recorded.")
  })

  /** The End sheet offers no discard: ending a recording ride saves it. */
  it('endingARecordingRideSavesWhatWasRidden', () => {
    const end = summary('recording', { stress: { value: 44.4 } })
    expect(end.endTitle).toBe('End and save')
    expect(end.message).toBe('30:30 ridden · interval 2 of 3 · 44 TSS so far. Ending saves what you rode; openHammy never throws a ride away on its own.')
  })

  /** The sheet lists the energy spent so far beside the training stress. */
  it('theEndSheetListsTheKilocaloriesSoFar', () => {
    const both = summary('recording', {
      stress: { value: 44.4 },
      kilocalories: 351.6,
    })
    expect(both.message).toBe(
      '30:30 ridden · interval 2 of 3 · 44 TSS · 352 kcal so far. Ending saves what you rode; openHammy never throws a ride away on its own.',
    )
    const young = summary('recording', {
      stress: { unavailable: 'tooShort' },
      kilocalories: 12.2,
    })
    expect(young.message.startsWith('30:30 ridden · interval 2 of 3 · no TSS yet (ride under 1 min) · 12 kcal so far. ')).toBe(true)
    expect(summary('recording', { stress: { value: 44.4 } }).message).not.toContain('kcal')
    expect(summary('recording', { kilocalories: 0 }).message.startsWith('30:30 ridden · interval 2 of 3 · 0 kcal so far. ')).toBe(true)
  })

  it('aStoppedRecordingIsKeptForRecovery', () => {
    const end = summary('keptUnfinished')
    expect(end.endTitle).toBe('End ride')
    expect(end.message.startsWith('Recording stopped.')).toBe(true)
    expect(end.message).not.toContain("Recording isn't available")
    expect(summary('none').message).toBe("Recording isn't available. This ride won't appear in History.")
  })

  it('aStoppedRecordingNamesTheDeviceItStaysOn', () => {
    expect(summary('keptUnfinished').message).toContain('stays on this iPhone,')
    const mac = new RideEndSummary({
      recording: 'keptUnfinished',
      waitingForPedalling: false,
      elapsedSeconds: 1830,
      stepIndex: 1,
      workout: workout('end'),
      stress: null,
      offersCoolDown: false,
      deviceName: 'Mac',
    })
    expect(mac.message).toContain('stays on this Mac, and you can save it after ending.')
    expect(mac.message).not.toContain('iPhone')
  })

  it('theOpenEndedEffortOffersItsCoolDown', () => {
    const end = summary('recording', {
      step: 4,
      coolDown: true,
      workout: ftpRampID,
    })
    expect(end.message).toBe(
      '30:30 ridden · interval 5. Start the cool-down to finish the test, or end the ride now. Ending saves what you rode; openHammy never throws a ride away on its own.',
    )
  })

  // MARK: The strip behind the tabs

  it('theStripSaysTheRideRunsBehindTheTabs', () => {
    const ride = new Ride('end')
    expect(rideStrip.detail(null, false, false)).toBe('Starting')
    const waiting = ride.state(0)
    expect(rideStrip.detail(waiting, true, false)).toBe('Waiting for pedalling')
    const running = ride.state(90)
    expect(rideStrip.title(running)).toBe('Ride in progress')
    expect(rideStrip.detail(running, false, false)).toBe('1:30 ridden · running')
    expect(rideStrip.action(running)).toBe('Resume')
    const paused = ride.driver.pause().workout
    expect(rideStrip.detail(paused, false, false)).toBe('1:30 ridden · paused')
    ride.driver.resumeWorkout()
    const over = ride.state(10_000)
    expect(rideStrip.title(over)).toBe('Ride complete')
    expect(rideStrip.action(over)).toBe('Open')
    expect(rideStrip.detail(over, false, true).endsWith(' ridden · saved to History')).toBe(true)
    expect(rideStrip.detail(over, false, false).endsWith(' ridden')).toBe(true)
  })
})
