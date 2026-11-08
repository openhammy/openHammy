// Ported one to one from the Swift suites PedallingStartGateTests (1 case) and RideBackgroundTests
// (11 cases: RideClock, ReadOnlyRideDriver and RideSampleSchedule under late, irregular and absent
// ticks). Each case keeps its Swift name and its scripted inputs. The last describe holds cases
// that have no Swift test: the injected clocks.
//
// Like the Swift suite, these exercise the portable pieces only; they do not prove real
// background Bluetooth delivery.
import { type Step, flatten, makeWorkout, steady } from '@openhammy/domain/workout'
import { describe, expect, it } from 'vitest'
import { PedallingStartGate, RideClock, RideSampleSchedule, systemRideClock } from './clock'
import { ReadOnlyRideDriver, type RuntimeEventKind } from './runtime'
import { TestClock } from './testing'

describe('PedallingStartGateTests', () => {
  it('testOnlyFirstFinitePositivePowerStartsRide', () => {
    const gate = new PedallingStartGate()
    for (const power of [null, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(gate.observe(power)).toBe(false)
      expect(gate.started).toBe(false)
    }
    expect(gate.observe(0.5)).toBe(true)
    expect(gate.started).toBe(true)
    for (const power of [0, null, 180]) {
      expect(gate.observe(power)).toBe(false)
      expect(gate.started).toBe(true)
    }
  })
})

const stepEntered = (index: number): RuntimeEventKind => ({ type: 'stepEntered', index })
const stepExited = (index: number): RuntimeEventKind => ({ type: 'stepExited', index })

function driver(clock: TestClock, steps: readonly Step[]): ReadOnlyRideDriver {
  return new ReadOnlyRideDriver(flatten(makeWorkout(steps)), 200, clock.source)
}

/** Consecutive pairs, as Swift's `zip(times, times.dropFirst())`. */
function pairs(times: readonly number[]): [number, number][] {
  return times.slice(1).map((time, index): [number, number] => [times[index] as number, time])
}

describe('RideBackgroundTests', () => {
  it('rideClockIsFiniteAndNeverGoesBackwards', () => {
    const clock = systemRideClock()
    let previous = clock.now()
    expect(Number.isFinite(previous)).toBe(true)
    for (let index = 0; index < 1000; index += 1) {
      const now = clock.now()
      expect(now).toBeGreaterThanOrEqual(previous)
      previous = now
    }
    expect(clock.source.now()).toBeGreaterThanOrEqual(previous)
  })

  it('elapsedFollowsTheClockNotTheNumberOfTicks', () => {
    const clock = new TestClock()
    const ride = driver(clock, [steady(30, 0.5), steady(30, 0.8)])
    // Irregular, late ticks, then a 20 s gap with none at all.
    for (const time of [0.4, 1.7, 1.7, 5.2, 9.9, 10.0, 30.0]) {
      clock.time = time
      const state = ride.poll().workout
      expect(Math.abs(state.elapsedSeconds - time)).toBeLessThan(1e-9)
    }
    clock.time = 50
    const afterGap = ride.poll().workout
    expect(afterGap.elapsedSeconds).toBe(50)
    expect(afterGap.stepIndex).toBe(1)
    expect(afterGap.stepElapsedSeconds).toBe(20)
    expect(afterGap.currentTarget?.watts).toBe(160)
  })

  it('aGapSpanningStepsAdvancesEachOnceAndNeverDuplicatesEvents', () => {
    const clock = new TestClock()
    const ride = driver(clock, [steady(10, 0.5), steady(10, 0.6), steady(10, 0.7)])
    clock.time = 25 // One tick, 25 s late: two boundaries crossed.
    for (let index = 0; index < 5; index += 1) ride.poll() // Repeated polls at the same instant change nothing.
    const events = ride.workoutEvents
    expect(events.map((e) => e.kind)).toEqual([stepEntered(0), stepExited(0), stepEntered(1), stepExited(1), stepEntered(2)])
    expect(events.map((e) => e.monotonicSeconds)).toEqual([0, 10, 10, 20, 20])
    clock.time = 26
    ride.poll()
    expect(ride.workoutEvents.length).toBe(events.length)
    // A very long gap completes the workout once, at the workout's end, not at the late tick.
    clock.time = 10_000
    const done = ride.poll().workout
    expect(done.completed && done.elapsedSeconds === 30).toBe(true)
    expect(ride.workoutEvents.filter((e) => e.kind.type === 'workoutCompleted').length).toBe(1)
    expect(ride.workoutEvents.at(-1)?.monotonicSeconds).toBe(30)
  })

  it('pausedTimeStaysOutOfElapsedAcrossAGap', () => {
    const clock = new TestClock()
    const ride = driver(clock, [steady(100, 0.5)])
    clock.time = 10
    ride.pause()
    clock.time = 70 // A minute paused with no ticks in between.
    const paused = ride.poll().workout
    expect(paused.paused && paused.elapsedSeconds === 10).toBe(true)
    clock.time = 75
    const resumed = ride.resumeWorkout().workout
    clock.time = 80
    expect(ride.poll().workout.elapsedSeconds).toBe(15)
    expect(resumed.elapsedSeconds).toBe(10)
  })

  it('timerTicksSampleAtOneHertz', () => {
    const schedule = new RideSampleSchedule()
    schedule.begin(0)
    let samples = 0
    for (let second = 1; second <= 60; second += 1) if (schedule.due(second)) samples += 1
    expect(samples).toBe(60)
  })

  it('notificationBurstsNeverSampleFasterThanOneHertz', () => {
    const schedule = new RideSampleSchedule()
    schedule.begin(0)
    const times: number[] = []
    let time = 0
    // Irregular 130/210/170/240 ms notifications for a minute.
    for (let index = 0; index < 400; index += 1) {
      time += [0.13, 0.21, 0.17, 0.24][index % 4] as number
      if (schedule.due(time)) times.push(time)
    }
    expect(times.length).toBeGreaterThan(0)
    for (const [earlier, later] of pairs(times)) expect(later - earlier).toBeGreaterThanOrEqual(0.5)
    expect(times.length).toBeLessThanOrEqual(Math.ceil(time))
    expect(times.length).toBeGreaterThanOrEqual(Math.floor(time) - 1)
  })

  it('jitteredOneHertzNotificationsWithoutATimerRecordEverySecond', () => {
    const schedule = new RideSampleSchedule()
    schedule.begin(0)
    // A locked phone: no timer, trainer-only notifications about once a second with jitter.
    const jitter = [-0.02, 0.01, -0.03, 0.02, -0.2, 0.2, -0.15, 0.1] as const
    let samples = 0
    for (let second = 1; second <= 60; second += 1) {
      if (schedule.due(second + (jitter[second % jitter.length] as number))) samples += 1
    }
    expect(samples).toBe(60)
  })

  it('timerAndNotificationsTogetherStayNearOneHertz', () => {
    const schedule = new RideSampleSchedule()
    schedule.begin(0)
    // A 1 s timer with 15 ms of jitter, interleaved with irregular notifications, for a minute.
    const ticks: number[] = Array.from({ length: 60 }, (_, index) => index + 1).map((second) => second + (second % 3 === 0 ? 0.015 : -0.015))
    let time = 0
    for (let index = 0; index < 400; index += 1) {
      time += [0.13, 0.21, 0.17, 0.24][index % 4] as number
      if (time < 60) ticks.push(time)
    }
    const times: number[] = []
    for (const at of [...ticks].sort((a, b) => a - b)) if (schedule.due(at)) times.push(at)
    expect(times.length >= 55 && times.length <= 65).toBe(true)
    for (const [earlier, later] of pairs(times)) expect(later - earlier).toBeGreaterThanOrEqual(0.5)
  })

  it('aLongGapGivesOneSampleNotABackfill', () => {
    const schedule = new RideSampleSchedule()
    schedule.begin(0)
    expect(schedule.due(1)).toBe(true)
    // Nothing runs for 90 s, e.g. the app was suspended; the next tick records one sample.
    expect(schedule.due(91)).toBe(true)
    expect(schedule.due(91.2)).toBe(false)
    expect(schedule.due(91.5)).toBe(false)
    expect(schedule.due(92)).toBe(true)
    expect(schedule.lastSample).toBe(92)
  })

  it('jitteredOneHertzNotificationsAfterAGapRecordEverySecondWithoutDoubling', () => {
    const schedule = new RideSampleSchedule()
    schedule.begin(0)
    expect(schedule.due(1)).toBe(true)
    // The phone wakes after 90 s with no ticks, then notifications resume about once a second.
    const jitter = [-0.02, 0.01, -0.03, 0.02, -0.2, 0.2, -0.15, 0.1] as const
    const times: number[] = []
    const ticks = [91, 91.5, ...Array.from({ length: 59 }, (_, index) => 92 + index).map((second) => second + (jitter[second % jitter.length] as number))]
    for (const at of ticks) if (schedule.due(at)) times.push(at)
    expect(times[0]).toBe(91)
    expect(times.length).toBe(60)
    for (const [earlier, later] of pairs(times)) expect(later - earlier).toBeGreaterThanOrEqual(0.5)
  })

  it('timeThatDoesNotAdvanceNeverSamplesTwice', () => {
    const schedule = new RideSampleSchedule()
    expect(schedule.due(5)).toBe(true) // Nothing recorded yet, so the first is due.
    expect(schedule.due(5)).toBe(false)
    expect(schedule.due(4)).toBe(false)
    expect(schedule.due(Number.NaN)).toBe(false)
    expect(schedule.lastSample).toBe(5)
  })
})

describe('RideClock (no Swift test: the clocks are injected)', () => {
  it('reads the monotonic source for time and the wall source only for labels', () => {
    let monotonic = 12.5
    let wall = Date.UTC(2026, 10, 8, 9, 30)
    const clock = new RideClock({ monotonic: () => monotonic, wallMilliseconds: () => wall })
    expect(clock.now()).toBe(12.5)
    expect(clock.source.now()).toBe(12.5)
    monotonic = 13
    expect(clock.source.now()).toBe(13)
    expect(clock.wallDate().toISOString()).toBe('2026-11-08T09:30:00.000Z')
    // The wall clock jumping back changes no elapsed time, which is the monotonic clock's alone.
    wall -= 3_600_000
    expect(clock.wallDate().toISOString()).toBe('2026-11-08T08:30:00.000Z')
    expect(clock.now()).toBe(13)
  })

  it('drives a workout from its source', () => {
    let monotonic = 100
    const clock = new RideClock({ monotonic: () => monotonic, wallMilliseconds: () => 0 })
    const ride = new ReadOnlyRideDriver(flatten(makeWorkout([steady(30, 0.5)])), 200, clock.source)
    monotonic = 112
    expect(ride.poll().workout.elapsedSeconds).toBe(12)
  })
})
