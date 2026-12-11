// UI authoring limits and the editor's number handling: a port of `WorkoutEditorValues.swift` and
// `StepEditing.swift`. These are limits of the editor, not restrictions on the portable workout format.

import { roundHalfAway } from './format'
import type { Step } from './workout'

/** One-second sprints through a full-day block, shared by exact input, nudges and chart drags. */
export const durationRange = { min: 1, max: 86_400 } as const

/** Targets the editor accepts, as a share of FTP: 20% to 300%. */
export const targetRange = { min: 0.2, max: 3 } as const

/** The duration −/+ buttons move in 15 s steps. */
export const durationStep = 15

/** "12:30": minutes (unbounded) and two-digit seconds. "—" for a value that can't be shown. */
export function durationText(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds >= 4.5e18) return '—'
  const value = roundHalfAway(seconds)
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`
}

/** Reads "mm:ss" (digits only, seconds under 60); null outside 0:01 to 1440:00 or when it isn't that shape. */
export function parseDuration(text: string): number | null {
  const pieces = text.trim().split(':')
  if (pieces.length !== 2) return null
  if (!pieces.every((piece) => /^[0-9]+$/u.test(piece))) return null
  const minutes = Number(pieces[0])
  const seconds = Number(pieces[1])
  if (!Number.isFinite(minutes) || !Number.isFinite(seconds) || seconds < 0 || seconds >= 60) return null
  const total = minutes * 60 + seconds
  return total >= durationRange.min && total <= durationRange.max ? total : null
}

export function clampedDuration(seconds: number): number | null {
  if (!Number.isFinite(seconds)) return null
  return Math.min(durationRange.max, Math.max(durationRange.min, seconds))
}

/**
 * `seconds` moved by `steps` 15 s steps. Going down stops at 15 s, or where a shorter step already
 * is; going up stops at the longest duration.
 */
export function nudgedDuration(seconds: number, steps: number): number {
  if (!Number.isFinite(seconds) || steps === 0) return seconds
  const moved = seconds + steps * durationStep
  if (steps < 0) return Math.max(Math.min(seconds, durationStep), moved)
  return Math.min(durationRange.max, moved)
}

/** `target` moved by `steps` whole percents of FTP, from its own whole percent, within `targetRange`. */
export function nudgedTarget(target: number, steps: number): number {
  if (!Number.isFinite(target) || steps === 0) return target
  const percent = roundHalfAway(target * 100) + steps
  return Math.min(targetRange.max, Math.max(targetRange.min, percent / 100))
}

export const targetWatts = (relative: number, ftpWatts: number): number => relative * ftpWatts

export function relativeTarget(watts: number, ftpWatts: number): number | null {
  if (!(ftpWatts > 0) || !Number.isFinite(watts)) return null
  const relative = watts / ftpWatts
  return relative >= targetRange.min && relative <= targetRange.max ? relative : null
}

export type TargetUnit = 'percent' | 'watts'

/**
 * The target typed in a field, as a share of FTP: "92" or "92%" in percent, "240 W" in watts at
 * `ftpWatts`. A bare number is read in `unit`. Null when it isn't a number, needs an FTP that isn't
 * there, or falls outside `targetRange`.
 */
export function parseTarget(text: string, unit: TargetUnit, ftpWatts: number | null): number | null {
  let raw = text.trim().toLowerCase()
  let readAs = unit
  if (raw.endsWith('%')) {
    raw = raw.slice(0, -1)
    readAs = 'percent'
  } else if (raw.endsWith('w')) {
    raw = raw.slice(0, -1)
    readAs = 'watts'
  }
  raw = raw.trim()
  if (raw === '' || !/^[0-9.]+$/u.test(raw)) return null
  const number = Number(raw)
  if (!Number.isFinite(number)) return null
  if (readAs === 'percent') {
    const relative = number / 100
    return relative >= targetRange.min && relative <= targetRange.max ? relative : null
  }
  return ftpWatts === null ? null : relativeTarget(number, ftpWatts)
}

// MARK: Editing one step

/** Which target of a step the editor sets: a steady step's target, or a ramp's start or end. */
export type TargetField = 'target' | 'start' | 'end'

/** The step's seconds, or null for a repeat. */
export const stepSeconds = (step: Step): number | null => (step.type === 'repeat' ? null : step.seconds)

/** The step with its duration set to `seconds`; a repeat is unchanged. */
export function settingSeconds(step: Step, seconds: number): Step {
  return step.type === 'repeat' ? step : { ...step, seconds }
}

/** The step with the target `field` set to `target`: a steady step's target, or a ramp's start or end; a repeat is unchanged. */
export function settingTarget(step: Step, target: number, field: TargetField): Step {
  switch (step.type) {
    case 'steady':
      return { ...step, target }
    case 'ramp':
      return field === 'end' ? { ...step, to: target } : { ...step, from: target }
    case 'repeat':
      return step
  }
}

/** The step as the other kind: a steady step becomes a ramp up to its target from 20% below (never under the lowest target), a ramp a steady step at its end target. Null when it already is that kind, or is a repeat. */
export function switchingKind(step: Step, toRamp: boolean): Step | null {
  if (step.type === 'steady' && toRamp) {
    const { target, type: _type, free: _free, ...rest } = step
    return { ...rest, type: 'ramp', from: Math.max(targetRange.min, target - 0.2), to: target }
  }
  if (step.type === 'ramp' && !toRamp) {
    const { from: _from, to, type: _type, ...rest } = step
    return { ...rest, type: 'steady', target: to }
  }
  return null
}
