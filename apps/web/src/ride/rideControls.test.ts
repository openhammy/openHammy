// Ported one to one from the Swift suite RideControlsTests (3 cases). Both ride layouts and the
// keyboard shortcuts send ride control commands, so what a control does is decided there once.
import { flatten, makeWorkout, steady } from '@openhammy/domain/workout'
import { ReadOnlyRideDriver } from '@openhammy/ride/runtime'
import { TestClock } from '@openhammy/ride/testing'
import { describe, expect, it } from 'vitest'
import { applyControl, isControlAvailable, rideControlCommands, rideShortcuts, shortcutKey, shortcutUsesCommand } from './rideControls'

function driver(clock: TestClock): ReadOnlyRideDriver {
  return new ReadOnlyRideDriver(flatten(makeWorkout([steady(60, 0.8)])), 200, clock.source)
}

describe('RideControlsTests', () => {
  it('theIntensityCommandsMoveOnePercentAndStopAtTheEnds', () => {
    const ride = driver(new TestClock())
    let state = ride.poll().workout
    state = applyControl('increaseIntensity', ride, state).workout
    expect(Math.abs(state.intensityBias - 1.01)).toBeLessThan(1e-9)
    state = applyControl('decreaseIntensity', ride, state).workout
    state = applyControl('decreaseIntensity', ride, state).workout
    expect(Math.abs(state.intensityBias - 0.99)).toBeLessThan(1e-9)

    const bottom = driver(new TestClock())
    let low = bottom.poll().workout
    for (let step = 0; step < 60 && isControlAvailable('decreaseIntensity', low, false); step += 1) {
      low = applyControl('decreaseIntensity', bottom, low).workout
    }
    expect(Math.abs(low.intensityBias - 0.5)).toBeLessThan(1e-9)
    expect(isControlAvailable('decreaseIntensity', low, false)).toBe(false)
    expect(isControlAvailable('increaseIntensity', low, false)).toBe(true)
  })

  it('pauseOrResumeTogglesAndNothingActsBeforeThePedalStrokeOrAfterTheEnd', () => {
    const clock = new TestClock()
    const ride = driver(clock)
    let state = ride.poll().workout
    state = applyControl('pauseOrResume', ride, state).workout
    expect(state.paused).toBe(true)
    // A paused ride can still be resumed.
    expect(isControlAvailable('pauseOrResume', state, false)).toBe(true)
    state = applyControl('pauseOrResume', ride, state).workout
    expect(state.paused).toBe(false)

    for (const command of rideControlCommands) expect(isControlAvailable(command, state, true), command).toBe(false)
    clock.time = 61
    const finished = ride.poll().workout
    for (const command of rideControlCommands) expect(isControlAvailable(command, finished, false), command).toBe(false)
  })

  it('theShortcutsUseTheirKeysAndEndNeedsCommand', () => {
    expect(shortcutKey('pauseOrResume')).toBe('space')
    // ← lowers and → raises, as on the minus and plus buttons.
    expect(shortcutKey('decreaseIntensity')).toBe('leftArrow')
    expect(shortcutKey('increaseIntensity')).toBe('rightArrow')
    expect(shortcutKey('end')).toBe('period')
    expect(shortcutUsesCommand('end')).toBe(true)
    expect(rideShortcuts.filter(shortcutUsesCommand)).toEqual(['end'])
    expect(new Set(rideShortcuts.map(shortcutKey)).size).toBe(rideShortcuts.length)
  })
})
