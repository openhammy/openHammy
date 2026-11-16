import { describe, expect, it } from 'vitest'
import { parseTarget, settingSeconds } from './editorValues'
import { zoneForRatio } from './powerZones'
import {
  addStepForm,
  aiming,
  formApply,
  formNudgeTarget,
  formSetRamp,
  formSetSeconds,
  formSetZone,
  formTargetField,
  formTargetText,
  formWattsText,
  formZone,
  keying,
  zoneKeyTarget,
  zoneKeys,
} from './stepComposer'
import { type Step, ramp, steady } from './workout'
import { WorkoutDraft } from './workoutDraft'

// Ported one to one from the Swift suite StepComposerTests.

describe('StepComposerTests', () => {
  it('eachZoneKeyLandsInsideItsOwnZone', () => {
    const percents = [1, 2, 3, 4, 5, 6, 7].map((zone) => Math.round(zoneKeyTarget(zone) * 100))
    expect(percents).toEqual([50, 65, 85, 100, 115, 135, 160])
    for (const zone of [1, 2, 3, 4, 5, 6, 7]) {
      expect(zoneForRatio(zoneKeyTarget(zone))).toBe(zone)
      expect(zoneKeyTarget(zone)).toBeGreaterThanOrEqual(0.2)
      expect(zoneKeyTarget(zone)).toBeLessThanOrEqual(3)
    }
    expect(zoneKeys().map((key) => key.title)).toEqual(['Z1', 'Z2', 'Z3', 'Z4', 'Z5', 'Z6', 'Z7'])
    expect(zoneKeys()[3]).toMatchObject({ percentText: '100%', spokenName: 'Zone 4, Threshold, 100%' })
  })

  it('wattsTypedForANewStepAreStoredAsAShareOfFTP', () => {
    let form = addStepForm()
    const typed = parseTarget('240', 'watts', 300)
    expect(typed).not.toBeNull()
    form = formApply(form, { kind: 'target', target: typed as number })
    expect(form.step).toEqual(steady(300, 0.8))
    expect(formWattsText(form, 300)).toBe('240 W')
    // The same share follows a new FTP, as every relative target does.
    expect(formWattsText(form, 250)).toBe('200 W')
    expect(formWattsText(form, null)).toBeNull()
    expect(parseTarget('40', 'watts', 300)).toBeNull()
  })

  it('aKeyedEndSetsOnlyTheRampsEnd', () => {
    let form = addStepForm(ramp(300, 0.45, 0.65))
    expect(formTargetField(form)).toBe('end')
    form = formApply(form, { kind: 'target', target: 1 })
    expect(form.step).toEqual(ramp(300, 0.45, 1))
    form = formSetZone(form, 5)
    expect(form.step).toEqual(ramp(300, 0.6, 1.15))
    const draft = new WorkoutDraft([ramp(300, 0.45, 0.65), steady(180, 0.5)])
    expect(draft.editSteps([[0], [1]], (step) => keying(step, { kind: 'target', target: 1 }))).toBe(true)
    expect(draft.steps).toEqual([ramp(300, 0.45, 1), steady(180, 1)])
  })

  it('formKeepsDurationAndRampAcrossZoneChoices', () => {
    let form = addStepForm()
    form = formSetSeconds(form, 480)
    form = formSetZone(form, 4)
    expect(form.step).toEqual(steady(480, 1))
    form = formSetRamp(form, true)
    form = formSetZone(form, 5)
    expect(form.step).toEqual(ramp(480, 0.95, 1.15))
    expect(formZone(form)).toBe(5)
    form = formNudgeTarget(form, 2)
    expect(formTargetText(form)).toBe('97 → 117%')
  })

  it('settingSelectedStepsTogetherIsOneUndo', () => {
    const work: Step = { ...steady(480, 1), name: 'Work' }
    const easy = steady(180, 0.5)
    const rampStep = ramp(600, 0.5, 0.75)
    const original: Step[] = [rampStep, { type: 'repeat', times: 4, steps: [work, easy] }, easy]
    const draft = new WorkoutDraft(original)
    draft.select([2])
    const target = zoneKeyTarget(2)
    const changed = draft.editSteps([[0], [1], [1, 1], [2]], (step) => settingSeconds(aiming(step, target), 300))
    expect(changed).toBe(true)
    expect(draft.steps).toEqual([ramp(300, 0.4, 0.65), { type: 'repeat', times: 4, steps: [work, steady(300, 0.65)] }, steady(300, 0.65)])
    expect(draft.selection).toEqual([2])
    draft.undo()
    expect(draft.steps).toEqual(original)
    expect(draft.canUndo).toBe(false)
    expect(draft.editSteps([[1]], (step) => aiming(step, 2))).toBe(false)
  })
})
