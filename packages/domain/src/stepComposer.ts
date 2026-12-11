// Zone keys, the Add step sheet's choices and the targets a set of selected steps is given together:
// a port of `StepComposer.swift`. Targets stay shares of FTP: a value typed in watts is converted at
// the rider's FTP (`relativeTarget`), as the editor's fields always have, because a saved workout's
// targets are relative and follow the FTP when it changes.

import { clampedDuration, nudgedTarget, settingSeconds, settingTarget, switchingKind, targetRange, targetWatts } from './editorValues'
import { roundHalfAway } from './format'
import { cogganUpperPercents, zoneCount, zoneForRatio, zoneName, zonePercentRange } from './powerZones'
import { type Step, freed, isFreeStep } from './workout'

/**
 * The target a zone key sets, as a share of FTP: the middle of the zone, rounded to the nearest 5%.
 * Zone 1 has no useful middle (it starts at nothing) and zone 7 no top, so they take 5% under the
 * first boundary and 10% over the last: Z1 50%, Z2 65%, Z3 85%, Z4 100%, Z5 115%, Z6 135%, Z7 160%.
 * Every key's target falls in its own zone.
 */
export function zoneKeyTarget(zone: number): number {
  if (!Number.isInteger(zone) || zone < 1 || zone > zoneCount) throw new RangeError('zone out of range')
  let percent: number
  if (zone === 1) percent = cogganUpperPercents[0]! - 5
  else if (zone === zoneCount) percent = cogganUpperPercents[cogganUpperPercents.length - 1]! + 10
  else {
    const range = zonePercentRange(zone)
    const middle = (range.first + (range.last ?? range.first)) / 2
    percent = roundHalfAway(middle / 5) * 5
  }
  return percent / 100
}

/** What a zone key aims and a typed target sets: a steady step's target, a ramp's end. Null for a repeat. */
export function aimTarget(step: Step): number | null {
  switch (step.type) {
    case 'steady':
      return step.target
    case 'ramp':
      return step.to
    case 'repeat':
      return null
  }
}

/**
 * The step aimed at `target`: a steady step takes it; a ramp ends on it and keeps its rise, its start
 * held within the editor's targets. A repeat is unchanged.
 */
export function aiming(step: Step, target: number): Step {
  const aimed = Math.min(targetRange.max, Math.max(targetRange.min, target))
  switch (step.type) {
    case 'steady':
      return { ...step, target: aimed }
    case 'ramp': {
      // The start moves by the same amount, in whole percents as every nudge is.
      const start = Math.min(targetRange.max, Math.max(targetRange.min, roundHalfAway((step.from + aimed - step.to) * 100) / 100))
      return { ...step, from: start, to: aimed }
    }
    case 'repeat':
      return step
  }
}

/** A value typed in a field: a duration, or the target, which sets a steady step's target or a ramp's end and leaves its start as it is. */
export type EditorValue = { readonly kind: 'seconds'; readonly seconds: number } | { readonly kind: 'target'; readonly target: number }

/** The step with `value` applied. A repeat is unchanged. */
export function keying(step: Step, value: EditorValue): Step {
  return value.kind === 'seconds' ? settingSeconds(step, value.seconds) : settingTarget(step, value.target, 'end')
}

/** A step's targets moved by `steps` whole percents (a ramp moves both ends). */
export function nudgingTarget(step: Step, steps: number): Step {
  switch (step.type) {
    case 'steady':
      return { ...step, target: nudgedTarget(step.target, steps) }
    case 'ramp':
      return { ...step, from: nudgedTarget(step.from, steps), to: nudgedTarget(step.to, steps) }
    case 'repeat':
      return step
  }
}

/** The step Add step starts from: Steady, Z2, 65% of FTP, 5:00. */
const defaultStep: Step = { type: 'steady', seconds: 300, target: 0.65 }

/** The duration chips: 1, 3, 5, 8, 10 and 20 minutes. */
export const durationChoices: readonly number[] = [60, 180, 300, 480, 600, 1200]

/** A duration chip's words: "1′", "20′". */
export const chipText = (seconds: number): string => `${Math.trunc(seconds / 60)}′`

/**
 * The Add step sheet: Steady or Ramp, a duration, a zone and a fine-tuned target, kept between adds so a
 * run of steps is quick to build. A form is a value: each change returns the next form.
 */
export interface AddStepForm {
  /** The step Add inserts. */
  readonly step: Step
}

/** A form for `step`, Add step's default (Steady, 5:00, 65%) unless given; a repeat starts from the default. */
export function addStepForm(step: Step = defaultStep): AddStepForm {
  return { step: step.type === 'repeat' ? defaultStep : step }
}

export const formIsRamp = (form: AddStepForm): boolean => form.step.type === 'ramp'

export const formIsFree = (form: AddStepForm): boolean => isFreeStep(form.step)

/** A free ride block (a steady step whose resistance is the rider's, the target its aim), or an ordinary step again. A ramp becomes steady first. */
export function formSetFree(form: AddStepForm, free: boolean): AddStepForm {
  if (!free) return { step: freed(form.step, false) }
  const steady = form.step.type === 'ramp' ? (switchingKind(form.step, false) ?? form.step) : form.step
  return { step: freed(steady, true) }
}

export const formSeconds = (form: AddStepForm): number => (form.step.type === 'repeat' ? 0 : form.step.seconds)

/** The zone the step aims at, which the zone keys show as chosen. */
export const formZone = (form: AddStepForm): number => zoneForRatio(aimTarget(form.step) ?? 0)

/** Steady, or a ramp up to the same target. */
export function formSetRamp(form: AddStepForm, ramp: boolean): AddStepForm {
  const switched = switchingKind(form.step, ramp)
  return switched === null ? form : { step: switched }
}

export function formSetSeconds(form: AddStepForm, seconds: number): AddStepForm {
  const clamped = clampedDuration(seconds)
  return clamped === null ? form : { step: settingSeconds(form.step, clamped) }
}

/** A zone key: the step aims at the zone's key target. */
export const formSetZone = (form: AddStepForm, zone: number): AddStepForm => ({ step: aiming(form.step, zoneKeyTarget(zone)) })

/** The fine-tune − and +: 1% of FTP each, a ramp moving as a whole. */
export const formNudgeTarget = (form: AddStepForm, steps: number): AddStepForm => ({ step: nudgingTarget(form.step, steps) })

/** A value typed in a field: a duration, or the target in % or watts (converted at the rider's FTP before it gets here), which sets a ramp's end and leaves its start as it is. */
export function formApply(form: AddStepForm, value: EditorValue): AddStepForm {
  return value.kind === 'seconds' ? formSetSeconds(form, value.seconds) : { step: keying(form.step, value) }
}

/** The field the fine-tune value opens: the target, or a ramp's end. */
export const formTargetField = (form: AddStepForm): 'target' | 'end' => (formIsRamp(form) ? 'end' : 'target')

const percentText = (target: number): number => roundHalfAway(target * 100)

/** "100%", or "80 → 100%" on a ramp. */
export function formTargetText(form: AddStepForm): string {
  const { step } = form
  return step.type === 'ramp' ? `${percentText(step.from)} → ${percentText(step.to)}%` : `${percentText(aimTarget(step) ?? 0)}%`
}

/** "262 W", or "210 → 262 W" on a ramp; null without an FTP. */
export function formWattsText(form: AddStepForm, ftpWatts: number | null): string | null {
  if (ftpWatts === null) return null
  const watts = (target: number): number => roundHalfAway(targetWatts(target, ftpWatts))
  const { step } = form
  return step.type === 'ramp' ? `${watts(step.from)} → ${watts(step.to)} W` : `${watts(aimTarget(step) ?? 0)} W`
}

/** A zone key's words: "Z4", "100%" and, with an FTP, "262 W". */
export interface ZoneKey {
  readonly zone: number
  readonly target: number
  readonly title: string
  readonly percentText: string
  /** What a screen reader says: "Zone 4, Threshold, 100%". */
  readonly spokenName: string
}

export function zoneKeys(): ZoneKey[] {
  return Array.from({ length: zoneCount }, (_, index) => {
    const zone = index + 1
    const target = zoneKeyTarget(zone)
    return { zone, target, title: `Z${zone}`, percentText: `${percentText(target)}%`, spokenName: `Zone ${zone}, ${zoneName(zone)}, ${percentText(target)}%` }
  })
}

export const zoneKeyWattsText = (key: ZoneKey, ftpWatts: number | null): string | null => (ftpWatts === null ? null : `${roundHalfAway(targetWatts(key.target, ftpWatts))} W`)
