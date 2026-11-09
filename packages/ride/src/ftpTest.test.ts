// Ported one to one from the Swift suite FTPTestTests (38 cases; the one that runs for five riders is
// an `it.each` over the same five FTPs). Each case keeps its Swift name and its figures. Times are
// Unix seconds.
//
// What differs from Swift, all forced by the platform: the Swift stores write files, so the accept
// and dismiss cases run on an in-memory profile and `MemoryFtpDecisionStorage` (a failed profile write
// is a profile that throws, the unsupported file version is the stored text), and the event kinds
// round-trip through the journal's raw values instead of `Codable`.
//
// After the Swift cases come the tests of what only this port has: the test workouts against the
// catalog the Library shows, and a test ride that no catalog workout matches.
import catalogFile from '@openhammy/catalog/catalog.json'
import { parseCatalog } from '@openhammy/domain/catalog'
import { FtpProfile, type FtpEntry, timestampOf } from '@openhammy/domain'
import { laidOut, targetEnds } from '@openhammy/domain/workout'
import { profileOf } from '@openhammy/domain/libraryWorkout'
import { describe, expect, it } from 'vitest'
import {
  FtpSuggestionError,
  FtpSuggestionStore,
  type FtpProfileWriter,
  FtpTest,
  type FtpTestOutcome,
  type FtpTestSuggestion,
  type FtpTestUnavailable,
  MemoryFtpDecisionStorage,
  evaluateFtpTest,
  ftpTestUnavailableText,
} from './ftpTest'
import { rideEventKind, rideEventRawValue } from './journal'
import type { RideEventEntry, RideEventKind, RideSampleEntry } from './recorder'
import { type Optional, rideEvent, rideOf, rideSample } from './rideFixtures'
import type { RideRecord } from './summary'

const start = 1_700_000_000

/** One sample per elapsed second from 0, so N+1 samples cover N seconds. A missing power is a second with no reading. */
function ride(test: FtpTest | undefined, power: readonly Optional[], events: readonly RideEventEntry[] = [], extra: readonly RideSampleEntry[] = []): RideRecord {
  const samples = power.map((reading, second) => rideSample(start + second, { power: reading, elapsed: second }))
  return rideOf({
    startedAt: new Date(start * 1000),
    ftpWatts: 250,
    ...(test === undefined ? {} : { context: { workoutId: test.workoutId, workoutName: test.name, plannedSeconds: 3_600, source: 'trainer' as const } }),
    samples: [...samples, ...extra],
    events,
  })
}

function suggestionOf(outcome: FtpTestOutcome | undefined): FtpTestSuggestion | undefined {
  return outcome?.kind === 'suggestion' ? outcome.suggestion : undefined
}

const unavailable = (reason: FtpTestUnavailable): FtpTestOutcome => ({ kind: 'unavailable', reason })
const outcomeOf = (record: RideRecord): FtpTestOutcome | undefined => evaluateFtpTest(record)?.outcome
const repeat = <Value>(value: Value, count: number): Value[] => Array.from({ length: count }, () => value)
const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, index) => from + index)
const steady = (value: number) => ({ kind: 'steady', value })

describe('FTPTestTests', () => {
  // MARK: Workouts

  it('classicRampStepsRiseTwentyWattsAndEndAtTheFiveHundredWattStep', () => {
    const flat = FtpTest.ramp.flattened()
    expect(flat.mode).toBe('absolute')
    expect(flat.steps[0]?.seconds).toBe(300)
    expect(flat.steps[0]?.target).toEqual(steady(100))
    expect(flat.steps.at(-1)?.seconds).toBe(300)
    expect(flat.steps.at(-1)?.target).toEqual(steady(80))
    const steps = flat.steps.slice(1, -1)
    expect(steps).toHaveLength(20)
    steps.forEach((step, index) => {
      expect(step.seconds).toBe(60)
      expect(step.target).toEqual(steady(120 + 20 * index))
    })
    expect(steps.at(-1)?.target).toEqual(steady(500))
    expect(FtpTest.ramp.freeEffortFlatIndices.size).toBe(0)
    // Nothing of the open-ended machinery applies to it.
    expect(FtpTest.ramp.isOpenEnded).toBe(false)
    expect(FtpTest.ramp.effortFlatIndices).toHaveLength(0)
    expect(FtpTest.ramp.coolDownFlatIndex).toBeUndefined()
    expect(FtpTest.ramp.previewFlatIndices).toBeUndefined()
    expect(FtpTest.ramp.rideFlatIndices([0, 1, 2])).toBeUndefined()
    expect(FtpTest.ramp.ridesWithoutFtp).toBe(true)
    expect(FtpTest.ramp.name).toBe('Ramp Test')
  })

  it('ftpRampStepsAreSharesOfFTPRisingFourPercentWithNoTopBelowTheCeiling', () => {
    const flat = FtpTest.ftpRamp.flattened()
    expect(flat.mode).toBe('relative')
    expect(flat.steps[0]?.seconds).toBe(300)
    expect(flat.steps[0]?.target).toEqual(steady(0.45))
    const efforts = FtpTest.ftpRamp.effortFlatIndices.map((index) => flat.steps[index]!)
    expect(efforts).toHaveLength(88)
    efforts.forEach((step, index) => {
      expect(step.seconds).toBe(60)
      const share = 0.5 + 0.04 * index
      expect(step.target).toEqual(steady(share))
      // Each step starts one minute after the one before it, after the 5:00 warm-up.
      expect(step.startSeconds).toBe(300 + 60 * index)
    })
    // Far above where any rider fails (about 133% of FTP), and at most the ceiling.
    const top = efforts.at(-1)!.target
    expect(top.kind).toBe('steady')
    const share = targetEnds(efforts.at(-1)!)[0]
    expect(share > 3.9 && share <= 4).toBe(true)
    expect(FtpTest.ftpRamp.freeEffortFlatIndices.size).toBe(0)
    expect(FtpTest.ftpRamp.ridesWithoutFtp).toBe(false)
  })

  it('ftpRampCoolDownFollowsTheLastStepAtFortyPercent', () => {
    const flat = FtpTest.ftpRamp.flattened()
    const coolDown = FtpTest.ftpRamp.coolDownFlatIndex!
    expect(coolDown).toBe(flat.steps.length - 1)
    expect(flat.steps[coolDown]?.seconds).toBe(300)
    expect(flat.steps[coolDown]?.target).toEqual(steady(0.4))
    expect(FtpTest.twentyMinute.coolDownFlatIndex).toBeUndefined()
  })

  // A rider whose FTP is right holds about ftp / 0.75 for a minute, and fails the next step.
  it.each([150, 200, 250, 300, 350])('ftpRampFailsAtAboutTwentyMinutesOfRampForARiderWhoseFTPIsRight (%d W)', (ftp) => {
    const flat = FtpTest.ftpRamp.flattened()
    const best = ftp / FtpTest.rampFactor
    const holdable = FtpTest.ftpRamp.effortFlatIndices.filter((index) => {
      const target = flat.steps[index]!.target
      return target.kind === 'steady' && target.value * ftp <= best
    })
    expect(holdable.length >= 18 && holdable.length <= 22, `${holdable.length} minutes at ${ftp} W`).toBe(true)
  })

  it('onlyTheFTPBasedRampIsOpenEnded', () => {
    expect(FtpTest.ftpRamp.isOpenEnded).toBe(true)
    expect(FtpTest.ramp.isOpenEnded).toBe(false)
    expect(FtpTest.twentyMinute.isOpenEnded).toBe(false)
    expect(FtpTest.isOpenEnded(FtpTest.ftpRamp.workoutId)).toBe(true)
    expect(FtpTest.isOpenEnded(FtpTest.ramp.workoutId)).toBe(false)
    expect(FtpTest.isOpenEnded(FtpTest.twentyMinute.workoutId)).toBe(false)
    expect(FtpTest.isOpenEnded('endurance-60')).toBe(false)
    expect(FtpTest.ftpRamp.riseDescription).toBe('+4% of FTP every minute')
    expect(FtpTest.ramp.riseDescription).toBeUndefined()
    expect(FtpTest.ftpRamp.name).toBe('Ramp Test (FTP-based)')
    expect(FtpTest.withWorkoutId('ftp-test-ramp-ftp')).toBe(FtpTest.ftpRamp)
    expect(FtpTest.withWorkoutId('ftp-test-ramp')).toBe(FtpTest.ramp)
    expect(new Set(FtpTest.allCases.map((test) => test.workoutId)).size).toBe(FtpTest.allCases.length)
  })

  it('endingTheEffortGoesToTheCoolDownFromAnyFTPRampStep', () => {
    const ramp = FtpTest.ftpRamp
    const coolDown = ramp.coolDownFlatIndex!
    for (const index of [1, 2, 20, 21, 50, ramp.effortFlatIndices.at(-1)!]) {
      expect(ramp.coolDownStep(index)).toBe(coolDown)
    }
    // Not from the warm-up or from the cool-down itself, and not for the other tests.
    expect(ramp.coolDownStep(0)).toBeUndefined()
    expect(ramp.coolDownStep(coolDown)).toBeUndefined()
    expect(FtpTest.ramp.coolDownStep(5)).toBeUndefined()
    expect(FtpTest.twentyMinute.coolDownStep(3)).toBeUndefined()
  })

  it('ftpRampPreviewDrawsTheWarmUpAndFirstTwentyStepsLaidEndToEnd', () => {
    const ramp = FtpTest.ftpRamp
    const flat = ramp.flattened()
    const indices = ramp.previewFlatIndices!
    const drawn = laidOut(flat, indices)
    expect(drawn).toHaveLength(21)
    expect(drawn[0]?.target).toEqual(steady(0.45))
    expect(drawn.at(-1)?.target).toEqual(steady(0.5 + 0.04 * 19))
    const last = drawn.at(-1)!
    expect(last.startSeconds + last.seconds).toBe(FtpTest.warmUpSeconds + 20 * FtpTest.rampStepSeconds)
    expect(FtpTest.twentyMinute.previewFlatIndices).toBeUndefined()
  })

  it('ftpRampRideWindowShowsStepsRiddenAndTheNextFive', () => {
    const ramp = FtpTest.ftpRamp
    const lastEffort = ramp.effortFlatIndices.at(-1)!
    const coolDown = ramp.coolDownFlatIndex!
    // In the warm-up: the warm-up and the first five steps.
    expect(ramp.rideFlatIndices([0])).toEqual(range(0, 5))
    // At the tenth step (index 10): every step ridden and five more.
    expect(ramp.rideFlatIndices(range(0, 10))).toEqual(range(0, 15))
    // Near the ceiling the window stops at the last listed step, never the cool-down.
    expect(ramp.rideFlatIndices(range(0, lastEffort - 2))).toEqual(range(0, lastEffort))
    expect(FtpTest.twentyMinute.rideFlatIndices([0, 1])).toBeUndefined()
    // Ending the effort at index 10 jumps to the cool-down: the steps ridden, then the cool-down.
    const indices = ramp.rideFlatIndices([...range(0, 10), coolDown])!
    expect(indices).toEqual([...range(0, 10), coolDown])
    const drawn = laidOut(ramp.flattened(), indices)
    expect(drawn.at(-1)?.startSeconds).toBe(FtpTest.warmUpSeconds + 10 * FtpTest.rampStepSeconds)
    expect(drawn.at(-1)?.target).toEqual(steady(0.4))
  })

  it('twentyMinuteEffortIsOneFreeStepAfterWarmupAndOpeners', () => {
    const flat = FtpTest.twentyMinute.flattened()
    expect(flat.mode).toBe('relative')
    const free = FtpTest.twentyMinute.freeEffortFlatIndices
    expect(free.size).toBe(1)
    const effort = flat.steps[[...free][0]!]!
    expect(effort.seconds).toBe(1_200)
    expect(effort.sourcePath).toEqual([3])
    // Warm-up ramp 10:00, three one-minute openers each with a one-minute recovery, then 5:00.
    expect(effort.startSeconds).toBe(600 + 360 + 300)
    expect(flat.steps[0]?.target).toEqual({ kind: 'ramp', from: 0.5, to: 0.75 })
    expect(flat.steps.at(-1)?.seconds).toBe(600)
  })

  it('workoutIDsMapBackToTheirTest', () => {
    for (const test of FtpTest.allCases) expect(FtpTest.withWorkoutId(test.workoutId)).toBe(test)
    expect(FtpTest.withWorkoutId('end')).toBeUndefined()
  })

  // MARK: Ramp

  /** Warm-up 300 s at 100 W, then the 120 W step and up, one minute each, ending at `lastWatts`. */
  function rampPower(lastWatts: number): Optional[] {
    const power: Optional[] = repeat(100, 301) // seconds 0...300
    for (let watts = 120; watts <= lastWatts; watts += 20) power.push(...repeat(watts, 60))
    return power
  }

  it('rampSuggestsSeventyFivePercentOfBestMinute', () => {
    // Steps 120...300 W ridden in full: the best recorded minute is the last, at 300 W.
    const result = suggestionOf(outcomeOf(ride(FtpTest.ramp, rampPower(300))))
    expect(result?.watts).toBe(225)
    expect(result?.measuredWatts).toBe(300)
    expect(result?.coverage).toBe(1)
    expect(result?.windowStart).toBe(840)
  })

  it('classicRampBestMinuteTopsOutAtItsFiveHundredWattStep', () => {
    // The classic ramp ends at its 500 W step, so its best minute is 500 W at most: 375 W.
    expect(suggestionOf(outcomeOf(ride(FtpTest.ramp, rampPower(500))))?.watts).toBe(375)
  })

  it('ftpRampAboveFiveHundredWattsStillSuggestsSeventyFivePercent', () => {
    // Steps ridden in full up to a best minute of 560 W, which the classic 500 W top could never
    // record. 75% of 560 W is 420 W.
    const result = suggestionOf(outcomeOf(ride(FtpTest.ftpRamp, rampPower(560))))
    expect(result?.watts).toBe(420)
    expect(result?.measuredWatts).toBe(560)
    expect(result?.coverage).toBe(1)
    // 300 s warm-up plus 22 one-minute steps: the 560 W step starts at 1620 s.
    expect(result?.windowStart).toBe(1_620)
  })

  it('rampBestMinuteIsAnAverageOfRecordedPowerNotTheStepTarget', () => {
    // Steps 120...280 W ridden in full, then a last step that faded: 40 s at 300 W, 20 s at 240 W.
    // Each sample's reading covers the second before it. The best 60 s window is not aligned with a
    // step: the last 20 s of the 280 W step plus the first 40 s of the tail,
    // (20 × 280 + 40 × 300) / 60 = 293.33 W (aligned minutes give only 280 W and 280 W), so the
    // suggestion is 75% = 220 W.
    const power = [...rampPower(280), ...repeat(300, 40), ...repeat(240, 20)]
    const result = suggestionOf(outcomeOf(ride(FtpTest.ramp, power)))
    expect(result !== undefined && Math.abs(result.measuredWatts - 17_600 / 60) < 1e-9).toBe(true)
    expect(result?.watts).toBe(220)
  })

  it('rampSkipsMissingReadingsInsteadOfCountingZeroOrFillingThem', () => {
    // The final 300 W minute loses 10 s of power. A window may hold at most 3 missing seconds
    // (57 of 60 = 95%). The best such window ends 3 missing seconds into the gap:
    // 37 s at 280 W and 20 s at 300 W recorded, 3 s missing: (37 × 280 + 20 × 300) / 57 = 287.02 W.
    // Windows holding the whole gap (50 of 60 s, 83%) are not used, and no gap second is averaged
    // in as 0 W. 75% of 287.02 is 215 W.
    const power: Optional[] = [...rampPower(280), ...repeat(300, 20), ...repeat(undefined, 10), ...repeat(300, 30)]
    const result = suggestionOf(outcomeOf(ride(FtpTest.ramp, power)))
    expect(result !== undefined && Math.abs(result.measuredWatts - 16_360 / 57) < 1e-9).toBe(true)
    expect(result !== undefined && Math.abs(result.coverage - 0.95) < 1e-9).toBe(true)
    expect(result?.watts).toBe(215)
  })

  it('rampWithoutAnyCompleteMinuteGivesNoSuggestion', () => {
    // A reading missing every tenth second leaves 90% coverage everywhere.
    const power: Optional[] = range(0, 900).map((second) => (second % 10 === 9 ? undefined : 200))
    expect(outcomeOf(ride(FtpTest.ramp, power))).toEqual(unavailable({ kind: 'noCompleteMinute' }))
    // Under a minute of riding cannot fill a window.
    expect(outcomeOf(ride(FtpTest.ramp, repeat(200, 40)))).toEqual(unavailable({ kind: 'noCompleteMinute' }))
  })

  it('rampCoverageBoundaryIsNinetyFivePercent', () => {
    // 57 of 60 seconds is exactly 95%: usable. 56 of 60 is not.
    const record = (missing: number): RideRecord => {
      const power: Optional[] = repeat(200, 61) // seconds 0...60: one 60 s window
      for (let index = 1; index <= missing; index += 1) power[index] = undefined
      return ride(FtpTest.ramp, power)
    }
    expect(suggestionOf(outcomeOf(record(3)))?.watts).toBe(150)
    expect(outcomeOf(record(4))).toEqual(unavailable({ kind: 'noCompleteMinute' }))
  })

  it('rampSamplesAreNotFilledAcrossAnOverlongGap', () => {
    // A 30 s jump in elapsed time is ridden time without readings, not 30 s of the next reading.
    const jump = rideSample(start + 60, { power: 400, elapsed: 60 })
    const result = outcomeOf(ride(FtpTest.ramp, repeat(200, 31), [], [jump]))
    // Window 0...60 has 30 s of 200 W and 30 s without a reading: 50% coverage.
    expect(result).toEqual(unavailable({ kind: 'noCompleteMinute' }))
  })

  it('ridesWithoutPowerOrNotTestsGetNoSuggestion', () => {
    expect(outcomeOf(ride(FtpTest.ramp, repeat(undefined, 700)))).toEqual(unavailable({ kind: 'noPower' }))
    expect(outcomeOf(ride(FtpTest.twentyMinute, repeat(undefined, 700)))).toEqual(unavailable({ kind: 'noPower' }))
    expect(evaluateFtpTest(ride(undefined, repeat(200, 700)))).toBeUndefined()
    expect(evaluateFtpTest(ride(undefined, []))).toBeUndefined()
  })

  // MARK: 20-minute test

  const effortIndex = [...FtpTest.twentyMinute.freeEffortFlatIndices][0]!

  const effortEvents = (entered: number, extra: readonly RideEventEntry[] = []): RideEventEntry[] => [
    rideEvent(start, 'stepEntered', { value: 0, elapsed: 0 }),
    rideEvent(start, 'stepEntered', { value: effortIndex, elapsed: entered }),
    ...extra,
  ]

  /** Easy riding to 1 260 s (samples 0...1 260), the effort's 1 200 readings covering 1 260 to 2 460 s, then `tail` more seconds. */
  const twentyMinutePower = (effort: readonly Optional[], tail = 30): Optional[] => [...repeat(150, 1_261), ...effort, ...repeat(120, tail)]

  it('twentyMinuteSuggestsNinetyFivePercentOfEffortAverage', () => {
    // First half 230 W, second half 250 W: 240 W average, 95% = 228 W.
    const effort = [...repeat(230, 600), ...repeat(250, 600)]
    const record = ride(FtpTest.twentyMinute, twentyMinutePower(effort), effortEvents(1_260))
    const result = suggestionOf(outcomeOf(record))
    expect(result?.watts).toBe(228)
    expect(result?.measuredWatts).toBe(240)
    expect(result?.windowStart).toBe(1_260)
    expect(result?.coverage).toBe(1)
    expect(result?.test).toBe(FtpTest.twentyMinute)
  })

  it('twentyMinuteUsesOnlyTheEffortWindowNotWarmupOrCooldown', () => {
    // A hard warm-up and a hard tail must not leak into the average.
    const power = [...repeat(400, 1_261), ...repeat(200, 1_200), ...repeat(500, 60)]
    const record = ride(FtpTest.twentyMinute, power, effortEvents(1_260))
    expect(suggestionOf(outcomeOf(record))?.watts).toBe(190)
  })

  it('twentyMinuteCoverageBoundary', () => {
    // 1 140 of 1 200 s recorded is exactly 95% and counts; the 60 missing seconds are skipped, not
    // averaged in as 0 W. One more missing second does not.
    const record = (missing: number): RideRecord => {
      const effort: Optional[] = repeat(200, 1_200)
      for (let index = 0; index < missing; index += 1) effort[index * 3] = undefined
      return ride(FtpTest.twentyMinute, twentyMinutePower(effort), effortEvents(1_260))
    }
    const ok = suggestionOf(outcomeOf(record(60)))
    expect(ok?.watts).toBe(190)
    expect(ok !== undefined && Math.abs(ok.coverage - 0.95) < 1e-9).toBe(true)
    expect(outcomeOf(record(61))).toEqual(unavailable({ kind: 'incompleteEffort', ridden: 1_200, covered: 1_139 }))
  })

  it('twentyMinuteEndedEarlyOrNeverReachedSaysWhy', () => {
    // Ended 15 minutes into the effort.
    const early = ride(FtpTest.twentyMinute, [...repeat(150, 1_261), ...repeat(230, 900)], effortEvents(1_260))
    expect(outcomeOf(early)).toEqual(unavailable({ kind: 'incompleteEffort', ridden: 900, covered: 900 }))
    // Ended during the warm-up: the effort step was never entered.
    const warmup = ride(FtpTest.twentyMinute, repeat(150, 400), [rideEvent(start, 'stepEntered', { value: 0, elapsed: 0 })])
    expect(outcomeOf(warmup)).toEqual(unavailable({ kind: 'effortNotReached' }))
  })

  it('twentyMinuteSkippedEffortGivesNoSuggestion', () => {
    const skipped = [
      rideEvent(start, 'stepSkipped', { value: effortIndex, elapsed: 1_270 }),
      rideEvent(start, 'stepExited', { value: effortIndex, elapsed: 1_270 }),
    ]
    const record = ride(FtpTest.twentyMinute, repeat(200, 2_600), effortEvents(1_260, skipped))
    expect(outcomeOf(record)).toEqual(unavailable({ kind: 'effortSkipped' }))
  })

  it('pausedTimeIsExcludedFromTheEffortWindow', () => {
    // Repeated elapsed values (taken while paused) add no time and no reading to the window.
    const effort = repeat(200, 1_200)
    const pausedSamples = range(0, 29).map(() => rideSample(start, { power: 0, elapsed: 1_300 }))
    const base = ride(FtpTest.twentyMinute, twentyMinutePower(effort), effortEvents(1_260))
    // Insert the paused repeats after the 1 300 s sample.
    const samples = [...base.samples]
    samples.splice(1_301, 0, ...pausedSamples)
    const record = rideOf({ id: base.id, startedAt: base.startedAt, ftpWatts: 250, context: base.context, samples, events: base.events })
    expect(suggestionOf(outcomeOf(record))?.watts).toBe(190)
  })

  it('resultOutsideSupportedFTPRangeIsNotSuggested', () => {
    const weak = ride(FtpTest.ramp, repeat(30, 200))
    expect(outcomeOf(weak)).toEqual(unavailable({ kind: 'outsideFtpRange', watts: 23 }))
  })

  // MARK: 20-minute test on a trainer that held ERG

  const event = (kind: RideEventKind, elapsed: number): RideEventEntry => rideEvent(start + elapsed, kind, { elapsed })

  function controlledEffort(extra: readonly RideEventEntry[]): FtpTestOutcome | undefined {
    const record = ride(FtpTest.twentyMinute, twentyMinutePower(repeat(240, 1_200)), [event('controlGranted', 2), event('ergResumed', 5), ...effortEvents(1_260, extra)])
    return outcomeOf(record)
  }

  it('confirmedReleaseOnEnteringTheEffortKeepsTheSuggestion', () => {
    expect(suggestionOf(controlledEffort([event('freeEffortReleased', 1_260.2)]))?.watts).toBe(228)
    // A release lost and confirmed again within the allowance still covers the effort.
    const regained = suggestionOf(
      controlledEffort([event('freeEffortReleased', 1_261), event('dropout', 1_800), event('reconnect', 1_803), event('controlGranted', 1_804), event('freeEffortReleased', 1_805)]),
    )
    expect(regained?.watts).toBe(228)
  })

  it('missingReleaseOnATrainerThatHeldErgGivesNoSuggestion', () => {
    expect(controlledEffort([])).toEqual(unavailable({ kind: 'notReleased', seconds: 1_200 }))
    // Confirmed only after a minute of the effort: that minute may have been held to ERG.
    expect(controlledEffort([event('freeEffortReleased', 1_320)])).toEqual(unavailable({ kind: 'notReleased', seconds: 60 }))
    // Lost mid-effort and never confirmed again.
    expect(controlledEffort([event('freeEffortReleased', 1_261), event('controlLost', 2_160)])).toEqual(unavailable({ kind: 'notReleased', seconds: 301 }))
    // A release before the effort does not cover it.
    expect(controlledEffort([event('freeEffortReleased', 600)])).toEqual(unavailable({ kind: 'notReleased', seconds: 1_200 }))
  })

  it('failedReleaseGivesNoSuggestionEvenIfLaterConfirmed', () => {
    expect(controlledEffort([event('commandFailed', 1_261), event('controlLost', 1_261), event('freeEffortReleaseFailed', 1_261)])).toEqual(unavailable({ kind: 'releaseFailed' }))
    expect(controlledEffort([event('freeEffortReleaseFailed', 1_261), event('freeEffortReleased', 1_270)])).toEqual(unavailable({ kind: 'releaseFailed' }))
  })

  it('rideWhoseTrainerNeverHeldErgNeedsNoRelease', () => {
    // Read-only trainer: no control events at all, so nothing had to be released.
    const record = ride(FtpTest.twentyMinute, twentyMinutePower(repeat(240, 1_200)), effortEvents(1_260, [event('dropout', 1_500), event('reconnect', 1_503)]))
    expect(suggestionOf(outcomeOf(record))?.watts).toBe(228)
  })

  it('rampTestIgnoresReleaseEvents', () => {
    const record = ride(FtpTest.ramp, rampPower(300), [event('controlGranted', 1), event('freeEffortReleaseFailed', 400)])
    expect(suggestionOf(outcomeOf(record))?.watts).toBe(225)
  })

  it('freeEffortReleaseEventsRoundTripAndOlderKindsStillDecode', () => {
    // The journal writes each kind under the raw value Swift gave it, and reads it back.
    for (const kind of ['freeEffortReleased', 'freeEffortReleaseFailed'] as const) {
      expect(rideEventKind(rideEventRawValue(kind))).toBe(kind)
    }
    expect(rideEventKind('free_effort_released')).toBe('freeEffortReleased')
    expect(rideEventKind('free_effort_release_failed')).toBe('freeEffortReleaseFailed')
    expect(rideEventKind('erg_resumed')).toBe('ergResumed')
  })

  it('everyUnavailableReasonExplainsItself', () => {
    const reasons: FtpTestUnavailable[] = [
      { kind: 'noPower' },
      { kind: 'noCompleteMinute' },
      { kind: 'effortNotReached' },
      { kind: 'effortSkipped' },
      { kind: 'incompleteEffort', ridden: 900, covered: 880 },
      { kind: 'outsideFtpRange', watts: 23 },
      { kind: 'releaseFailed' },
      { kind: 'notReleased', seconds: 60 },
    ]
    for (const reason of reasons) expect(ftpTestUnavailableText(reason).length).toBeGreaterThan(0)
    expect(ftpTestUnavailableText({ kind: 'incompleteEffort', ridden: 900, covered: 880 })).toBe(
      'Power was recorded for 14:40 of the 20:00 effort (15:00 ridden). At least 95% of the effort needs recorded power, so no FTP is suggested.',
    )
  })

  // MARK: Accept and dismiss

  /** The rider's FTP history kept in memory; `failing` is a profile whose write fails. */
  class MemoryProfile implements FtpProfileWriter {
    readonly profile = new FtpProfile()
    failing = false

    addManual(watts: number, date: Date): Promise<FtpEntry> {
      if (this.failing) return Promise.reject(new Error('The profile could not be written.'))
      return Promise.resolve(this.profile.addManual(watts, date))
    }
  }

  const sample: FtpTestSuggestion = { test: FtpTest.ramp, watts: 262, measuredWatts: 350, windowStart: 840, coverage: 1 }
  let rideNumber = 0
  const rideId = (): string => `00000000-0000-4000-8000-${String(++rideNumber).padStart(12, '0')}`

  async function stores(): Promise<{ profile: MemoryProfile; storage: MemoryFtpDecisionStorage; suggestions: FtpSuggestionStore }> {
    const profile = new MemoryProfile()
    const storage = new MemoryFtpDecisionStorage()
    return { profile, storage, suggestions: await FtpSuggestionStore.open(storage, profile) }
  }

  it('acceptAddsADatedManualEntryAndKeepsEarlierHistory', async () => {
    const { profile, suggestions } = await stores()
    const earlier = new Date(1_700_000_000_000)
    const accepted = new Date(1_710_000_000_000)
    profile.profile.addManual(250, earlier)
    const ride = rideId()
    // Merely computing a suggestion never touches the profile.
    expect(profile.profile.history().map((entry) => entry.watts)).toEqual([250])
    expect(suggestions.decision(ride)).toBeUndefined()

    const entry = await suggestions.accept(sample, ride, accepted)
    expect(entry.watts === 262 && entry.date === timestampOf(accepted)).toBe(true)
    expect(profile.profile.history().map((item) => item.watts)).toEqual([262, 250])
    expect(profile.profile.currentFtp(accepted)?.watts).toBe(262)
    expect(profile.profile.currentFtp(earlier)?.watts).toBe(250) // dated, earlier FTP unchanged
    const decision = suggestions.decision(ride)!
    expect(decision.choice === 'accepted' && decision.watts === 262 && decision.entryId === entry.id).toBe(true)

    // A second accept, or a dismiss, of the same suggestion changes nothing.
    await expect(suggestions.accept(sample, ride, accepted)).rejects.toThrow(FtpSuggestionError)
    await expect(suggestions.accept(sample, ride, accepted)).rejects.toMatchObject({ kind: 'alreadyDecided' })
    await expect(suggestions.dismiss(sample, ride, accepted)).rejects.toMatchObject({ kind: 'alreadyDecided' })
    expect(profile.profile.history().map((item) => item.watts)).toEqual([262, 250])
  })

  it('dismissLeavesTheProfileExactlyAsItWas', async () => {
    const { profile, suggestions } = await stores()
    profile.profile.addManual(250, new Date(1_700_000_000_000))
    const before = profile.profile.history()
    const ride = rideId()

    await suggestions.dismiss(sample, ride)
    expect(profile.profile.history()).toEqual(before)
    expect(suggestions.decision(ride)?.choice).toBe('dismissed')
    await expect(suggestions.accept(sample, ride)).rejects.toMatchObject({ kind: 'alreadyDecided' })
    expect(profile.profile.history()).toEqual(before)
  })

  it('decisionsPersistAcrossRelaunchSoThePromptDoesNotReturn', async () => {
    const { profile, storage, suggestions } = await stores()
    const acceptedRide = rideId()
    const dismissedRide = rideId()
    await suggestions.accept(sample, acceptedRide)
    await suggestions.dismiss(sample, dismissedRide)
    const reopened = await FtpSuggestionStore.open(storage, profile)
    expect(reopened.decision(acceptedRide)?.choice).toBe('accepted')
    expect(reopened.decision(dismissedRide)?.choice).toBe('dismissed')
    await expect(reopened.accept(sample, acceptedRide)).rejects.toMatchObject({ kind: 'alreadyDecided' })
    expect(profile.profile.history()).toHaveLength(1)
  })

  it('failedProfileWriteLeavesNoDecisionAndNoEntry', async () => {
    const { profile, storage, suggestions } = await stores()
    profile.failing = true
    const ride = rideId()
    await expect(suggestions.accept(sample, ride)).rejects.toThrow('The profile could not be written.')
    expect(profile.profile.history()).toEqual([])
    expect(suggestions.decision(ride)).toBeUndefined()
    const reopened = await FtpSuggestionStore.open(storage, profile)
    expect(reopened.decision(ride)).toBeUndefined()
  })

  it('unsupportedDecisionFileVersionFailsToOpen', async () => {
    const { profile, storage } = await stores()
    storage.text = '{"schemaVersion":2,"decisions":[]}'
    await expect(FtpSuggestionStore.open(storage, profile)).rejects.toMatchObject({ kind: 'unsupportedVersion' })
  })
})

describe('what only this port has', () => {
  const library = parseCatalog(catalogFile).library
  const catalogTest = (test: FtpTest) => library.find((workout) => workout.test === test.kind)!

  it.each(FtpTest.allCases.map((test) => [test.kind, test] as const))('%s: the workout, its name and its text are the Library\'s', (_, test) => {
    const workout = catalogTest(test)
    expect(workout.id).toBe(test.workoutId)
    expect(workout.name).toBe(test.name)
    expect(workout.detail).toBe(test.detail)
    expect(workout.openEnded).toBe(test.isOpenEnded)
    expect(test.flattened()).toEqual(profileOf(workout))
  })

  it('the free effort and the way out of the open-ended effort are the Library\'s', async () => {
    const { freeEffortSteps, coolDownStep } = await import('@openhammy/domain/libraryWorkout')
    for (const test of FtpTest.allCases) {
      const workout = catalogTest(test)
      expect([...test.freeEffortFlatIndices]).toEqual([...freeEffortSteps(workout)])
      for (const index of [0, 1, 2, 50, 88, 89, 90]) expect(test.coolDownStep(index)).toBe(coolDownStep(workout, index))
    }
  })

  it('a plan entry added from a collection slot names its test, and a stray id names none', () => {
    const slot = FtpTest.ftpRamp.workoutIdInSlot('build-3')
    expect(slot).toBe('ftp-test-ramp-ftp@build-3')
    expect(FtpTest.withPlannedId(slot)).toBe(FtpTest.ftpRamp)
    expect(FtpTest.withPlannedId('ftp-test-20min')).toBe(FtpTest.twentyMinute)
    expect(FtpTest.withWorkoutId(slot)).toBeUndefined() // a ride records the plain id
    for (const id of ['', '@', 'endurance-60', 'endurance-60@ftp-test-ramp', 'ftp-test-ramp-copy']) expect(FtpTest.withPlannedId(id)).toBeUndefined()
  })

  it('a decisions file that cannot be read or answers a ride twice fails to open', async () => {
    const profile = { addManual: () => Promise.reject(new Error('unused')) }
    const storage = new MemoryFtpDecisionStorage()
    const decision = { rideId: 'r', choice: 'dismissed', watts: 200, date: '2026-10-08T12:00:00.000000Z', entryId: null }
    for (const text of ['truncated', '{"schemaVersion":1}', JSON.stringify({ schemaVersion: 1, decisions: [decision, decision] }), JSON.stringify({ schemaVersion: 1, decisions: [{ ...decision, choice: 'maybe' }] })]) {
      storage.text = text
      await expect(FtpSuggestionStore.open(storage, profile)).rejects.toMatchObject({ kind: 'invalidHistory' })
    }
  })
})
