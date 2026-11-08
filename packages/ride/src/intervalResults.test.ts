// Ported one to one from the Swift suite RideIntervalResultsTests (16 cases). Every ride is built at
// 1 Hz: the reading of the sample at elapsed second `t` covers second `t` (the span `(t - 1, t]`), so
// a step from `a` to `b` is covered by the samples `a + 1 ... b`. The target recorded at `t` is the
// one in force from `t`, as the runtime records it, so the sample at a step boundary already carries
// the next step's target. Expected values are worked out by hand; the one normalised power that needs
// a sum of fourth powers was cross-checked with an independent script.
//
// One case differs in how the ride is saved: the Swift case writes an old journal file (a header
// with no tolerance) and reads it back; the journal's file format is a later slice, so here the
// record is the ride a header without a tolerance would give.
import { defaultTolerance, flatten, makeWorkout, ramp as rampStep, steady as steadyStep } from '@openhammy/domain/workout'
import { describe, expect, it } from 'vitest'
import type { RideEventKind, RideSampleEntry } from './recorder'
import { type Optional, rideEvent, rideOf, rideSample } from './rideFixtures'
import { type RideRecord, RideIntervalResults, stepDuration, stepIsExtended, stepTargetMoves } from './summary'

function samples(from: number, to: number, power: Optional, target: Optional): RideSampleEntry[] {
  return Array.from({ length: to - from + 1 }, (_, offset) => sample(from + offset, power, target))
}

function sample(second: number, power: Optional, target: Optional): RideSampleEntry {
  return rideSample(1_000 + second, { power, targetPower: target, elapsed: second })
}

/** 1 Hz samples from second 0 for back-to-back stretches, each ending at `end` with a steady reading and target. */
function stretches(parts: readonly { end: number; power: Optional; target: number }[]): RideSampleEntry[] {
  const last = parts.at(-1)?.end ?? 0
  return Array.from({ length: last + 1 }, (_, second) => {
    const reading = parts.find((part) => second <= part.end) ?? parts[0]
    const target = parts.find((part) => second < part.end) ?? parts[parts.length - 1]
    return sample(second, reading?.power, target?.target)
  })
}

const event = (kind: RideEventKind, second: number, value?: number) => rideEvent(1_000 + second, kind, { value, elapsed: second })
const enter = (index: number, second: number) => event('stepEntered', second, index)
const exit = (index: number, second: number) => event('stepExited', second, index)
const ride = (rideSamples: readonly RideSampleEntry[], events: ReturnType<typeof event>[]): RideRecord => rideOf({ samples: rideSamples, events, ftpWatts: 250 })
const close = (value: number | undefined, expected: number, tolerance = 1e-9): boolean => value !== undefined && Math.abs(value - expected) < tolerance
const span = (kind: 'ergReleased' | 'sensorDropout', startSeconds: number, endSeconds: number, isOpen: boolean) => ({ kind, startSeconds, endSeconds, isOpen })

describe('RideIntervalResultsTests', () => {
  it('cleanIntervalRide', () => {
    // Step 0: seconds 1...60 at 200 W against 200 W. Step 1: 61...90 at 300 W then 91...120 at
    // 330 W against 300 W; the band is 285...315 W, so 30 of 60 seconds are in band, the average
    // is (30 × 300 + 30 × 330) / 60 = 315 W, and the 31 rolling windows ending at seconds
    // 90...120 average 300 + j W for j = 0...30, so NP is the fourth root of the mean of
    // (300 + j)⁴ = 315.3804 W.
    const results = new RideIntervalResults(
      ride(stretches([{ end: 60, power: 200, target: 200 }, { end: 90, power: 300, target: 300 }, { end: 120, power: 330, target: 300 }]), [
        event('ergReleased', 0),
        event('ergResumed', 0),
        enter(0, 0),
        exit(0, 60),
        enter(1, 60),
        exit(1, 120),
        event('workoutCompleted', 120),
      ]),
    )
    expect(results.steps.map((step) => step.index)).toEqual([0, 1])
    expect(results.steps.map((step) => step.status)).toEqual(['completed', 'completed'])
    expect(results.controlledResistance && results.spans.length === 0).toBe(true)

    const first = results.steps[0]!
    expect(stepDuration(first) === 60 && first.extendedSeconds === 0 && !stepIsExtended(first)).toBe(true)
    expect(first.targetStartWatts === 200 && first.targetEndWatts === 200 && !stepTargetMoves(first)).toBe(true)
    expect(first.averagePower === 200 && close(first.normalizedPower, 200)).toBe(true)
    expect(first.timeInBand === 1 && first.releasedSeconds === 0).toBe(true)

    const second = results.steps[1]!
    expect(stepDuration(second) === 60 && second.recordedPowerSeconds === 60).toBe(true)
    expect(second.targetStartWatts === 300 && second.targetEndWatts === 300).toBe(true)
    expect(close(second.averagePower, 315)).toBe(true)
    expect(close(second.normalizedPower, 315.38035, 1e-4)).toBe(true)
    expect(second.timeInBand === 0.5 && second.releasedSeconds === 0).toBe(true)
  })

  it('releaseMidIntervalLeavesTheBandDenominator', () => {
    // 200 W against 200 W for 60 s, except seconds 21...30 at 100 W while ERG was released from
    // 20 to 30. The 10 released seconds are out of the denominator, so the other 50 s are all in
    // band: 100%, not 50 / 60. The average still counts them: (50 × 200 + 10 × 100) / 60.
    const results = new RideIntervalResults(
      ride(
        [sample(0, 200, 200), ...Array.from({ length: 60 }, (_, offset) => sample(offset + 1, offset + 1 >= 21 && offset + 1 <= 30 ? 100 : 200, 200))],
        [enter(0, 0), event('ergReleased', 20), event('ergResumed', 30), exit(0, 60)],
      ),
    )
    const step = results.steps[0]!
    expect(step.timeInBand).toBe(1)
    expect(step.releasedSeconds).toBe(10)
    expect(close(step.averagePower, 11_000 / 60)).toBe(true)
    expect(results.spans).toEqual([span('ergReleased', 20, 30, false)])
  })

  it('dropoutSecondsAreNotRecordedSeconds', () => {
    // Seconds 1...29 and 46...60 carry 200 W; the trainer dropped out from 30 to 45, so no
    // sample was recorded and the 16 s spacing leaves the first sample back without a reading.
    // ERG stayed released until 50, and seconds 46...50 read 100 W while spinning up: 44 recorded
    // power seconds, of which 5 are released, so 39 count for the band and all 39 are in band.
    // Average power: (39 × 200 + 5 × 100) / 44 = 188.636 W; the step shows 20 released seconds.
    const results = new RideIntervalResults(
      ride(
        [
          sample(0, 200, 200),
          ...samples(1, 29, 200, 200),
          sample(45, 200, 200),
          ...Array.from({ length: 15 }, (_, offset) => sample(46 + offset, 46 + offset <= 50 ? 100 : 200, 200)),
        ],
        [enter(0, 0), event('dropout', 30), event('ergReleased', 30), event('reconnect', 45), event('ergResumed', 50), exit(0, 60)],
      ),
    )
    const step = results.steps[0]!
    expect(step.recordedPowerSeconds === 44 && stepDuration(step) === 60).toBe(true)
    expect(step.timeInBand === 1 && step.releasedSeconds === 20).toBe(true)
    expect(close(step.averagePower, 8_300 / 44)).toBe(true)
    expect(step.normalizedPower).not.toBeUndefined()
    expect(results.spans).toEqual([span('sensorDropout', 30, 45, false), span('ergReleased', 30, 50, false)])
  })

  it('skippedAndExtendedSteps', () => {
    // Step 0 is 29 s (no NP) and step 3 is exactly 30 s (NP); step 1 was extended twice by 5 s
    // and ran 70 s; step 2 was skipped after 10 s and shows as skipped with those 10 s.
    const results = new RideIntervalResults(
      ride(
        stretches([
          { end: 29, power: 150, target: 150 },
          { end: 99, power: 200, target: 200 },
          { end: 109, power: 250, target: 250 },
          { end: 139, power: 100, target: 100 },
        ]),
        [
          enter(0, 0),
          exit(0, 29),
          enter(1, 29),
          event('stepExtended', 40, 5),
          event('stepExtended', 50, 5),
          exit(1, 99),
          enter(2, 99),
          event('stepSkipped', 109),
          exit(2, 109),
          enter(3, 109),
          exit(3, 139),
          event('workoutCompleted', 139),
        ],
      ),
    )
    const { steps } = results
    expect(steps.map((step) => step.index)).toEqual([0, 1, 2, 3])
    expect(steps.map((step) => step.status)).toEqual(['completed', 'completed', 'skipped', 'completed'])
    expect(steps.map(stepDuration)).toEqual([29, 70, 10, 30])
    expect(steps.map((step) => step.extendedSeconds)).toEqual([0, 10, 0, 0])
    expect(stepIsExtended(steps[1]!)).toBe(true)
    expect(steps.map((step) => step.averagePower)).toEqual([150, 200, 250, 100])
    expect(steps[0]!.normalizedPower).toBeUndefined()
    expect(close(steps[1]!.normalizedPower, 200)).toBe(true)
    expect(steps[2]!.normalizedPower).toBeUndefined()
    expect(close(steps[3]!.normalizedPower, 100)).toBe(true)
    expect(steps.map((step) => step.timeInBand)).toEqual([1, 1, 1, 1])
    expect(steps.map((step) => step.targetStartWatts)).toEqual([150, 200, 250, 100])
    expect(steps.every((step) => !stepTargetMoves(step))).toBe(true)
  })

  it('pausedTimeIsNotPartOfTheStep', () => {
    // Paused for 20 wall-clock samples at workout second 30: they repeat the clock, carry 10 W and
    // no target, and ERG released and re-engaged at that same workout second. The step is 60 s,
    // not 80; the paused readings do not enter the average; nothing counts as released.
    const paused = Array.from({ length: 20 }, () => sample(30, 10, undefined))
    const results = new RideIntervalResults(
      ride([sample(0, 200, 200), ...samples(1, 30, 200, 200), ...paused, ...samples(31, 60, 200, 200)], [
        enter(0, 0),
        event('paused', 30),
        event('ergReleased', 30),
        event('resumed', 30),
        event('ergResumed', 30),
        exit(0, 60),
      ]),
    )
    const step = results.steps[0]!
    expect(stepDuration(step) === 60 && step.recordedPowerSeconds === 60).toBe(true)
    expect(step.averagePower === 200 && step.timeInBand === 1 && step.releasedSeconds === 0).toBe(true)
  })

  /** 250 W for 40 s, then a 60 s ramp 0.4 → 0.8 of the ride's 250 W FTP (100 → 200 W). */
  const plannedRamp = flatten(makeWorkout([steadyStep(40, 1), rampStep(60, 0.4, 0.8)]))

  const ramp = (second: number): number => 100 + ((second - 40) * 100) / 60

  /** The ride of `plannedRamp` at 1 Hz, without ERG; the rider reads 250 W for the first 20 s, 200 W for the next 20 and holds the ramp exactly. */
  const rampRide = (): RideRecord =>
    ride(
      Array.from({ length: 101 }, (_, second) => sample(second, second <= 20 ? 250 : second <= 40 ? 200 : ramp(second), second < 40 ? 250 : ramp(second))),
      [enter(0, 0), exit(0, 40), enter(1, 40), exit(1, 100)],
    )

  it('readOnlyRideHasNoReleaseFigures', () => {
    // No ERG event at all: the ride never controlled resistance, so released seconds are not
    // applicable (nil, not 0) and every recorded second counts for the band: 20 of 40 s are
    // within 5% of 250 W (the other 20 read 200 W), and the ramp 100 → 200 W moves. Each second
    // of the ramp is judged against the target at its start, which the rider holds within 2 W.
    // With the planned workout the ramp shows its planned end, 200 W, which no sample recorded.
    const results = new RideIntervalResults(rampRide(), plannedRamp)
    expect(!results.controlledResistance && results.spans.length === 0).toBe(true)
    expect(results.steps[0]!.releasedSeconds === undefined && results.steps[1]!.releasedSeconds === undefined).toBe(true)
    expect(results.steps[0]!.timeInBand === 0.5 && !stepTargetMoves(results.steps[0]!)).toBe(true)
    expect(results.steps[0]!.targetStartWatts === 250 && results.steps[0]!.targetEndWatts === 250).toBe(true)
    expect(results.steps[1]!.timeInBand === 1 && stepTargetMoves(results.steps[1]!)).toBe(true)
    expect(results.steps[1]!.targetStartWatts).toBe(100)
    expect(results.steps[1]!.targetEndWatts).toBe(200)
  })

  it('withoutAMatchingPlanTheRecordedTargetsAreShown', () => {
    // No planned workout (an older ride or one whose workout is gone), a planned workout without
    // the step, and one that was changed since (the ramp now starts at 150 W): each falls back to
    // the targets recorded during the step, so the ramp ends at the last one, 198.3 W.
    const changed = flatten(makeWorkout([steadyStep(40, 1), rampStep(60, 0.6, 0.8)]))
    const shorter = flatten(makeWorkout([steadyStep(40, 1)]))
    for (const planned of [undefined, shorter, changed]) {
      const results = new RideIntervalResults(rampRide(), planned)
      expect(results.steps[1]!.targetStartWatts).toBe(100)
      expect(close(results.steps[1]!.targetEndWatts, ramp(99))).toBe(true)
      expect(results.steps[1]!.timeInBand).toBe(1)
    }
  })

  it('plannedTargetsFollowTheRecordedIntensity', () => {
    // Intensity 110% from before the ramp and 90% from second 70 inside it: the ramp starts at
    // 110 W (100 W × 1.1) and ends at 180 W (200 W × 0.9); the steady step before it entered at
    // 100% and left at 110%, so it moves 250 → 275 W.
    const results = new RideIntervalResults(
      ride(
        Array.from({ length: 101 }, (_, second) => sample(second, undefined, second < 30 ? 250 : second < 40 ? 275 : ramp(second) * (second < 70 ? 1.1 : 0.9))),
        [enter(0, 0), event('biasChanged', 30, 1.1), exit(0, 40), enter(1, 40), event('biasChanged', 70, 0.9), exit(1, 100)],
      ),
      plannedRamp,
    )
    expect(results.steps[0]!.targetStartWatts === 250 && close(results.steps[0]!.targetEndWatts, 275)).toBe(true)
    expect(close(results.steps[1]!.targetStartWatts, 110)).toBe(true)
    expect(close(results.steps[1]!.targetEndWatts, 180)).toBe(true)
  })

  it('simulatedRideWithoutPowerHasNoPowerFigures', () => {
    const results = new RideIntervalResults(ride(samples(0, 60, undefined, 150), [enter(0, 0), exit(0, 60), event('workoutCompleted', 60)]))
    const step = results.steps[0]!
    expect(stepDuration(step) === 60 && step.status === 'completed').toBe(true)
    expect(step.targetStartWatts === 150 && step.targetEndWatts === 150).toBe(true)
    expect(step.recordedPowerSeconds).toBe(0)
    expect(step.averagePower === undefined && step.normalizedPower === undefined && step.timeInBand === undefined).toBe(true)
    expect(step.releasedSeconds).toBeUndefined()
  })

  it('endedRideKeepsItsPartialStepAndOpenSpans', () => {
    // The ride stopped at second 50 inside step 1 with ERG released since 40 and a dropout open
    // since 45: both spans run to the end of the recording and say so.
    const results = new RideIntervalResults(ride(samples(0, 50, 200, 200), [enter(0, 0), exit(0, 30), enter(1, 30), event('ergReleased', 40), event('dropout', 45), event('ended', 50)]))
    expect(results.steps.map((step) => step.status)).toEqual(['completed', 'partial'])
    expect(stepDuration(results.steps[1]!) === 20 && results.steps[1]!.releasedSeconds === 10).toBe(true)
    expect(results.spans).toEqual([span('ergReleased', 40, 50, true), span('sensorDropout', 45, 50, true)])
  })

  it('stepBoundaryBetweenSamplesSplitsTheTargets', () => {
    // Samples at fractional seconds 0.4, 1.4, ...: the runtime entered step 1 at exactly 30, so
    // the sample at 30.4 is the first with its 300 W target. The span (29.4, 30.4] straddles the
    // boundary and reads 300 W: its 0.6 s in step 0 are judged against 200 W (out of band) and its
    // 0.4 s in step 1 against 300 W (in band), so neither flat step looks like a ramp.
    const results = new RideIntervalResults(
      ride(
        Array.from({ length: 60 }, (_, index) => {
          const second = index + 0.4
          return sample(second, second <= 30 ? 200 : 300, second < 30 ? 200 : 300)
        }),
        [enter(0, 0), exit(0, 30), enter(1, 30), exit(1, 59.4)],
      ),
    )
    expect(results.steps.map((step) => step.targetStartWatts)).toEqual([200, 300])
    expect(results.steps.map((step) => step.targetEndWatts)).toEqual([200, 300])
    expect(results.steps.every((step) => !stepTargetMoves(step))).toBe(true)
    expect(close(results.steps[0]!.timeInBand, 29 / 29.6)).toBe(true)
    expect(results.steps[1]!.timeInBand).toBe(1)
  })

  it('heldOffIsPartOfTheReleaseItFollows', () => {
    // Released at 20 and held off at once; the target returns at 35. One span, not two, and a
    // build 0.2.0 `held_off` on its own still opens one.
    const results = new RideIntervalResults(
      ride(samples(0, 60, 200, 200), [
        enter(0, 0),
        event('ergReleased', 20),
        event('ergHeldOff', 20),
        event('spinningUp', 32),
        event('ergResumed', 35),
        event('heldOff', 50),
        event('ergResumed', 55),
        exit(0, 60),
      ]),
    )
    expect(results.spans).toEqual([span('ergReleased', 20, 35, false), span('ergReleased', 50, 55, false)])
    expect(results.steps[0]!.releasedSeconds).toBe(20)
  })

  it('pauseAndCompletionAreNotReleases', () => {
    // ERG is let go when the rider pauses at 20 (re-engaging through spin-up at 21 after the
    // resume) and when the workout completes at 60: neither is a BO-5 release. The real release
    // from 40 to 45 is the only span.
    const results = new RideIntervalResults(
      ride(samples(0, 60, 200, 200), [
        enter(0, 0),
        event('paused', 20),
        event('ergReleased', 20),
        event('resumed', 20),
        event('ergResumed', 21),
        event('ergReleased', 40),
        event('ergResumed', 45),
        exit(0, 60),
        event('workoutCompleted', 60),
        event('ergReleased', 60),
      ]),
    )
    expect(results.spans).toEqual([span('ergReleased', 40, 45, false)])
    expect(results.steps[0]!.releasedSeconds === 5 && results.steps[0]!.timeInBand === 1).toBe(true)
  })

  it('timeInBandUsesTheRecordedTolerance', () => {
    // A 10% workout: 200 W against 220 W is within 198...242 W, so all 60 s are in band; the
    // default 5% band (209...231 W) would have left them all out.
    const results = new RideIntervalResults(
      rideOf({
        samples: samples(0, 60, 200, 220),
        events: [enter(0, 0), exit(0, 60)],
        ftpWatts: 250,
        context: { workoutId: 'wide', workoutName: 'Wide', plannedSeconds: 60, source: 'trainer', tolerance: 0.1 },
      }),
    )
    expect(results.tolerance === 0.1 && results.steps[0]!.timeInBand === 1).toBe(true)
  })

  it('journalWithoutToleranceFallsBackToTheDefault', () => {
    // A journal written before the tolerance was recorded: its header context has no tolerance
    // key. Time in band uses the 5% default: 200 W against 220 W is out.
    const results = new RideIntervalResults(
      rideOf({
        samples: samples(0, 60, 200, 220),
        events: [enter(0, 0), exit(0, 60)],
        ftpWatts: 250,
        context: { workoutId: 'old', workoutName: 'Old', plannedSeconds: 60, source: 'trainer' },
      }),
    )
    expect(results.tolerance).toBe(defaultTolerance)
    expect(results.steps[0]!.timeInBand).toBe(0)
  })

  it('releaseOpenWhenTheFreeEffortBeginsEndsAtTheEffortsRelease', () => {
    // ERG let go at 50 in the recovery (step 0); the free effort (step 1) starts at 60 and the
    // trainer confirms its release at 60. ERG only re-engages at 120 after the effort. The span
    // ends at the effort's release, not across the whole effort; a failed release ends it too.
    for (const kind of ['freeEffortReleased', 'freeEffortReleaseFailed'] as const) {
      const results = new RideIntervalResults(
        ride(samples(0, 130, 200, 200), [
          enter(0, 0),
          event('ergReleased', 50),
          exit(0, 60),
          enter(1, 60),
          event(kind, 60),
          exit(1, 120),
          enter(2, 120),
          event('spinningUp', 120),
          event('ergResumed', 123),
        ]),
      )
      expect(results.spans).toEqual([span('ergReleased', 50, 60, false)])
      expect(results.steps.find((step) => step.index === 1)?.releasedSeconds).toBe(0)
    }
  })
})
