// Ported one to one from the Swift suite RideCompletionTests (17 cases). Rides are built at 1 Hz as
// in the interval results suite: the reading of the sample at second `t` covers `(t - 1, t]`. The
// plan is 1:00 at 50% then 1:00 at 100% of a 250 W FTP unless a test says otherwise; expected values
// are worked out by hand.
import catalogFile from '@openhammy/catalog/catalog.json'
import { parseCatalog } from '@openhammy/domain/catalog'
import { openEndedTestId } from '@openhammy/domain/planWeek'
import { flatten, makeWorkout, steady } from '@openhammy/domain/workout'
import { describe, expect, it } from 'vitest'
import type { RideEventKind, RideSampleEntry } from './recorder'
import { type Optional, rideEvent, rideOf, rideSample } from './rideFixtures'
import { type RideRecord, type RideRecordContext, RideCompletion } from './summary'

const plan = flatten(makeWorkout([steady(60, 0.5), steady(60, 1)]))

const sample = (second: number, readings: { power?: Optional; heartRate?: Optional; target?: Optional } = {}): RideSampleEntry =>
  rideSample(1_000 + second, { power: readings.power, heartRate: readings.heartRate, targetPower: readings.target, elapsed: second })

const event = (kind: RideEventKind, second: number, value?: number) => rideEvent(1_000 + second, kind, { value, elapsed: second })
const enter = (index: number, second: number) => event('stepEntered', second, index)
const exit = (index: number, second: number) => event('stepExited', second, index)

const ride = (samples: readonly RideSampleEntry[], events: ReturnType<typeof event>[], ftp: number | null = 250, context?: RideRecordContext): RideRecord => rideOf({ samples, events, ftpWatts: ftp, context })

/** Steady readings for seconds `0...end` against the plan's targets at 250 W; `null` is no reading at all. */
function steadyRide(end: number, power: number | null = 200, heartRate: number | null = 140): RideSampleEntry[] {
  return Array.from({ length: end + 1 }, (_, second) => {
    const started = second > 0
    return sample(second, { power: started ? (power ?? undefined) : undefined, heartRate: started ? (heartRate ?? undefined) : undefined, target: second < 60 ? 125 : 250 })
  })
}

const close = (value: number | undefined, expected: number, tolerance = 1e-9): boolean => value !== undefined && Math.abs(value - expected) < tolerance
const indices = (count: number): number[] => Array.from({ length: count }, (_, index) => index)
const library = parseCatalog(catalogFile).library
const testNamed = (kind: 'ramp' | 'ftpRamp') => {
  const found = library.find((workout) => workout.test === kind)
  if (found === undefined) throw new Error(`The catalog has no ${kind} test`)
  return found
}

describe('RideCompletionTests', () => {
  it('workoutRiddenToItsEndIsTheWholePlan', () => {
    const completion = new RideCompletion(ride(steadyRide(120), [enter(0, 0), exit(0, 60), enter(1, 60), exit(1, 120), event('workoutCompleted', 120)]), plan)
    expect(completion.planShare).toBe(1)
    expect(completion.ringRidden).toEqual(Array.from({ length: 60 }, () => true))
    expect(completion.endedAt).toBeUndefined()
    expect(completion.intensity).toBeUndefined()
    expect(completion.gaps).toEqual([])
    // Six 20 s bins; the ride's own targets, readings averaged per bin.
    expect(completion.bins.map((bin) => bin.time)).toEqual([0, 20, 40, 60, 80, 100])
    expect(completion.bins.map((bin) => bin.target)).toEqual([125, 125, 125, 250, 250, 250])
    expect(completion.bins.every((bin) => bin.power === 200 && bin.heartRate === 140)).toBe(true)
  })

  it('skippedStepsStillCompleteAWorkoutRiddenToItsEnd', () => {
    const completion = new RideCompletion(
      ride(steadyRide(90), [enter(0, 0), event('stepSkipped', 30, 0), exit(0, 30), enter(1, 30), exit(1, 90), event('workoutCompleted', 90)]),
      plan,
    )
    expect(completion.planShare).toBe(1)
    // The skipped second half of step 0 is never drawn as ridden.
    expect(completion.ringRidden).toEqual(indices(60).map((bar) => bar < 15 || bar >= 30))
  })

  it('anOpenEndedTestHasNoPlanToMeasureTheRideAgainst', () => {
    // The FTP-based ramp lists steps up to its ceiling; ending it early after 2 minutes must not
    // read as a tiny share of a two-hour plan, nor draw the unridden rest of it.
    const rampTest = testNamed('ftpRamp')
    const context: RideRecordContext = { workoutId: openEndedTestId, workoutName: rampTest.name, plannedSeconds: 6_300, source: 'trainer' }
    const record = ride(steadyRide(120), [enter(0, 0), event('ended', 120)], 250, context)
    const completion = new RideCompletion(record, flatten(rampTest.document))
    expect(completion.planShare).toBeUndefined()
    expect(completion.ringRidden.length === 0 && completion.ringIntensities.length === 0).toBe(true)
    expect(completion.endedAt).toBe(120)
    // The ride's own bins end with the ride, with nothing drawn for the unridden plan.
    expect((completion.bins.at(-1)?.time ?? 120) < 120).toBe(true)
  })

  it('theClassicRampStillMeasuresTheRideAgainstItsPlan', () => {
    const rampTest = testNamed('ramp')
    const context: RideRecordContext = { workoutId: rampTest.id, workoutName: rampTest.name, plannedSeconds: 1_920, source: 'trainer' }
    const record = ride(steadyRide(120), [enter(0, 0), event('ended', 120)], 250, context)
    const completion = new RideCompletion(record, flatten(rampTest.document))
    expect(completion.planShare).not.toBeUndefined()
    expect(completion.ringRidden).toHaveLength(60)
  })

  it('earlyEndRidesItsShareOfThePlannedWork', () => {
    // Planned work: 0.5 × 60 + 1 × 60 = 90. Ridden: all of step 0 (30) and 30 s of step 1 (30),
    // so 60 of 90.
    const completion = new RideCompletion(ride(steadyRide(90), [enter(0, 0), exit(0, 60), enter(1, 60), event('ended', 90)]), plan)
    expect(close(completion.planShare, 2 / 3)).toBe(true)
    // The ring stops where the rider stopped: 90 of the plan's 120 s, more than its work share.
    expect(completion.ringRidden).toEqual(indices(60).map((bar) => bar < 45))
    expect(completion.endedAt).toBe(90)
    // The rest of the plan is drawn as target only: 30 s more at 250 W, to 2:00.
    expect(completion.bins.map((bin) => bin.time)).toEqual([0, 20, 40, 60, 80, 100])
    const after = completion.bins[5]!
    expect(after.target === 250 && after.power === null && after.heartRate === null).toBe(true)
    // The bin the ride ended in has 10 s of readings and 10 s of plan.
    expect(completion.bins[4]!.power === 200 && completion.bins[4]!.target === 250).toBe(true)
  })

  it('ringStopsWhereTheRideEndedAndLeavesASkippedWarmUpUnridden', () => {
    // Step 0 skipped after 10 s, then 30 s of step 1: the ride stopped at 1:30 of the plan.
    const completion = new RideCompletion(ride(steadyRide(40), [enter(0, 0), event('stepSkipped', 10, 0), exit(0, 10), enter(1, 10), event('ended', 40)]), plan)
    expect(completion.ringRidden).toEqual(indices(60).map((bar) => bar < 5 || (bar >= 30 && bar < 45)))
    // The label keeps the share of planned work: 5 + 30 of 90.
    expect(close(completion.planShare, 35 / 90)).toBe(true)
  })

  it('earlyEndNeverRidesTheLastBar', () => {
    const completion = new RideCompletion(ride(steadyRide(119), [enter(0, 0), exit(0, 60), enter(1, 60), event('ended', 119)]), plan)
    expect(completion.ringRidden).toEqual(indices(60).map((bar) => bar < 59))
  })

  it('extensionsAreNotPlannedWorkAndTheRestOfAnExtendedStepFollows', () => {
    // Step 0 was extended by 30 s and ridden for 90 s, then the ride ended 10 s into step 1.
    // Ridden: 60 of step 0's 60 planned seconds (30) and 10 s of step 1 (10), so 40 of 90. The
    // rest of step 1 is 50 s, to 2:30.
    const samples = Array.from({ length: 101 }, (_, second) => sample(second, { power: second === 0 ? undefined : 200, target: second < 90 ? 125 : 250 }))
    const completion = new RideCompletion(ride(samples, [enter(0, 0), event('stepExtended', 30, 30), exit(0, 90), enter(1, 90), event('ended', 100)]), plan)
    expect(close(completion.planShare, 40 / 90)).toBe(true)
    // The ring stops 10 s into step 1, at 1:10 of the plan; the 30 s extension is not plan time.
    expect(completion.ringRidden).toEqual(indices(60).map((bar) => bar < 35))
    expect(completion.bins.at(-1)?.time).toBe(140)
    expect(completion.bins.at(-1)?.target).toBe(250)
  })

  it('remainingPlanUsesTheLastIntensityAndNeedsAnFTPForRelativeTargets', () => {
    const events = [enter(0, 0), event('biasChanged', 10, 0.9), exit(0, 60), enter(1, 60), event('ended', 70)]
    const scaled = new RideCompletion(ride(steadyRide(70), events), plan)
    // 250 W × 90% for the rest of step 1.
    expect(close(scaled.bins.at(-1)?.target ?? undefined, 225)).toBe(true)
    const noFTP = new RideCompletion(ride(steadyRide(70), events, null), plan)
    // Without an FTP a relative target has no watts, so nothing is drawn after the end.
    expect(noFTP.bins.map((bin) => bin.time)).toEqual([0, 20, 40, 60])
  })

  it('ringFollowsThePlanAsASharOfFTP', () => {
    const intensities = RideCompletion.ringIntensities(plan, 250)
    expect(intensities).toHaveLength(60)
    expect(intensities.slice(0, 30).every((share) => share === 0.5)).toBe(true)
    expect(intensities.slice(-30).every((share) => share === 1)).toBe(true)
  })

  it('ringOfAFixedWattWorkoutUsesTheFTPOrItsOwnPeak', () => {
    const fixed = flatten(makeWorkout([steady(60, 100), steady(60, 300)], 'absolute'))
    expect(RideCompletion.ringIntensities(fixed, 200, 2)).toEqual([0.5, 1.5])
    expect(RideCompletion.ringIntensities(fixed, null, 2)).toEqual([100 / 300, 1])
  })

  it('rideWithoutAPlanHasNoShareOrRing', () => {
    const completion = new RideCompletion(ride(steadyRide(40), [enter(0, 0), event('ended', 40)]), undefined)
    expect(completion.planShare).toBeUndefined()
    expect(completion.ringRidden).toEqual([])
    expect(completion.ringIntensities).toEqual([])
    expect(completion.bins).toHaveLength(2)
  })

  it('missingPowerIsAGapNeverZero', () => {
    // Seconds 21...30 have no power reading: a 10 s gap from 0:20 to 0:30. The 40 → 50 spacing
    // is ridden time without a reading too. Seconds 52...53 are a 2 s gap, too short to label.
    const samples = [
      ...Array.from({ length: 41 }, (_, second) => sample(second, { power: (second >= 1 && second <= 20) || second > 30 ? 200 : undefined, target: 125 })),
      ...Array.from({ length: 11 }, (_, offset) => sample(50 + offset, { power: 50 + offset >= 52 && 50 + offset <= 53 ? undefined : 220, target: 125 })),
    ]
    const completion = new RideCompletion(ride(samples, [enter(0, 0), event('ended', 60)]), plan)
    expect(completion.gaps).toEqual([
      { kind: 'missing', start: 20, end: 30 },
      { kind: 'missing', start: 40, end: 50 },
    ])
    // Bin 0:20–0:40 averages only its 10 s of readings.
    expect(completion.bins[1]!.power).toBe(200)
  })

  it('rideWithNoPowerAtAllHasNoMissingGap', () => {
    const completion = new RideCompletion(ride(steadyRide(60, null, null), [enter(0, 0), event('ended', 60)]), plan)
    expect(completion.gaps).toEqual([])
    expect(completion.bins.every((bin) => bin.power === null && bin.target !== null)).toBe(true)
  })

  it('releasesAreGaps', () => {
    const completion = new RideCompletion(
      ride(steadyRide(120), [enter(0, 0), event('ergReleased', 70), event('ergResumed', 110), exit(0, 60), enter(1, 60), exit(1, 120), event('workoutCompleted', 120)]),
      plan,
    )
    expect(completion.gaps).toEqual([{ kind: 'released', start: 70, end: 110 }])
  })

  it('pausedSamplesAreLeftOut', () => {
    // Five samples taken while paused repeat second 30 and read 0 W; they don't count.
    const samples = [
      ...steadyRide(30),
      ...Array.from({ length: 5 }, () => sample(30, { power: 0 })),
      ...Array.from({ length: 10 }, (_, offset) => sample(31 + offset, { power: 200, target: 125 })),
    ]
    const completion = new RideCompletion(ride(samples, [enter(0, 0), event('paused', 30), event('resumed', 30), event('ended', 40)]), plan)
    expect(completion.bins.slice(0, 2).map((bin) => bin.power)).toEqual([200, 200])
  })

  it('intensityShowsOnlyWhenChanged', () => {
    const start = [enter(0, 0), exit(0, 60), enter(1, 60), exit(1, 120)]
    const done = [event('workoutCompleted', 120)]
    const none = new RideCompletion(ride(steadyRide(120), [...start, ...done]), plan)
    expect(none.intensity).toBeUndefined()

    const held = new RideCompletion(ride(steadyRide(120), [event('biasChanged', 0, 0.95), ...start, ...done]), plan)
    expect(held.intensity).toEqual({ atEnd: 0.95, changed: false })

    // 100% for 60 s, then 105% for 60 s: ridden at 105% at the end, never a blend.
    const raised = new RideCompletion(ride(steadyRide(120), [...start, event('biasChanged', 60, 1.05), ...done]), plan)
    expect(raised.intensity).toEqual({ atEnd: 1.05, changed: true })

    // 95% for 60 s, then back to 100%: as written at the end, but changed during the ride.
    const restored = new RideCompletion(ride(steadyRide(120), [event('biasChanged', 0, 0.95), ...start, event('biasChanged', 60, 1), ...done]), plan)
    expect(restored.intensity).toEqual({ atEnd: 1, changed: true })

    // Changed and back before any time passed: ridden as written.
    const undone = new RideCompletion(ride(steadyRide(120), [...start, event('biasChanged', 60, 1.05), event('biasChanged', 60, 1), ...done]), plan)
    expect(undone.intensity).toBeUndefined()
  })
})
