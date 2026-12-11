// Intent: free ride blocks (OPEN-28 piece 2): a steady step with `"free": true` in schema v1, kept
// through reading, writing, flattening and the editor, shown as "Free ride · aim …", and counted in
// the planned load at its aim.
import { describe, expect, it } from 'vitest'
import { chartSegments, freeEffortSteps, freeRowDetail, freeRowTitle, isFreeEffort, newWorkoutDraft, outlineOf, plannedZoneSeconds, relativeSegments, metricsOf, profileOf } from './libraryWorkout'
import { switchingKind } from './editorValues'
import { addStepForm, formIsFree, formSetFree, formSetRamp } from './stepComposer'
import { type Step, WorkoutError, flatten, freed, isFreeStep, makeWorkout, parseWorkout, ramp, steady, workoutToJSON } from './workout'

const document = (steps: Step[]) => ({ ...newWorkoutDraft('w'), document: makeWorkout(steps) })
const withBlock = document([steady(600, 0.6), steady(600, 0.9, { free: true }), steady(600, 0.6)])

describe('the free flag in the workout document', () => {
  it('is read from and written to schema v1 as "free": true on a steady step', () => {
    const json = { schemaVersion: 1, structure: { targetMode: 'relative', tolerance: 0.05, steps: [{ type: 'steady', seconds: 600, target: 0.9, free: true }] } }
    const workout = parseWorkout(json)
    expect(workout.structure.steps[0]).toStrictEqual({ type: 'steady', seconds: 600, target: 0.9, free: true })
    expect(workoutToJSON(workout)).toStrictEqual(json)
  })

  it('never stores free: false, and leaves an ordinary step without the key', () => {
    const read = parseWorkout({ schemaVersion: 1, structure: { targetMode: 'relative', tolerance: 0.05, steps: [{ type: 'steady', seconds: 60, target: 0.5, free: false }] } })
    expect(read.structure.steps[0]).toStrictEqual({ type: 'steady', seconds: 60, target: 0.5 })
    expect(freed(steady(60, 0.5, { free: true }), false)).toStrictEqual(steady(60, 0.5))
  })

  it('refuses a flag that is not a boolean, and ignores it on a ramp, which cannot be free', () => {
    const text = { schemaVersion: 1, structure: { targetMode: 'relative', tolerance: 0.05, steps: [{ type: 'steady', seconds: 60, target: 0.5, free: 'yes' }] } }
    expect(() => parseWorkout(text)).toThrow(WorkoutError)
    const onRamp = { schemaVersion: 1, structure: { targetMode: 'relative', tolerance: 0.05, steps: [{ type: 'ramp', seconds: 60, from: 0.4, to: 0.6, free: true }] } }
    expect(parseWorkout(onRamp).structure.steps[0]).toStrictEqual(ramp(60, 0.4, 0.6))
    expect(isFreeStep(ramp(60, 0.4, 0.6))).toBe(false)
  })

  it('marks the flat step of the block, including each pass of a repeat', () => {
    const flat = flatten(makeWorkout([steady(60, 0.5), { type: 'repeat', times: 2, steps: [steady(120, 0.9, { free: true }), steady(60, 0.4)] }]))
    expect(flat.steps.map((step) => step.free === true)).toStrictEqual([false, true, false, true, false])
    expect(freeEffortSteps({ ...withBlock, document: makeWorkout([steady(60, 0.5), { type: 'repeat', times: 2, steps: [steady(120, 0.9, { free: true }), steady(60, 0.4)] }]) })).toStrictEqual(new Set([1, 3]))
  })
})

describe('free ride blocks in the library', () => {
  it('counts the aim in the planned TSS and IF as it counts any target', () => {
    const ordinary = document([steady(600, 0.6), steady(600, 0.9), steady(600, 0.6)])
    expect(metricsOf(withBlock, 250)).toStrictEqual(metricsOf(ordinary, 250))
    // ((0.6^4 + 0.9^4 + 0.6^4) / 3)^0.25 = 0.7424; one half hour at that: 0.5 h × 0.7424² × 100 = 27.6.
    expect(metricsOf(withBlock, 250)?.displayed).toMatchObject({ intensityFactor: 0.74, trainingStressScore: 28 })
  })

  it('draws the block hatched and leaves it out of the planned zone time', () => {
    expect(chartSegments(withBlock, 250).map((segment) => segment.free === true)).toStrictEqual([false, true, false])
    expect(relativeSegments(profileOf(withBlock)).map((segment) => segment.free === true)).toStrictEqual([false, true, false])
    const seconds = plannedZoneSeconds(withBlock, 250)
    expect(seconds?.reduce((sum, value) => sum + value, 0)).toBe(1200)
  })

  it('words the row "Free ride" with its aim, and a test effort as before', () => {
    const rows = outlineOf(withBlock, 250)!
    expect(rows.map((row) => isFreeEffort(withBlock, row))).toStrictEqual([false, true, false])
    expect([freeRowTitle(rows[1]!), freeRowDetail(rows[1]!)]).toStrictEqual(['Free ride', 'aim 225 W'])
    expect(freeRowDetail(outlineOf(withBlock, null)![1]!)).toBe('aim 90%')
  })
})

describe('free ride blocks in the editor', () => {
  it('turning a step into a ramp drops the flag, and Free ride on a ramp makes a steady step first', () => {
    expect(switchingKind(steady(60, 1, { free: true }), true)).toStrictEqual(ramp(60, 0.8, 1))
    const form = formSetFree(formSetRamp(addStepForm(), true), true)
    expect(form.step).toStrictEqual({ type: 'steady', seconds: 300, target: 0.65, free: true })
    expect(formIsFree(form)).toBe(true)
    expect(formIsFree(formSetFree(form, false))).toBe(false)
  })
})
