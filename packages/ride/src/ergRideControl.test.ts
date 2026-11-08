// Ported one to one from the Swift suite ErgRideControlTests (9 cases, including the two
// FreeEffortRelease cases). Each case keeps its Swift name and its scripted inputs.
//
// Mapping from Swift: `RideEvent.Kind` (the ride journal, a later slice) is the string the
// release returns for the journal, 'freeEffortReleased' or 'freeEffortReleaseFailed'; a Swift nil
// is `undefined` for a missing event and `null` for a release dropped before it was written.
import { flatten, makeWorkout, ramp, steady } from '@openhammy/domain/workout'
import { describe, expect, it } from 'vitest'
import { ErgBailout, ErgRideControl, FreeEffortRelease } from './erg'
import { parsePowerRange } from './ftms'
import { WorkoutRuntime } from './runtime'
import { TestClock } from './testing'

/** Swift's closed range `from...to`. */
const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, index) => from + index)

describe('ErgRideControlTests', () => {
  it('delayedCompletedRampAckDoesNotStarveOnChangingWorkoutTarget', () => {
    const planner = new ErgBailout(0, 200, 250)
    planner.start(0, 200)
    planner.tick(2, 210)
    const partial = planner.request.id
    planner.tick(3, 220)
    const completed = planner.request.id
    planner.tick(4, 230)
    planner.acknowledge(partial, true, 4)
    expect(planner.state).toBe('spinningUp')
    planner.acknowledge(completed, true, 4.5)
    expect(planner.state).toBe('active')
    expect(planner.request.watts).toBe(230)
    planner.dropout(5)
    planner.acknowledge(completed, true, 6)
    expect(planner.state).toBe('released')
  })

  it('workoutTargetsAndClockRemainIndependentFromSafety', () => {
    const clock = new TestClock()
    const workout = flatten(makeWorkout([steady(20, 0.8), ramp(60, 0.5, 1)], 'relative'))
    const runtime = new WorkoutRuntime(workout, 250, clock.source)
    const control = new ErgRideControl(0, 200, 250)
    control.update(0, runtime.state(), true, { power: 0 }, 250)
    expect(control.planner.request.watts).toBe(40)
    for (const t of range(1, 4)) {
      clock.time = t
      control.update(clock.time, runtime.state(), false, { power: 180 }, 250)
      control.acknowledge(control.planner.request.id, true, clock.time)
    }
    expect(control.planner.state).toBe('active')
    clock.time = 5
    runtime.pause()
    control.update(5, runtime.state(), false, null, 250)
    expect(control.planner.request.watts).toBe(40)
    clock.time = 15
    runtime.resume()
    control.update(15, runtime.state(), false, null, 250)
    expect(control.planner.request.watts).toBe(200)
    control.acknowledge(control.planner.request.id, true, 15)
    clock.time = 30
    control.dropout(30)
    expect(runtime.state().elapsedSeconds).toBe(20)
    expect(control.planner.state).toBe('released')
    for (const t of range(31, 36)) {
      clock.time = t
      control.update(clock.time, runtime.state(), false, { power: 60 }, 250)
    }
    expect(control.planner.request.watts).toBe(40)
    clock.time = 37
    runtime.setIntensityBias(1.1)
    runtime.extend(60)
    const state = runtime.state()
    control.update(37, state, false, { power: 60 }, 250)
    expect(control.planner.request.watts).toBeGreaterThan(40)
    expect(control.planner.request.watts).toBeLessThan((state.currentTarget as { watts: number }).watts)
    expect(state.elapsedSeconds).toBe(27)
    expect(state.stepDurationSeconds).toBe(120)
  })

  it('reachingReportedCeilingIsNotMistakenForAStall', () => {
    const clock = new TestClock()
    const workout = flatten(makeWorkout([steady(120, 1.5)], 'relative'))
    const runtime = new WorkoutRuntime(workout, 1000, clock.source)
    const supported = parsePowerRange([30, 0, 88, 2, 1, 0])
    const control = new ErgRideControl(0, 1500, 1000)
    control.update(0, runtime.state(), false, null, 1000, supported)
    clock.time = 3
    control.update(3, runtime.state(), false, null, 1000, supported)
    control.acknowledge(control.planner.request.id, true, 3)
    for (const second of range(14, 24)) {
      clock.time = second
      control.update(clock.time, runtime.state(), false, { power: 600 }, 1000, supported)
    }
    expect(control.planner.request.watts).toBe(600)
    expect(control.planner.state).toBe('active')
  })

  it('resumeWhileDisconnectedCannotDeferASnapToReconnect', () => {
    const clock = new TestClock()
    const workout = flatten(makeWorkout([steady(120, 0.8)], 'relative'))
    const runtime = new WorkoutRuntime(workout, 250, clock.source)
    const control = new ErgRideControl(0, 200, 250)
    control.update(0, runtime.state(), false, null, 250)
    clock.time = 3
    control.update(3, runtime.state(), false, null, 250)
    control.acknowledge(control.planner.request.id, true, 3)
    clock.time = 5
    runtime.pause()
    control.update(5, runtime.state(), false, null, 250)
    control.dropout(6)
    clock.time = 7
    runtime.resume() // No commands can be sent to the disconnected trainer.
    clock.time = 8
    control.update(8, runtime.state(), false, { power: 60 }, 250)
    expect(control.planner.request.watts).toBe(40)
    expect(control.planner.state).toBe('spinningUp')
  })

  it('startAndManualPauseUseDifferentResumePaths', () => {
    const planner = new ErgBailout(0, 200, 250)
    expect(planner.request.watts).toBe(40)
    planner.start(1, 200)
    planner.tick(2.5, 200)
    expect(planner.request.watts).toBe(120)
    planner.tick(4, 200)
    expect(planner.state).not.toBe('active')
    planner.acknowledge(planner.request.id, true, 4)
    expect(planner.state).toBe('active')
    planner.pause(5)
    expect(planner.request.watts).toBe(40)
    planner.resumeWorkout(8, 210)
    expect(planner.request.watts).toBe(210)
    expect(planner.state).not.toBe('active')
    planner.acknowledge(planner.request.id, true, 8)
    expect(planner.state).toBe('active')
    planner.dropout(10)
    expect(planner.request.watts).toBe(40)
    expect(planner.state).toBe('released')
    for (const t of range(11, 16)) planner.sample(t, null, 60, 300, 250)
    expect(planner.request.watts).toBe(40)
    planner.sample(17, null, 60, 300, 250)
    expect(planner.request.watts > 40 && planner.request.watts < 300).toBe(true)
    // A disconnected session's high acknowledgement can never reactivate a newer floor.
    const stale = planner.request.id
    planner.dropout(18)
    planner.acknowledge(stale, true, 19)
    expect(planner.state).not.toBe('active')
  })

  it('unpauseAfterPauseWhileReleasedStaysAtFloor', () => {
    const clock = new TestClock()
    const workout = flatten(makeWorkout([steady(120, 0.8)], 'relative'))
    const runtime = new WorkoutRuntime(workout, 250, clock.source)
    const control = new ErgRideControl(0, 200, 250)
    control.update(0, runtime.state(), false, null, 250)
    clock.time = 3
    control.update(3, runtime.state(), false, null, 250)
    control.acknowledge(control.planner.request.id, true, 3)
    expect(control.planner.state).toBe('active')
    for (const t of range(13, 16)) {
      clock.time = t
      control.update(clock.time, runtime.state(), false, { power: 0 }, 250)
    }
    expect(control.planner.state).toBe('released')
    expect(control.planner.request.watts).toBe(40)
    clock.time = 17
    runtime.pause()
    control.update(17, runtime.state(), false, null, 250)
    clock.time = 20
    runtime.resume()
    control.update(20, runtime.state(), false, null, 250)
    expect(control.planner.state).toBe('released')
    expect(control.planner.request.watts).toBe(40)
    control.acknowledge(control.planner.request.id, true, 20)
    expect(control.planner.state).toBe('released')
    for (const t of range(21, 26)) {
      clock.time = t
      control.update(clock.time, runtime.state(), false, { power: 60 }, 250)
    }
    expect(control.planner.state).toBe('spinningUp')
    expect(control.planner.request.watts).toBe(40)
    clock.time = 27
    control.update(27, runtime.state(), false, { power: 60 }, 250)
    expect(control.planner.request.watts > 40 && control.planner.request.watts < 200).toBe(true)
    clock.time = 29
    control.update(29, runtime.state(), false, { power: 60 }, 250)
    control.acknowledge(control.planner.request.id, true, 29)
    expect(control.planner.state).toBe('active')
    clock.time = 30
    runtime.pause()
    control.update(30, runtime.state(), false, null, 250)
    clock.time = 31
    runtime.resume()
    control.update(31, runtime.state(), false, null, 250)
    expect(control.planner.request.watts).toBe(200)
    control.acknowledge(control.planner.request.id, true, 31)
    expect(control.planner.state).toBe('active')
    for (const t of range(41, 44)) {
      clock.time = t
      control.update(clock.time, runtime.state(), false, { power: 0 }, 250)
    }
    // A second release within 30 s is held off; still no tap is ever required.
    expect(control.planner.state).toBe('heldOff')
    for (const t of range(45, 58)) {
      clock.time = t
      control.update(clock.time, runtime.state(), false, { power: 60 }, 250)
      control.acknowledge(control.planner.request.id, true, clock.time)
    }
    expect(control.planner.state === 'active' && control.planner.request.watts === 200).toBe(true)
  })

  it('endingAFreeEffortRequestsTheFloorThenRampsOnceCommandsAreAllowed', () => {
    const clock = new TestClock()
    const workout = flatten(makeWorkout([steady(3_600, 0.8)], 'relative'))
    const runtime = new WorkoutRuntime(workout, 250, clock.source)
    const control = new ErgRideControl(0, 200, 250)
    for (const t of range(0, 4)) {
      clock.time = t
      control.update(clock.time, runtime.state(), false, { power: 180 }, 250)
      control.acknowledge(control.planner.request.id, true, clock.time)
    }
    expect(control.planner.state === 'active' && control.planner.request.watts === 200).toBe(true)
    const before = control.planner.events.length
    clock.time = 1_300
    control.endFreeEffort(1_300)
    expect(control.planner.request.watts).toBe(40)
    // Control not yet granted: the floor stays requested and no ramp starts.
    control.update(1_301, runtime.state(), true, { power: 180 }, 250)
    expect(control.planner.state === 'released' && control.planner.request.watts === 40).toBe(true)
    clock.time = 1_302
    control.update(1_302, runtime.state(), false, { power: 180 }, 250)
    expect(control.planner.state === 'spinningUp' && control.planner.request.watts === 40).toBe(true)
    clock.time = 1_305
    control.update(1_305, runtime.state(), false, { power: 180 }, 250)
    expect(control.planner.request.watts).toBe(200)
    control.acknowledge(control.planner.request.id, true, 1_305)
    expect(control.planner.state).toBe('active')
    expect(control.planner.events.slice(before).some((e) => e.kind.type === 'released')).toBe(false)
  })

  it('controlLossAfterAConfirmedReleaseIsNotAFailedRelease', () => {
    const release = new FreeEffortRelease()
    let sent = release.begin(true)
    let journalled = release.complete(true)
    expect(sent && journalled === 'freeEffortReleased').toBe(true)
    // Control Permission Lost: control is blocked until the disconnect callback and reconnect.
    release.controlLost()
    expect(release.state).toBe('idle')
    sent = release.begin(false)
    expect(!sent && release.state === 'idle', 'Nothing is queued while control is blocked').toBe(true)
    // After reconnecting the release is queued behind the control request, and the trainer
    // drops again before it is written: that is no refusal, so it is sent again.
    sent = release.begin(true)
    journalled = release.complete(null)
    expect(sent && journalled === undefined && release.state === 'idle').toBe(true)
    sent = release.begin(true)
    journalled = release.complete(true)
    expect(sent && journalled === 'freeEffortReleased' && release.state === 'released').toBe(true)
  })

  it('refusedOrUnavailableReleaseFailsOnceAndIsNotRetried', () => {
    const refused = new FreeEffortRelease()
    let sent = refused.begin(true)
    let journalled = refused.complete(false)
    expect(sent && journalled === 'freeEffortReleaseFailed' && refused.state === 'failed').toBe(true)
    refused.controlLost()
    sent = refused.begin(true)
    expect(!sent && refused.state === 'failed').toBe(true)
    // A late response after the outcome changes nothing.
    journalled = refused.complete(true)
    expect(journalled === undefined && refused.state === 'failed').toBe(true)
    const unavailable = new FreeEffortRelease()
    journalled = unavailable.unavailable()
    expect(journalled).toBe('freeEffortReleaseFailed')
    journalled = unavailable.unavailable()
    expect(journalled, 'Journalled once').toBeUndefined()
    sent = unavailable.begin(true)
    expect(sent).toBe(false)
  })
})
