// Ported one to one from the Swift suite WorkoutRuntimeTests (13 cases). Each case keeps its Swift
// name and its scripted inputs.
//
// The three FTP Ramp Test cases use the Ramp Test (FTP-based) workout from the catalog, flattened;
// the Swift `FTPTest` calculator is a later slice, and `coolDownStep` is in `@openhammy/domain` (libraryWorkout.ts), so
// the two indices the cases need are read off the flattened workout here.
import catalogFile from '@openhammy/catalog/catalog.json'
import { parseCatalog } from '@openhammy/domain/catalog'
import {
  type Step,
  type TargetMode,
  WorkoutError,
  flatten,
  makeWorkout,
  ramp,
  repeat,
  steady,
} from '@openhammy/domain/workout'
import { describe, expect, it } from 'vitest'
import { type RuntimeEvent, type RuntimeEventKind, RuntimeError, WorkoutRuntime } from './runtime'
import { TestClock, expectKind } from './testing'

function make(steps: readonly Step[], clock: TestClock, mode: TargetMode = 'relative'): WorkoutRuntime {
  return new WorkoutRuntime(flatten(makeWorkout(steps, mode)), 200, clock.source)
}

const stepEntered = (index: number): RuntimeEventKind => ({ type: 'stepEntered', index })
const stepExited = (index: number): RuntimeEventKind => ({ type: 'stepExited', index })
const workoutCompleted: RuntimeEventKind = { type: 'workoutCompleted' }
const paused: RuntimeEventKind = { type: 'paused' }
const resumed: RuntimeEventKind = { type: 'resumed' }
const skipped: RuntimeEventKind = { type: 'skipped' }
const extended = (seconds: number): RuntimeEventKind => ({ type: 'extended', seconds })
const biasChanged = (multiplier: number): RuntimeEventKind => ({ type: 'biasChanged', multiplier })
const event = (kind: RuntimeEventKind, monotonicSeconds: number, elapsedSeconds: number): RuntimeEvent => ({
  kind,
  monotonicSeconds,
  elapsedSeconds,
})

/** The Ramp Test (FTP-based): a warm-up, the open-ended effort's steps, then the cool-down. */
function ftpRamp() {
  const entry = parseCatalog(catalogFile).library.find((workout) => workout.test === 'ftpRamp')
  if (entry === undefined) throw new Error('The catalog has no Ramp Test (FTP-based)')
  const flat = flatten(entry.document)
  const coolDown = flat.steps.length - 1
  return { flat, coolDown, coolDownStep: (index: number): number | undefined => (index >= 1 && index < coolDown ? coolDown : undefined) }
}

describe('WorkoutRuntimeTests', () => {
  it('nestedRepeatsAndHalfOpenBoundaries', () => {
    const clock = new TestClock()
    const runtime = make(
      [repeat(2, [steady(2, 0.5), repeat(2, [ramp(1, 1, 2)])]), steady(1, 0)],
      clock,
    )
    expect(runtime.state().currentTarget?.sourcePath).toEqual([0, 0])
    clock.time = 2
    expect(runtime.state().currentTarget?.sourcePath).toEqual([0, 1, 0])
    expect(runtime.state().currentTarget?.watts).toBe(200)
    clock.time = 3
    expect(runtime.state().currentTarget?.watts).toBe(200)
    clock.time = 4
    expect(runtime.state().currentTarget?.sourcePath).toEqual([0, 0])
    clock.time = 8
    expect(runtime.state().currentTarget?.watts).toBe(0)
    clock.time = 100
    const complete = runtime.state()
    expect(complete.completed && complete.stepIndex === null).toBe(true)
    expect(complete.elapsedSeconds).toBe(9)
    expect(complete.currentTarget === null && complete.nextTarget === null).toBe(true)
    expect(runtime.state().elapsedSeconds).toBe(9)
    expect(runtime.events.map((e) => e.kind)).toEqual([
      stepEntered(0), stepExited(0), stepEntered(1),
      stepExited(1), stepEntered(2), stepExited(2),
      stepEntered(3), stepExited(3), stepEntered(4),
      stepExited(4), stepEntered(5), stepExited(5),
      stepEntered(6), stepExited(6), workoutCompleted,
    ])
    expect(runtime.events.map((e) => e.monotonicSeconds)).toEqual([0, 2, 2, 3, 3, 4, 4, 6, 6, 7, 7, 8, 8, 9, 9])
    expect(runtime.events.map((e) => e.elapsedSeconds)).toEqual([0, 2, 2, 3, 3, 4, 4, 6, 6, 7, 7, 8, 8, 9, 9])
    const events = runtime.events
    clock.time = 101
    expect(runtime.state().completed).toBe(true)
    expect(runtime.events).toEqual(events)
  })

  it('rampPauseResumeAndBoundaryTarget', () => {
    const clock = new TestClock()
    const runtime = make([ramp(10, 0.5, 1.5), steady(5, 0.75)], clock)
    expect(runtime.state().currentTarget?.watts).toBe(100)
    expect(runtime.state().nextTarget?.watts).toBe(150)
    clock.time = 4
    runtime.pause()
    clock.time = 400
    const state = runtime.state()
    expect(state.paused && state.requestsTrainerIdleFloor).toBe(true)
    expect(state.elapsedSeconds).toBe(4)
    expect(Math.abs((state.currentTarget?.watts ?? 0) - 180)).toBeLessThan(0.00001)
    runtime.resume()
    expect(runtime.events).toEqual([
      event(stepEntered(0), 0, 0),
      event(paused, 4, 4),
      event(resumed, 400, 4),
    ])
    clock.time = 405
    expect(runtime.state().currentTarget?.watts).toBe(280)
    clock.time = 406
    expect(runtime.state().currentTarget?.watts).toBe(150)
    expect(runtime.state().elapsedSeconds).toBe(10)
  })

  it('skipExtendAndBiasAcrossBackgroundSizedJump', () => {
    const clock = new TestClock()
    const runtime = make([steady(10, 1), ramp(10, 1, 2), steady(10, 0.5)], clock)
    clock.time = 2
    runtime.skip()
    expect(runtime.state().elapsedSeconds).toBe(2)
    expect(runtime.state().currentTarget?.watts).toBe(200)
    clock.time = 4
    runtime.extend()
    runtime.setIntensityBias(1.1)
    expect(runtime.state().stepDurationSeconds).toBe(15)
    expect(runtime.state().nextTarget?.watts).toBe(110.00000000000001)
    clock.time = 16
    expect(Math.abs((runtime.state().currentTarget?.watts ?? 0) - 440)).toBeLessThan(0.00001)
    clock.time = 17
    expect(runtime.state().currentTarget?.watts).toBe(110.00000000000001)
    expect(runtime.events.map((e) => e.kind)).toEqual([
      stepEntered(0), skipped, stepExited(0), stepEntered(1),
      extended(5), biasChanged(1.1), stepExited(1), stepEntered(2),
    ])
    expect(runtime.events.map((e) => e.elapsedSeconds)).toEqual([0, 2, 2, 2, 4, 4, 17, 17])
    expect(runtime.events.map((e) => e.monotonicSeconds)).toEqual([0, 2, 2, 2, 4, 4, 17, 17])
    clock.time = 1000
    expect(runtime.state().elapsedSeconds).toBe(27)
    expect(runtime.events.slice(-2).map((e) => e.kind)).toEqual([stepExited(2), workoutCompleted])
    expect(runtime.events.slice(-2).map((e) => e.monotonicSeconds)).toEqual([27, 27])
  })

  it('minuteExtensionAndIntensityControlsAffectLiveStep', () => {
    const clock = new TestClock()
    const runtime = make([steady(120, 1)], clock)
    clock.time = 10
    runtime.extend(60)
    expect(runtime.state().stepDurationSeconds).toBe(180)
    expect(runtime.events.at(-1)?.kind).toEqual(extended(60))
    runtime.setIntensityBias(1.01)
    expect(runtime.state().currentTarget?.watts).toBe(202)
    runtime.setIntensityBias(1)
    expect(runtime.state().currentTarget?.watts).toBe(200)
    runtime.pause()
    expect(runtime.state().paused).toBe(true)
    expectKind(() => runtime.extend(60), RuntimeError, 'invalidCommand')
    runtime.resume()
    runtime.skip()
    expect(runtime.state().completed).toBe(true)
  })

  it('skippedFinalStepCompletesOnce', () => {
    const clock = new TestClock()
    clock.time = 50
    const runtime = make([steady(10, 1)], clock)
    clock.time = 53
    runtime.skip()
    expect(runtime.state().completed).toBe(true)
    expect(runtime.state().elapsedSeconds).toBe(3)
    expect(runtime.events).toEqual([
      event(stepEntered(0), 50, 0),
      event(skipped, 53, 3),
      event(stepExited(0), 53, 3),
      event(workoutCompleted, 53, 3),
    ])
    const events = runtime.events
    clock.time = 100
    expect(runtime.state().completed).toBe(true)
    expect(runtime.events).toEqual(events)
  })

  it('commandObservesAllCrossedBoundariesBeforeActing', () => {
    const clock = new TestClock()
    const runtime = make([steady(2, 1), steady(3, 1), steady(10, 1)], clock)
    clock.time = 8
    runtime.pause()
    expect(runtime.events).toEqual([
      event(stepEntered(0), 0, 0),
      event(stepExited(0), 2, 2),
      event(stepEntered(1), 2, 2),
      event(stepExited(1), 5, 5),
      event(stepEntered(2), 5, 5),
      event(paused, 8, 8),
    ])
    clock.time = 20
    expect(runtime.state().elapsedSeconds).toBe(8)
    expect(runtime.events.length).toBe(6)
  })

  it('skipToJumpsOverTheStepsBetweenWithoutEnteringThem', () => {
    const clock = new TestClock()
    const runtime = make([steady(10, 0.5), steady(10, 0.6), steady(10, 0.7), steady(20, 0.4)], clock)
    clock.time = 4
    runtime.skipTo(3)
    const state = runtime.state()
    expect(state.stepIndex === 3 && state.stepElapsedSeconds === 0).toBe(true)
    expect(state.stepDurationSeconds).toBe(20)
    expect(state.currentTarget?.watts).toBe(80)
    expect(state.elapsedSeconds).toBe(4)
    expect(runtime.events.map((e) => e.kind)).toEqual([stepEntered(0), skipped, stepExited(0), stepEntered(3)])
    clock.time = 24
    const done = runtime.state()
    expect(done.completed).toBe(true)
    expect(done.elapsedSeconds).toBe(24)
    expect(runtime.events.at(-1)?.kind).toEqual(workoutCompleted)
  })

  it('skipToRejectsAStepThatIsNotAhead', () => {
    const clock = new TestClock()
    const runtime = make([steady(10, 0.5), steady(10, 0.6), steady(10, 0.7)], clock)
    expectKind(() => runtime.skipTo(0), RuntimeError, 'invalidCommand')
    expectKind(() => runtime.skipTo(3), RuntimeError, 'invalidCommand')
    expectKind(() => runtime.skipTo(-1), RuntimeError, 'invalidCommand')
    expect(runtime.events.map((e) => e.kind)).toEqual([stepEntered(0)])
  })

  it('skipToWorksWhilePausedAndStaysPaused', () => {
    const clock = new TestClock()
    const runtime = make([steady(10, 0.5), steady(10, 0.6)], clock)
    clock.time = 3
    runtime.pause()
    clock.time = 50
    runtime.skipTo(1)
    let state = runtime.state()
    expect(state.paused && state.stepIndex === 1 && state.elapsedSeconds === 3).toBe(true)
    runtime.resume()
    // The 47 s of pause counted for nothing: the new step has had 9 s of its 10 s.
    clock.time = 59
    state = runtime.state()
    expect(!state.completed && state.stepElapsedSeconds === 9).toBe(true)
    clock.time = 60
    expect(runtime.state().completed).toBe(true)
  })

  it('endingTheFTPRampEffortGoesStraightToTheCoolDown', () => {
    const clock = new TestClock()
    const { flat, coolDown, coolDownStep } = ftpRamp()
    const runtime = new WorkoutRuntime(flat, 250, clock.source)
    // 5:00 warm-up, then three full minutes and 30 s into the fourth step (index 4): 62% of 250 W.
    clock.time = 300 + 3 * 60 + 30
    const riding = runtime.state()
    expect(riding.stepIndex).toBe(4)
    expect(Math.abs((riding.currentTarget?.watts ?? 0) - 155)).toBeLessThan(1e-9)
    const step = riding.stepIndex as number
    const target = coolDownStep(step)
    expect(target).toBe(coolDown)
    runtime.skipTo(target as number)
    const cooling = runtime.state()
    expect(cooling.stepIndex).toBe(coolDown)
    expect(Math.abs((cooling.currentTarget?.watts ?? 0) - 100)).toBeLessThan(1e-9)
    expect(cooling.stepDurationSeconds).toBe(300)
    expect(cooling.nextTarget).toBeNull()
    // The ride has no more steps to ask for: the cool-down is a full 5:00, then it completes.
    clock.time += 299
    expect(runtime.state().completed).toBe(false)
    clock.time += 1
    const done = runtime.state()
    expect(done.completed).toBe(true)
    const expectedElapsed = 300 + 3 * 60 + 30 + 300
    expect(done.elapsedSeconds).toBe(expectedElapsed)
    const kinds = runtime.events.map((e) => e.kind)
    expect(kinds).toContainEqual(skipped)
    expect(kinds).toContainEqual(stepExited(4))
    expect(kinds).toContainEqual(stepEntered(coolDown))
    // No step between the effort and the cool-down was entered.
    expect(kinds).not.toContainEqual(stepEntered(5))
  })

  it('theFTPRampKeepsRaisingTheTargetBeyondFiveHundredWatts', () => {
    const clock = new TestClock()
    const runtime = new WorkoutRuntime(ftpRamp().flat, 400, clock.source)
    // For a 400 W FTP the step at index 20 (the 20th minute, 126%) asks 504 W, the next 520 W.
    clock.time = 300 + 19 * 60 + 1
    expect(Math.abs((runtime.state().currentTarget?.watts ?? 0) - 504)).toBeLessThan(1e-9)
    clock.time = 300 + 20 * 60 + 1
    expect(Math.abs((runtime.state().currentTarget?.watts ?? 0) - 520)).toBeLessThan(1e-9)
    clock.time = 300 + 40 * 60 + 1
    expect(Math.abs((runtime.state().currentTarget?.watts ?? 0) - 840)).toBeLessThan(1e-9)
  })

  it('theFTPRampNeedsAnFTPToRide', () => {
    expectKind(() => new WorkoutRuntime(ftpRamp().flat, undefined, new TestClock().source), WorkoutError, 'invalidFTP')
  })

  it('rejectsInvalidInputsAndCommands', () => {
    const clock = new TestClock()
    const workout = flatten(makeWorkout([steady(1, 1)]))
    expectKind(() => new WorkoutRuntime(workout, Number.NaN, clock.source), WorkoutError, 'invalidFTP')
    clock.time = Number.POSITIVE_INFINITY
    expectKind(() => new WorkoutRuntime(workout, 200, clock.source), RuntimeError, 'invalidTime')
    clock.time = 0
    const runtime = new WorkoutRuntime(workout, 200, clock.source)
    expectKind(() => runtime.resume(), RuntimeError, 'invalidCommand')
    expectKind(() => runtime.setIntensityBias(0), RuntimeError, 'invalidBias')
    expectKind(() => runtime.setIntensityBias(Number.POSITIVE_INFINITY), RuntimeError, 'invalidBias')
    clock.time = -1
    expectKind(() => runtime.state(), RuntimeError, 'clockWentBackwards')
    clock.time = 0
    runtime.pause()
    expectKind(() => runtime.pause(), RuntimeError, 'invalidCommand')
    expectKind(() => runtime.skip(), RuntimeError, 'invalidCommand')
    expectKind(() => runtime.extend(), RuntimeError, 'invalidCommand')
    runtime.resume()
    clock.time = 1
    expect(runtime.state().completed).toBe(true)
    expectKind(() => runtime.skip(), RuntimeError, 'invalidCommand')
    expectKind(() => runtime.setIntensityBias(1.2), RuntimeError, 'invalidCommand')
  })
})
