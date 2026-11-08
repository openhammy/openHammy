import { describe, expect, it } from 'vitest'
import { steady } from './workout'
import { WorkoutDraft, edit } from './workoutDraft'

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
