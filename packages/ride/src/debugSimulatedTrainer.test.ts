// Ported one to one from the Swift suite DebugSimulatedTrainerTests (10 cases). Each case keeps its
// Swift name and its scripted inputs. In Swift the suite and the type are DEBUG-only.
//
// Mapping from Swift: a `nil` observation value is `null`; `.released(.dropout)` is
// `{ type: 'released', reason: 'dropout' }`; `#expect(throws:)` is `expectKind`.
import { type Step, flatten, makeWorkout, steady } from '@openhammy/domain/workout'
import { describe, expect, it } from 'vitest'
import { DebugSimulatedTrainer, DebugSimulatedTrainerError, type DebugSnapshot } from './debugSimulatedTrainer'
import { TestClock, expectKind } from './testing'

/** Swift's closed range `from...to`. */
const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, index) => from + index)

function make(clock: TestClock, steps: readonly Step[] = [steady(20, 1), steady(20, 0.5)]): DebugSimulatedTrainer {
  return new DebugSimulatedTrainer(flatten(makeWorkout(steps, 'relative')), 200, clock.source)
}

const last = <T>(items: readonly T[]): T | undefined => items[items.length - 1]
const first = (snapshot: DebugSnapshot) => snapshot.commands[0] as NonNullable<DebugSnapshot['commands'][number]>

describe('DebugSimulatedTrainerTests', () => {
  it('scriptedBoundariesAndExplicitOutcomes', () => {
    const clock = new TestClock()
    const trainer = make(clock)
    const floor = trainer.poll()
    expect(floor.commands.length === 1 && first(floor).watts === 40).toBe(true)
    expect(floor.safetyState === 'released' && !floor.floorAcknowledged).toBe(true)
    expectKind(() => trainer.respond(999, true), DebugSimulatedTrainerError, 'unknownRequest')
    clock.time = 1
    let step = trainer.manualResume()
    expect(step.commands.length === 1 && first(step).watts === 40).toBe(true)
    const oldID = first(step).id
    clock.time = 2.5
    step = trainer.poll({ powerWatts: 100, cadenceRPM: 65 })
    expect(last(step.commands)?.watts).toBe(120)
    clock.time = 4
    step = trainer.poll({ powerWatts: 180, cadenceRPM: 65 })
    expect(last(step.commands)?.watts === 200 && step.safetyState === 'spinningUp').toBe(true)
    const finalID = first(step).id
    const late = trainer.respond(oldID, true)
    expect(late.safetyState).toBe('spinningUp')
    expect(last(trainer.outcomes)?.requestID).toBe(oldID)
    step = trainer.respond(finalID, false)
    expect(step.safetyState === 'released' && last(step.commands)?.watts === 40).toBe(true)
    expect(step.floorAcknowledged).toBe(false)
    expectKind(() => trainer.respond(finalID, true), DebugSimulatedTrainerError, 'unknownRequest')
    clock.time = 20
    step = trainer.poll()
    expect(step.workout.stepIndex === 1 && step.workout.currentTarget?.watts === 100).toBe(true)
    expect(step.workout.elapsedSeconds).toBe(20)
    expect(step.commands).toHaveLength(0) // missing samples cannot synthesize a trainer response
    expect(
      trainer.workoutEvents.some((event) => event.kind.type === 'stepEntered' && event.kind.index === 1 && event.monotonicSeconds === 20),
    ).toBe(true)
    clock.time = 40
    step = trainer.poll()
    expect(step.workout.completed && step.workout.elapsedSeconds === 40).toBe(true)
    expect(step.commands.length === 0 && step.safetyState === 'released').toBe(true)
    expect(trainer.outcomes).toHaveLength(2)
  })

  it('skippingFinalStepRequestsFloorImmediately', () => {
    const clock = new TestClock()
    const trainer = make(clock, [steady(100, 1)])
    trainer.poll()
    trainer.manualResume()
    clock.time = 3
    const high = trainer.poll()
    expect(last(high.commands)?.watts).toBe(200)
    const completed = trainer.skip()
    expect(completed.workout.completed).toBe(true)
    expect(completed.safetyState).toBe('released')
    expect(completed.commands.length === 1 && first(completed).watts === 40).toBe(true)
    const late = trainer.respond(first(high).id, true)
    expect(late.safetyState === 'released' && late.commands.length === 0).toBe(true)
  })

  it('clockCompletionRequestsFloorAcrossCommands', () => {
    for (const command of range(0, 5)) {
      const clock = new TestClock()
      const trainer = make(clock, [steady(20, 1)])
      trainer.poll()
      trainer.manualResume()
      clock.time = 3
      const high = trainer.poll()
      expect(last(high.commands)?.watts).toBe(200)
      clock.time = 20
      let finished: DebugSnapshot
      switch (command) {
        case 0:
          finished = trainer.manualResume()
          break
        case 1:
          finished = trainer.pause()
          break
        case 2:
          finished = trainer.resumeWorkout()
          break
        case 3:
          finished = trainer.skip()
          break
        case 4:
          finished = trainer.extend()
          break
        default:
          finished = trainer.setIntensityBias(1.1)
      }
      expect(finished.workout.completed).toBe(true)
      expect(finished.safetyState).toBe('released')
      expect(finished.commands.length === 1 && first(finished).watts === 40).toBe(true)
      expect(last(trainer.safetyEvents)?.kind).toStrictEqual({ type: 'released', reason: 'dropout' })
      const waiting = trainer.poll()
      expect(waiting.workout.completed && waiting.commands.length === 0).toBe(true)
    }
  })

  it('stopStallMissingCadenceAndDropoutNeverSendHighFirst', () => {
    const clock = new TestClock()
    const trainer = make(clock, [steady(100, 1)])
    trainer.poll()
    trainer.manualResume()
    clock.time = 3
    const ramp = trainer.poll()
    expect(last(ramp.commands)?.watts).toBe(200)
    const active = trainer.respond(first(ramp).id, true)
    expect(active.safetyState).toBe('active')
    // Nil cadence uses actual power. Nil power too is missing, not a stop.
    for (const t of range(4, 13)) {
      clock.time = t
      trainer.poll({ powerWatts: null, cadenceRPM: null })
    }
    for (const t of range(14, 17)) {
      clock.time = t
      const result = trainer.poll({ powerWatts: 0, cadenceRPM: null })
      if (t === 17) {
        expect(result.safetyState === 'released' && last(result.commands)?.watts === 40).toBe(true)
      }
    }
    clock.time = 18
    const dropped = trainer.dropout()
    expect(dropped.commands.length === 1 && first(dropped).watts === 40).toBe(true)
    expect(dropped.floorAcknowledged).toBe(false)
    const acknowledged = trainer.respond(first(dropped).id, true)
    expect(acknowledged.floorAcknowledged && acknowledged.safetyState === 'released').toBe(true)
    expect(trainer.safetyEvents.some((event) => event.kind.type === 'released' && event.kind.reason === 'stopped')).toBe(true)
    expect(trainer.safetyEvents.some((event) => event.kind.type === 'dropout')).toBe(true)
  })

  it('pauseBoundaryAndLateAckCannotActivate', () => {
    const clock = new TestClock()
    const trainer = make(clock)
    trainer.poll()
    trainer.manualResume()
    clock.time = 3
    const high = trainer.poll()
    expect(last(high.commands)?.watts).toBe(200)
    clock.time = 4
    const paused = trainer.pause()
    expect(paused.workout.paused && paused.workout.requestsTrainerIdleFloor).toBe(true)
    expect(paused.commands.length === 1 && first(paused).watts === 40).toBe(true)
    const late = trainer.respond(first(high).id, true)
    expect(late.safetyState !== 'active' && !late.floorAcknowledged).toBe(true)
    clock.time = 19
    const waiting = trainer.poll()
    expect(waiting.workout.elapsedSeconds === 4 && waiting.commands.length === 0).toBe(true)
    trainer.resumeWorkout()
    clock.time = 20
    const resumed = trainer.poll()
    expect(resumed.workout.elapsedSeconds).toBe(5)
    expect(resumed.safetyState).not.toBe('active')
  })

  it('pauseFloorAfterFailedRampCanBeAcknowledged', () => {
    const clock = new TestClock()
    const trainer = make(clock)
    trainer.poll()
    trainer.manualResume()
    clock.time = 3
    const high = trainer.poll()
    expect(last(high.commands)?.watts).toBe(200)
    const failed = trainer.respond(first(high).id, false)
    expect(failed.safetyState).toBe('released')
    clock.time = 4
    const spinning = trainer.poll({ powerWatts: 100, cadenceRPM: 65 })
    expect(spinning.safetyState).toBe('spinningUp')
    clock.time = 5
    const paused = trainer.pause()
    expect(paused.safetyState === 'released' && paused.commands.length === 1).toBe(true)
    const floorID = first(paused).id
    clock.time = 6
    const waiting = trainer.poll()
    expect(waiting.commands.length === 0 && waiting.safetyState === 'released').toBe(true)
    const acknowledged = trainer.respond(floorID, true)
    expect(acknowledged.floorAcknowledged && acknowledged.commands.length === 0).toBe(true)
    expect(acknowledged.safetyState).toBe('released')
  })

  it('activeFailureAfterUnchangedTickReleasesToFloor', () => {
    const clock = new TestClock()
    const trainer = make(clock, [steady(4, 1), steady(100, 0.5)])
    trainer.poll()
    trainer.manualResume()
    clock.time = 3
    const ramp = trainer.poll()
    const active = trainer.respond(first(ramp).id, true)
    expect(active.safetyState).toBe('active')
    clock.time = 4
    const lower = trainer.poll()
    expect(lower.commands.length === 1 && first(lower).watts === 100).toBe(true)
    clock.time = 5
    const steadyState = trainer.poll()
    expect(steadyState.commands).toHaveLength(0)
    const failed = trainer.respond(first(lower).id, false)
    expect(failed.safetyState).toBe('released')
    expect(failed.commands.length === 1 && first(failed).watts === 40).toBe(true)
  })

  it('rampFailureAtSameTimeReleasesToFloor', () => {
    const clock = new TestClock()
    const trainer = make(clock, [steady(100, 1)])
    trainer.poll()
    clock.time = 1
    const resumed = trainer.manualResume()
    expect(resumed.commands.length === 1 && first(resumed).watts === 40).toBe(true)
    const failed = trainer.respond(first(resumed).id, false)
    expect(failed.safetyState === 'released' && last(failed.commands)?.watts === 40).toBe(true)
    expect(trainer.safetyEvents.some((event) => event.kind.type === 'released' && event.kind.reason === 'commandFailed')).toBe(true)
    clock.time = 2.5
    const retry = trainer.manualResume()
    clock.time = 4
    const middle = trainer.poll()
    expect(middle.commands.length === 1 && first(middle).watts === 120).toBe(true)
    const unchanged = trainer.poll()
    expect(unchanged.commands.length === 0 && retry.safetyState === 'spinningUp').toBe(true)
    const middleFailed = trainer.respond(first(middle).id, false)
    expect(middleFailed.safetyState).toBe('released')
  })

  it('cadenceStallAndMissingDataGapCannotClaimRecovery', () => {
    const clock = new TestClock()
    const trainer = make(clock, [steady(100, 1)])
    trainer.poll()
    trainer.manualResume()
    clock.time = 3
    const high = trainer.poll()
    trainer.respond(first(high).id, true)
    for (const t of range(14, 19)) {
      clock.time = t
      const result = trainer.poll({ powerWatts: 180, cadenceRPM: 54 })
      if (t === 19) {
        expect(result.safetyState === 'released' && last(result.commands)?.watts === 40).toBe(true)
      }
    }
    expect(trainer.safetyEvents.some((event) => event.kind.type === 'released' && event.kind.reason === 'stalled')).toBe(true)
    for (const t of range(20, 25)) {
      clock.time = t
      trainer.poll({ powerWatts: null, cadenceRPM: 65 })
    }
    clock.time = 29
    const gap = trainer.poll() // no observation across the gap
    expect(gap.safetyState !== 'active' && last(gap.commands)?.watts === 40).toBe(true)
    expect(trainer.safetyEvents.some((event) => event.kind.type === 'released' && event.kind.reason === 'sampleGap')).toBe(true)
  })

  it('boundaryChangesTargetBeforeLateAcknowledgement', () => {
    const clock = new TestClock()
    const trainer = make(clock, [steady(3, 1), steady(10, 0.5)])
    trainer.poll()
    trainer.manualResume()
    clock.time = 2.9
    const old = trainer.poll()
    clock.time = 3
    const next = trainer.respond(first(old).id, true)
    expect(next.workout.stepIndex === 1 && next.workout.currentTarget?.watts === 100).toBe(true)
    expect(next.safetyState).not.toBe('active')
    expect(last(next.commands)?.watts).toBe(100)
  })
})
