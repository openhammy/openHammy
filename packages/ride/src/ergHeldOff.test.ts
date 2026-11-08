// Ported one to one from the Swift suite ErgHeldOffTests (19 cases; the four parameterised ones
// run once per argument, 23 Vitest cases). Each case keeps its Swift name and its scripted inputs.
//
// ERG "Held off": a rider release (stop or stall) within 30 s of the previous one keeps the floor
// until 10 s of steady pedalling, then the target ramps back over 3 s and the lockout applies.
import { flatten, makeWorkout, steady } from '@openhammy/domain/workout'
import { describe, expect, it } from 'vitest'
import { ErgBailout, ErgRideControl, type ErgEventKind, type ErgReason, type ErgState } from './erg'
import { WorkoutRuntime } from './runtime'
import { TestClock } from './testing'

/** Swift's closed range `from...to`. */
const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, index) => from + index)

const stateChanged = (from: ErgState, to: ErgState): ErgEventKind => ({ type: 'stateChanged', from, to })
const released = (reason: ErgReason): ErgEventKind => ({ type: 'released', reason })

/** Engaged at 3 s with the re-release lockout running until 13 s. */
function active(): ErgBailout {
  const machine = new ErgBailout(0, 200, 200)
  machine.start(0, 200)
  machine.tick(3, 200)
  machine.acknowledge(machine.request.id, true, 3)
  expect(machine.state).toBe('active')
  return machine
}

function pedal(
  machine: ErgBailout,
  seconds: readonly number[],
  { cadence = 90, power = 200 }: { cadence?: number | null; power?: number | null } = {},
): void {
  for (const t of seconds) machine.sample(t, cadence, power, 200, 200)
}

/** Stops pedalling from `second`; the release lands three seconds later. */
function stop(machine: ErgBailout, second: number): void {
  pedal(machine, range(second, second + 3), { cadence: 0, power: 0 })
}

/** Released by a stop at 16 s, re-engaged at 25 s; the lockout runs until 35 s. */
function releasedOnceAndBack(): ErgBailout {
  const machine = active()
  stop(machine, 13)
  expect(machine.state).toBe('released')
  pedal(machine, range(17, 25))
  machine.acknowledge(machine.request.id, true, 25)
  expect(machine.state).toBe('active')
  return machine
}

/** Held off by a second stop, released at 38 s: 22 s after the first. */
function heldOff(): ErgBailout {
  const machine = releasedOnceAndBack()
  pedal(machine, range(26, 34))
  stop(machine, 35)
  expect(machine.state).toBe('heldOff')
  return machine
}

describe('ErgHeldOffTests', () => {
  // MARK: Entering

  it.each<{ secondStop: number; expected: ErgState }>([
    { secondStop: 35, expected: 'heldOff' }, // released at 38: 22 s after
    { secondStop: 43, expected: 'heldOff' }, // released at 46: exactly 30 s after
    { secondStop: 44, expected: 'released' }, // released at 47: 31 s after
  ])('aSecondStopWithinThirtySecondsHoldsOff (secondStop: $secondStop)', ({ secondStop, expected }) => {
    const machine = releasedOnceAndBack()
    pedal(machine, range(26, secondStop - 1))
    stop(machine, secondStop)
    expect(machine.state).toBe(expected)
    expect(machine.request.watts).toBe(40)
  })

  it('aStallCountsAsARiderRelease', () => {
    const machine = active()
    pedal(machine, range(13, 18), { cadence: 40 }) // under 55 rpm against a target above 85% FTP
    expect(machine.state).toBe('released')
    expect(machine.events.at(-1)?.kind).toEqual(released('stalled'))
    pedal(machine, range(19, 27))
    machine.acknowledge(machine.request.id, true, 27)
    expect(machine.state).toBe('active')
    pedal(machine, range(28, 36))
    stop(machine, 37)
    expect(machine.state).toBe('heldOff')
  })

  it.each(['dropout', 'command failed'])('lostControlIsNotARiderRelease (disruption: %s)', (disruption) => {
    const machine = active()
    if (disruption === 'dropout') {
      machine.dropout(13)
    } else {
      machine.acknowledge(machine.request.id, false, 13)
    }
    expect(machine.state).toBe('released')
    pedal(machine, range(14, 22))
    machine.acknowledge(machine.request.id, true, 22)
    expect(machine.state).toBe('active')
    stop(machine, 32)
    expect(machine.state).toBe('released')
  })

  it('holdingOffIsLoggedAfterTheRelease', () => {
    const machine = heldOff()
    expect(machine.events.filter((e) => e.time === 38).map((e) => e.kind)).toEqual([
      stateChanged('active', 'released'),
      released('stopped'),
      stateChanged('released', 'heldOff'),
    ])
  })

  // MARK: Returning

  it('tenSecondsOfSteadyPedallingRampTheTargetBack', () => {
    const machine = heldOff()
    pedal(machine, range(39, 48))
    expect(machine.state === 'heldOff' && machine.request.watts === 40).toBe(true)
    pedal(machine, [49])
    expect(machine.state === 'spinningUp' && machine.request.watts === 40).toBe(true)
    expect(machine.events.at(-1)?.kind).toEqual(stateChanged('heldOff', 'spinningUp'))
    pedal(machine, [50])
    expect(machine.request.watts > 40 && machine.request.watts < 200).toBe(true)
    pedal(machine, range(51, 52))
    expect(machine.request.watts).toBe(200)
    machine.acknowledge(machine.request.id, true, 52)
    expect(machine.state).toBe('active')
    expect(machine.events.at(-1)?.kind).toEqual({ type: 'resumed' })
    // The ten-second lockout still follows the return.
    stop(machine, 53)
    expect(machine.state).toBe('active')
  })

  it.each<{ power: number; returns: boolean }>([
    { power: 60, returns: true },
    { power: 59, returns: false },
  ])('powerOnlyPedallingCountsFromSixtyWatts (power: $power)', ({ power, returns }) => {
    const machine = heldOff()
    pedal(machine, range(39, 49), { cadence: null, power })
    expect(machine.state).toBe(returns ? 'spinningUp' : 'heldOff')
  })

  it('easingOffRestartsTheCount', () => {
    const machine = heldOff()
    pedal(machine, range(39, 44))
    pedal(machine, [45], { cadence: 30, power: 50 })
    pedal(machine, range(46, 55))
    expect(machine.state).toBe('heldOff')
    pedal(machine, [56])
    expect(machine.state).toBe('spinningUp')
  })

  it('aGapInTheReadingsRestartsTheCount', () => {
    const machine = heldOff()
    pedal(machine, range(39, 44))
    pedal(machine, range(47, 56)) // 3 s without a reading
    expect(machine.state).toBe('heldOff')
    pedal(machine, [57])
    expect(machine.state).toBe('spinningUp')
  })

  it('aFailedReturnRampHoldsOffAgain', () => {
    const machine = heldOff()
    pedal(machine, range(39, 49))
    expect(machine.state).toBe('spinningUp')
    pedal(machine, [50], { cadence: 0, power: 0 })
    expect(machine.state === 'heldOff' && machine.request.watts === 40).toBe(true)
    expect(machine.events.filter((e) => e.time === 50).map((e) => e.kind)).toEqual([
      stateChanged('spinningUp', 'released'),
      released('stalled'),
      stateChanged('released', 'heldOff'),
    ])
  })

  it('aReleaseOutsideTheWindowAfterReturningIsOrdinary', () => {
    const machine = heldOff()
    pedal(machine, range(39, 52))
    machine.acknowledge(machine.request.id, true, 52)
    expect(machine.state).toBe('active')
    pedal(machine, range(53, 68))
    stop(machine, 69) // released at 72: 34 s after the held-off release
    expect(machine.state).toBe('released')
  })

  // MARK: Staying held off

  it('theFloorIsAcknowledgedWhileHeldOff', () => {
    const machine = heldOff()
    expect(machine.floorAcknowledged).toBe(false)
    machine.acknowledge(machine.request.id, true, 38)
    expect(machine.floorAcknowledged && machine.state === 'heldOff').toBe(true)
  })

  it('aDropoutKeepsItHeldOffAndRestartsTheCount', () => {
    const machine = heldOff()
    pedal(machine, range(39, 44))
    const before = machine.request.id
    machine.dropout(44.5)
    expect(machine.state).toBe('heldOff')
    expect(machine.request.id > before && machine.request.watts === 40).toBe(true)
    pedal(machine, range(45, 54))
    expect(machine.state).toBe('heldOff')
    pedal(machine, [55])
    expect(machine.state).toBe('spinningUp')
  })

  it('aFailedFloorCommandKeepsItHeldOff', () => {
    const machine = heldOff()
    const before = machine.request.id
    machine.acknowledge(before, false, 39)
    expect(machine.state).toBe('heldOff')
    expect(machine.request.id > before && machine.request.watts === 40).toBe(true)
  })

  it('pausingKeepsItHeldOff', () => {
    const machine = heldOff()
    machine.pause(40)
    expect(machine.state === 'heldOff' && machine.request.watts === 40).toBe(true)
    machine.resumeWorkout(45, 200)
    expect(machine.state === 'heldOff' && machine.request.watts === 40).toBe(true)
    pedal(machine, range(46, 55))
    expect(machine.state).toBe('heldOff')
    pedal(machine, [56])
    expect(machine.state).toBe('spinningUp')
  })

  it('aFreeEffortClearsTheReleaseHistory', () => {
    const machine = heldOff()
    machine.resetToFloor(40)
    expect(machine.state).toBe('released')
    machine.start(40, 200)
    machine.tick(43, 200)
    machine.acknowledge(machine.request.id, true, 43)
    expect(machine.state).toBe('active')
    stop(machine, 53) // released at 56: inside the window, but after a free effort
    expect(machine.state).toBe('released')
  })

  // MARK: Progress the ride screen shows

  it('heldOffPedallingCountsSteadySamplesUpToTheWait', () => {
    const machine = heldOff()
    expect(machine.heldOffPedalling).toBe(0)
    expect(machine.stateEnteredAt).toBe(38)
    pedal(machine, range(39, 45))
    expect(machine.heldOffPedalling).toBe(6)
    pedal(machine, range(46, 48), { cadence: 0, power: 0 })
    expect(machine.heldOffPedalling, 'stopping starts the count again').toBe(0)
    pedal(machine, range(49, 59))
    expect(machine.state).toBe('spinningUp')
    expect(machine.heldOffPedalling).toBeUndefined()
  })

  /** Readings that stop mid-count stop the count: ticks after the last sample add nothing. */
  it('heldOffPedallingStopsAtTheLastSample', () => {
    const machine = heldOff()
    pedal(machine, range(39, 44))
    expect(machine.heldOffPedalling).toBe(5)
    machine.tick(48, 200)
    expect(machine.heldOffPedalling).toBe(5)
    expect(machine.state).toBe('heldOff')
  })

  it('spinUpPedallingCountsTheGraceThenTheRampTakesOver', () => {
    const machine = active()
    stop(machine, 13)
    expect(machine.state).toBe('released')
    expect(machine.spinUpPedalling === undefined && machine.returnRampProgress === undefined).toBe(true)
    pedal(machine, range(17, 20))
    expect(machine.state).toBe('spinningUp')
    expect(machine.spinUpPedalling).toBe(3)
    expect(machine.returnRampProgress).toBeUndefined()
    machine.tick(21.5, 200)
    expect(machine.spinUpPedalling, 'measured to the last sample').toBe(3)
    pedal(machine, [22])
    expect(machine.spinUpPedalling, 'the 5 s grace is over and the ramp has begun').toBeUndefined()
    expect(machine.returnRampProgress).toBe(0)
    pedal(machine, [23])
    expect(Math.abs((machine.returnRampProgress ?? 0) - 1 / 3)).toBeLessThan(1e-9)
    expect(machine.heldOffPedalling).toBeUndefined()
  })

  it('theRideControlBringsAHeldOffTargetBackWithoutATap', () => {
    const clock = new TestClock()
    const runtime = new WorkoutRuntime(flatten(makeWorkout([steady(3_600, 0.8)])), 250, clock.source)
    const control = new ErgRideControl(0, 200, 250)
    function ride(seconds: readonly number[], power: number): void {
      for (const t of seconds) {
        clock.time = t
        control.update(clock.time, runtime.state(), false, { power, cadence: power > 0 ? 90 : 0 }, 250)
        control.acknowledge(control.planner.request.id, true, clock.time)
      }
    }
    ride(range(0, 12), 200)
    expect(control.planner.state).toBe('active')
    ride(range(13, 16), 0)
    expect(control.planner.state).toBe('released')
    ride(range(17, 34), 200)
    expect(control.planner.state).toBe('active')
    ride(range(35, 38), 0)
    expect(control.planner.state).toBe('heldOff')
    expect(control.planner.request.watts).toBe(40)
    ride(range(39, 48), 200)
    expect(control.planner.state).toBe('heldOff')
    ride(range(49, 52), 200)
    expect(control.planner.state === 'active' && control.planner.request.watts === 200).toBe(true)
  })
})
