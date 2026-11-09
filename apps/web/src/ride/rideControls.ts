// What the ride screen's controls do to the workout, in one place. Ported from the Swift
// RideControlCommand and RideShortcut. The compact and the wide layout both send these same commands,
// so no layout can act differently from another.

import type { ReadOnlyRideDriver, RideSnapshot, RuntimeState } from '@openhammy/ride/runtime'

export type RideControlCommand = 'pauseOrResume' | 'decreaseIntensity' | 'increaseIntensity'

/** Every command, in the order the Swift enum lists them. */
export const rideControlCommands: readonly RideControlCommand[] = ['pauseOrResume', 'decreaseIntensity', 'increaseIntensity']

/** Intensity moves in steps of 1 percent, between 50% and 150%. */
export const intensityStep = 0.01
export const intensityRange = { lower: 0.5, upper: 1.5 } as const

/**
 * Whether the control is enabled: nothing acts before the first pedal stroke or after the workout is
 * over, and intensity stops at the ends of its range.
 */
export function isControlAvailable(command: RideControlCommand, state: RuntimeState, waitingForPedalling: boolean): boolean {
  if (waitingForPedalling || state.completed) return false
  switch (command) {
    case 'pauseOrResume':
      return true
    case 'decreaseIntensity':
      return state.intensityBias > intensityRange.lower
    case 'increaseIntensity':
      return state.intensityBias < intensityRange.upper
  }
}

/** Runs the command on the ride's driver; the caller checks `isControlAvailable` first. */
export function applyControl(command: RideControlCommand, driver: ReadOnlyRideDriver, state: RuntimeState): RideSnapshot {
  switch (command) {
    case 'pauseOrResume':
      return state.paused ? driver.resumeWorkout() : driver.pause()
    case 'decreaseIntensity':
      return driver.setIntensityBias(Math.max(intensityRange.lower, state.intensityBias - intensityStep))
    case 'increaseIntensity':
      return driver.setIntensityBias(Math.min(intensityRange.upper, state.intensityBias + intensityStep))
  }
}

/**
 * The ride's keyboard shortcuts for a hardware keyboard. Each one triggers the on-screen button it is
 * attached to, so it acts exactly as that button does.
 */
export type RideShortcut = RideControlCommand | 'end'

export const rideShortcuts: readonly RideShortcut[] = ['pauseOrResume', 'decreaseIntensity', 'increaseIntensity', 'end']

export type RideShortcutKey = 'space' | 'leftArrow' | 'rightArrow' | 'period'

export function shortcutKey(shortcut: RideShortcut): RideShortcutKey {
  switch (shortcut) {
    case 'pauseOrResume':
      return 'space'
    case 'decreaseIntensity':
      return 'leftArrow'
    case 'increaseIntensity':
      return 'rightArrow'
    case 'end':
      return 'period'
  }
}

/** Ending the ride takes the Command key (Ctrl off a Mac), so a stray tap on the keyboard never ends it. */
export const shortcutUsesCommand = (shortcut: RideShortcut): boolean => shortcut === 'end'
