// Ported one to one from the Swift suite HeartRateTraceTests (13 cases). Each case keeps its Swift name and
// its figures. The heart-rate line over the ride's profile: where a reading lands on the strip, where the
// line breaks, and what it does without a strap. The trace is the ride package's; the strip it is laid on
// is the ride board's, which is why the cases are here.
import catalogFile from '@openhammy/catalog/catalog.json'
import { parseCatalog } from '@openhammy/domain/catalog'
import { laidOut } from '@openhammy/domain/workout'
import { profileOf } from '@openhammy/domain/libraryWorkout'
import { HeartRateScale, HeartRateTrace } from '@openhammy/ride/heartRateTrace'
import type { RuntimeState } from '@openhammy/ride/runtime'
import { describe, expect, it } from 'vitest'
import { guides, lineRuns } from './heartRateStrip'
import { RideBoard, type Shown, standardZones } from './rideBoard'

const workout = parseCatalog(catalogFile).library.find((candidate) => candidate.id === 'end')!
const board = new RideBoard(workout, null, standardZones)
const shown = board.shownSteps([])

/** The state `seconds` into the workout, `stepElapsed` seconds into step `step` of `duration`. */
function state(seconds: number, options: { step?: number | null; stepElapsed?: number; duration?: number | null; paused?: boolean } = {}): RuntimeState {
  const step = options.step === undefined ? 0 : options.step
  return {
    elapsedSeconds: seconds,
    stepIndex: step,
    stepElapsedSeconds: options.stepElapsed ?? seconds,
    stepDurationSeconds: options.duration === undefined ? 600 : options.duration,
    paused: options.paused ?? false,
    completed: step === null,
    requestsTrainerIdleFloor: false,
    intensityBias: 1,
    currentTarget: null,
    nextTarget: null,
  }
}

function trace(readings: [number, number | null][]): HeartRateTrace {
  const result = new HeartRateTrace()
  for (const [seconds, bpm] of readings) result.add(bpm, state(seconds))
  return result
}

describe('HeartRateTraceTests', () => {
  // MARK: Where a reading lands

  it('aReadingLandsHowFarThroughItsStepOnTheStrip', () => {
    const step = shown.laidOut[1]!
    const result = new HeartRateTrace()
    result.add(142, state(900, { step: 1, stepElapsed: 150, duration: 600 }))
    const run = result.runs(shown)[0]![0]!
    expect(run.bpm).toBe(142)
    expect(run.position).toBe(step.startSeconds + step.seconds * 0.25)
  })

  /** A +1:00 or a skip changes the strip's layout; the line follows it and ends under the playhead. */
  it('theLineFollowsTheStripWhenItsStepsAreLaidOutAgain', () => {
    const result = new HeartRateTrace()
    result.add(130, state(300, { step: 1, stepElapsed: 300, duration: 600 }))
    const last = result.runs(shown).at(-1)!.at(-1)!
    const { position } = RideBoard.progress(state(300, { step: 1, stepElapsed: 300, duration: 600 }), shown)
    expect(last.position).toBe(position)
    // The strip laid out again from the second step: the same reading is now earlier along it.
    const indices = shown.indices.slice(1)
    const skipped: Shown = { indices, laidOut: laidOut(profileOf(board.workout), indices) }
    expect(result.runs(skipped).at(-1)!.at(-1)!.position).not.toBe(last.position)
  })

  /** A +1:00 mid-step lengthens the step under readings already taken; they rescale with it, so the line never doubles back and still ends under the playhead. */
  it('aPlusOneMinuteMidStepRescalesTheStepsEarlierReadings', () => {
    const result = new HeartRateTrace()
    for (let second = 1; second <= 300; second += 1) result.add(130, state(second, { step: 1, stepElapsed: second, duration: 600 }))
    const extended = state(301, { step: 1, stepElapsed: 301, duration: 660 })
    result.add(131, extended)
    const runs = result.runs(shown)
    expect(runs).toHaveLength(1)
    const run = runs[0]!
    expect(run.slice(1).every((plotted, index) => run[index]!.position < plotted.position)).toBe(true)
    expect(run.at(-1)!.position).toBe(RideBoard.progress(extended, shown).position)
  })

  it('aReadingFromAStepTheStripDoesNotDrawIsLeftOut', () => {
    const result = new HeartRateTrace()
    result.add(130, state(10, { step: 1, stepElapsed: 10 }))
    const onlyFirst: Shown = { indices: [0], laidOut: [shown.laidOut[0]!] }
    expect(result.runs(onlyFirst)).toEqual([])
  })

  // MARK: Gaps

  it('theLineBreaksWhereTheStrapWentQuiet', () => {
    // 1...4 s, nothing for 4 s, then 9...10 s.
    const result = trace([[1, 120], [2, 122], [3, 124], [4, 125], [9, 130], [10, 131]])
    expect(result.runs(shown).map((run) => run.length)).toEqual([4, 2])
  })

  it('aSecondWithNoReadingBreaksTheLineAfterItsSpacing', () => {
    // A reading that is nil, and a missing second (2 s apart) still joined; 3 s apart is a gap.
    const joined = trace([[1, 120], [2, null], [3, 124]])
    expect(joined.runs(shown).map((run) => run.length)).toEqual([2])
    const broken = trace([[1, 120], [2, null], [3, null], [4, 124]])
    expect(broken.runs(shown).map((run) => run.length)).toEqual([1, 1])
  })

  it('pausedSecondsAddNothingAndDoNotBreakTheLine', () => {
    const result = new HeartRateTrace()
    result.add(120, state(5))
    // Paused: the workout clock stays at 5 s however long it lasts.
    for (let second = 0; second < 30; second += 1) result.add(121, state(5, { paused: true }))
    result.add(122, state(6))
    expect(result.count).toBe(2)
    expect(result.runs(shown).map((run) => run.length)).toEqual([2])
  })

  // MARK: Without a strap

  it('withoutAStrapThereIsNothingToDraw', () => {
    const result = new HeartRateTrace()
    for (let second = 1; second <= 30; second += 1) result.add(null, state(second))
    expect(result.hasReadings).toBe(false)
    expect(result.runs(shown)).toEqual([])
    expect(result.current(30)).toBeUndefined()
    expect(result.average === undefined && result.maximum === undefined).toBe(true)
    expect(result.scale).toEqual(new HeartRateScale())
  })

  it('readingsThatCannotBeAHeartRateAreGaps', () => {
    const result = trace([[1, 0], [2, 300], [3, Number.NaN], [4, 120]])
    expect(result.count).toBe(1)
  })

  // MARK: The figures and the scale

  it('theLegendFiguresAreTheMeanAndTheHighestReading', () => {
    const result = trace([[1, 120], [2, 140], [3, 160]])
    expect(result.average).toBe(140)
    expect(result.maximum).toBe(160)
  })

  it('theCurrentReadingIsOnlyCurrentWhileTheStrapKeepsReporting', () => {
    const result = trace([[1, 120], [2, 150]])
    expect(result.current(3)).toBe(150)
    expect(result.current(5)).toBeUndefined()
  })

  it('theScaleStaysFixedUntilARideReadsOutsideIt', () => {
    expect(trace([[1, 110], [2, 175]]).scale).toEqual(new HeartRateScale(100, 180))
    expect(trace([[1, 87], [2, 192]]).scale).toEqual(new HeartRateScale(80, 200))
    const scale = new HeartRateScale()
    expect(scale.fraction(140)).toBe(0.5)
    expect(scale.fraction(60) === 0 && scale.fraction(220) === 1).toBe(true)
  })
})

describe('the heart-rate line on the strip', () => {
  it('maps each reading to a share of the strip’s width and height, the end under the playhead', () => {
    const result = new HeartRateTrace()
    const at = state(300, { step: 1, stepElapsed: 300, duration: 600 })
    result.add(140, at)
    const total = shown.laidOut.at(-1)!.startSeconds + shown.laidOut.at(-1)!.seconds
    const [[point]] = lineRuns(result, shown, total) as [[{ x: number; y: number }]]
    expect(point.x).toBeCloseTo(RideBoard.progress(at, shown).position / total, 10)
    expect(point.y).toBe(0.5)
  })

  it('has its guides at 120 and 160 bpm, moving with the scale only when the ride reads outside it', () => {
    expect(guides(new HeartRateScale()).map((guide) => [guide.bpm, guide.y])).toEqual([[120, 0.75], [160, 0.25]])
    expect(guides(new HeartRateScale(80, 200)).map((guide) => guide.bpm)).toEqual([120, 160])
  })
})
