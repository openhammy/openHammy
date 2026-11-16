import { describe, expect, it } from 'vitest'
import { type Step, steady } from './workout'
import { WorkoutDraft, edit, newStep } from './workoutDraft'

describe('typing into a step (the web\'s undo grouping)', () => {
  const start = new WorkoutDraft([steady(300, 0.5), steady(300, 0.6)])

  it('makes one undo step of the changes in one session', () => {
    let draft = edit(start, (copy) => copy.select([0]))
    draft = edit(draft, (copy) => copy.replaceSelected(steady(300, 0.7), 'a'))
    draft = edit(draft, (copy) => copy.replaceSelected(steady(300, 0.75), 'a'))
    draft = edit(draft, (copy) => copy.replaceSelected(steady(300, 0.8), 'a'))
    expect(draft.steps[0]).toMatchObject({ target: 0.8 })
    draft = edit(draft, (copy) => copy.undo())
    expect(draft.steps[0]).toMatchObject({ target: 0.5 })
    expect(draft.canUndo).toBe(false)
    draft = edit(draft, (copy) => copy.redo())
    expect(draft.steps[0]).toMatchObject({ target: 0.8 })
  })

  it('starts a new undo step for a new session, another step or another kind of change', () => {
    let draft = edit(start, (copy) => copy.select([0]))
    draft = edit(draft, (copy) => copy.replaceSelected(steady(300, 0.7), 'a'))
    draft = edit(draft, (copy) => copy.replaceSelected(steady(300, 0.8), 'b'))
    draft = edit(draft, (copy) => copy.select([1]))
    draft = edit(draft, (copy) => copy.replaceSelected(steady(300, 0.9), 'b'))
    draft = edit(draft, (copy) => copy.duplicate())
    draft = edit(draft, (copy) => copy.undo())
    expect(draft.steps).toHaveLength(2)
    draft = edit(draft, (copy) => copy.undo())
    expect(draft.steps[1]).toMatchObject({ target: 0.6 })
    draft = edit(draft, (copy) => copy.undo())
    expect(draft.steps[0]).toMatchObject({ target: 0.7 })
    draft = edit(draft, (copy) => copy.undo())
    expect(draft.steps[0]).toMatchObject({ target: 0.5 })
  })

  it('does not start a session on a change that is refused', () => {
    let draft = edit(start, (copy) => copy.select([0]))
    draft = edit(draft, (copy) => copy.replaceSelected(steady(0, 0.7), 'a'))
    expect(draft.canUndo).toBe(false)
  })
})

describe('adding steps without selecting them (Add step and Add repeat)', () => {
  const warm = steady(300, 0.5)
  const work: Step = { type: 'repeat', times: 3, steps: [steady(180, 1), steady(60, 0.5)] }
  const cool = steady(300, 0.4)
  const sample: Step[] = [warm, work, cool]

  it('addRepeatWrapsTheSelectedStepWithTheGivenCount', () => {
    const counted = new WorkoutDraft(sample)
    counted.select([2])
    counted.addRepeat(4)
    expect(counted.steps.at(-1)).toEqual({ type: 'repeat', times: 4, steps: [cool] })
    counted.undo()
    expect(counted.steps).toEqual(sample) // the count comes with the repeat, in one undo
    counted.deselect()
    counted.addRepeat(99)
    expect(counted.steps.at(-1)).toEqual({ type: 'repeat', times: 20, steps: [newStep] })
  })

  it('insertingWithoutSelectingChainsAfterTheLastAndLeavesNothingSelected', () => {
    const draft = new WorkoutDraft(sample)
    draft.select([0])
    const first = draft.insert(cool, { after: draft.selection, selecting: false })
    expect(first).toEqual([1])
    expect(draft.selection).toBeNull() // no step is selected, so no panel opens
    const second = draft.insert({ type: 'repeat', times: 3, steps: [cool] }, { after: first, selecting: false })
    expect(second).toEqual([2]) // Add Another follows the one just added
    expect(draft.steps[1]).toEqual(cool)
    expect(draft.steps[2]).toEqual({ type: 'repeat', times: 3, steps: [cool] })
    expect(draft.insert(cool, { after: null, selecting: false })).toEqual([draft.steps.length - 1])
    expect(draft.insert(cool, { after: [99], selecting: false })).toEqual([draft.steps.length - 1])
    for (let undone = 0; undone < 4; undone += 1) draft.undo()
    expect(draft.steps).toEqual(sample)
    expect(draft.selection).toEqual([0]) // undo brings back the selection from before
  })

  it('insertingAfterAStepInARepeatStaysInThatRepeat', () => {
    const draft = new WorkoutDraft(sample)
    expect(draft.insert(cool, { after: [1, 0], selecting: false })).toEqual([1, 1])
    expect(draft.steps[1]).toEqual({ type: 'repeat', times: 3, steps: [steady(180, 1), cool, steady(60, 0.5)] })
  })

  it('insertingWithoutOptionsStillSelectsTheNewStep', () => {
    const draft = new WorkoutDraft(sample)
    draft.select([0])
    draft.insert(cool)
    expect(draft.selection).toEqual([1])
  })
})
