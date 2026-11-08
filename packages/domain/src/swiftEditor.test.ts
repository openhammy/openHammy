import { describe, expect, it } from 'vitest'
import {
  clampedDuration,
  durationText,
  nudgedDuration,
  nudgedTarget,
  parseDuration,
  parseTarget,
  switchingKind,
} from './editorValues'
import { type Cadence, type Step, parseWorkout, workoutToJSON } from './workout'
import { WorkoutDraft, edit, newStep } from './workoutDraft'
import { type ExpectedScenario, expected } from './swiftFixtures'

// The editor's number handling and every editing outcome are compared with what Swift's
// `WorkoutDraft` and `WorkoutEditorValues` did for the same inputs.

const stepsOf = (raw: unknown[]): Step[] => [...parseWorkout({ schemaVersion: 1, structure: { targetMode: 'relative', tolerance: 0.05, steps: raw } }).structure.steps]
const stepOf = (raw: unknown): Step => stepsOf([raw])[0]!

const number = (value: number): string => String(value)
const cadenceText = (cadence: Cadence | undefined): string => {
  if (cadence === undefined) return ''
  if (typeof cadence === 'number') return `~${number(cadence)}`
  return `~${number(cadence.min)}..${number(cadence.max)}`
}

/** The steps as one compact line, the same text the Swift export writes. */
function signature(steps: readonly Step[]): string {
  return steps
    .map((step) => {
      switch (step.type) {
        case 'steady':
          return `s${number(step.seconds)}@${number(step.target)}${cadenceText(step.cadence)}${step.name === undefined ? '' : `"${step.name}"`}`
        case 'ramp':
          return `r${number(step.seconds)}@${number(step.from)}-${number(step.to)}${cadenceText(step.cadence)}${step.name === undefined ? '' : `"${step.name}"`}`
        case 'repeat':
          return `x${step.times}[${signature(step.steps)}]`
      }
    })
    .join(',')
}

function run(scenario: ExpectedScenario): void {
  let draft = new WorkoutDraft(stepsOf(scenario.steps))
  scenario.ops.forEach((op, index) => {
    let applied: boolean | undefined
    draft = edit(draft, (copy) => {
      switch (op.op) {
        case 'select':
          copy.select(op.path ?? [])
          break
        case 'deselect':
          copy.deselect()
          break
        case 'insert':
          copy.insert(op.step === undefined ? newStep : stepOf(op.step))
          break
        case 'duplicate':
          copy.duplicate()
          break
        case 'duplicateAt':
          copy.duplicateAt(op.path ?? [])
          break
        case 'delete':
          copy.delete()
          break
        case 'deleteAt':
          copy.deleteAt(op.path ?? [])
          break
        case 'addRepeat':
          copy.addRepeat()
          break
        case 'setRepeatTimes':
          applied = copy.setRepeatTimes(op.path ?? [], op.times ?? 1)
          break
        case 'ungroup':
          copy.ungroup(op.path ?? [])
          break
        case 'moveToGap':
          applied = copy.moveToGap(op.source ?? [], op.gap ?? 0)
          break
        case 'moveOntoRepeat':
          applied = copy.moveOntoRepeat(op.source ?? [], op.target ?? [])
          break
        case 'moveRow':
          applied = copy.moveRow(op.path ?? [], op.offset ?? 0)
          break
        case 'replaceSelected':
          applied = copy.replaceSelected(op.step === undefined ? newStep : stepOf(op.step))
          break
        case 'renameSelected':
          applied = copy.renameSelected(op.name)
          break
        case 'undo':
          copy.undo()
          break
        case 'redo':
          copy.redo()
          break
        default:
          throw new Error(`unknown op ${op.op}`)
      }
    })
    const want = scenario.results[index]!
    const where = `${scenario.name}, after step ${index + 1} (${op.op})`
    expect(signature(draft.steps), where).toBe(want.steps)
    expect(draft.selection ?? undefined, where).toEqual(want.selection)
    expect(applied, where).toBe(want.applied)
    expect(draft.canUndo, where).toBe(want.canUndo)
    expect(draft.canRedo, where).toBe(want.canRedo)
    expect(draft.canSave, where).toBe(want.canSave)
    expect(
      draft.identifiedRows.map(({ id, row }) => `${row.kind} ${row.path.join('.')} ${id}`),
      where,
    ).toEqual(want.rows)
  })
}

describe('the workout draft', () => {
  it(`does what Swift's WorkoutDraft does in all ${expected.scenarios.length} scripted edits`, () => {
    for (const scenario of expected.scenarios) run(scenario)
  })

  it('never changes the draft it was given', () => {
    const before = new WorkoutDraft(stepsOf([{ type: 'steady', seconds: 300, target: 0.5 }]))
    const after = edit(before, (copy) => copy.insert(newStep))
    expect(before.steps).toHaveLength(1)
    expect(before.canUndo).toBe(false)
    expect(after.steps).toHaveLength(2)
    expect(after.canUndo).toBe(true)
  })
})

describe('typed durations and targets', () => {
  it.each(expected.editorValues.durationSeconds)('reads "$input" as $seconds seconds', ({ input, seconds }) => {
    expect(parseDuration(input) ?? undefined).toBe(seconds)
  })
  it.each(expected.editorValues.durationText)('writes $seconds s as $text', ({ seconds, text }) => {
    expect(durationText(seconds)).toBe(text)
  })
  it.each(expected.editorValues.target)('reads "$input" ($unit, FTP $ftpWatts) as $target', ({ input, unit, ftpWatts, target }) => {
    const parsed = parseTarget(input, unit, ftpWatts ?? null)
    if (target === undefined) expect(parsed).toBeNull()
    else expect(parsed).toBeCloseTo(target, 12)
  })
  it.each(expected.editorValues.nudgeDuration)('moves $seconds s by $steps steps to $result', ({ seconds, steps, result }) => {
    expect(nudgedDuration(seconds, steps)).toBe(result)
  })
  it.each(expected.editorValues.nudgeTarget)('moves target $target by $steps steps to $result', ({ target, steps, result }) => {
    expect(nudgedTarget(target, steps)).toBeCloseTo(result, 12)
  })
  it.each(expected.editorValues.switchKind)('switches a step to a ramp: $toRamp', ({ step, toRamp, result }) => {
    const switched = switchingKind(stepOf(step), toRamp)
    if (result === undefined) expect(switched).toBeNull()
    else expect(workoutToJSON({ schemaVersion: 1, structure: { targetMode: 'relative', tolerance: 0.05, steps: [switched!] } })).toEqual(
      workoutToJSON({ schemaVersion: 1, structure: { targetMode: 'relative', tolerance: 0.05, steps: [stepOf(result)] } }),
    )
  })
  it('keeps a duration within the editor range', () => {
    expect(clampedDuration(0)).toBe(1)
    expect(clampedDuration(100_000)).toBe(86_400)
    expect(clampedDuration(Number.NaN)).toBeNull()
  })
})
