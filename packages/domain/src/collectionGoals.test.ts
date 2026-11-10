// The web Library's own words for a rider's goals: which collections it marks Suggested, and the line
// that names the goals over them. No Swift counterpart.

import { describe, expect, it } from 'vitest'
import { goalsLine, suitsGoals } from './collectionPlanning'

describe('collections for the rider’s goals', () => {
  it('a collection suits the rider when it is built for one of their goals', () => {
    expect(suitsGoals({ goals: ['raise_ftp', 'get_faster'] }, ['climb_better', 'get_faster'])).toBe(true)
    expect(suitsGoals({ goals: ['raise_ftp'] }, new Set(['raise_ftp']))).toBe(true)
    expect(suitsGoals({ goals: ['race'] }, ['raise_ftp'])).toBe(false)
  })

  it('no goals, or a collection with none, suits nothing', () => {
    expect(suitsGoals({ goals: ['raise_ftp'] }, [])).toBe(false)
    expect(suitsGoals({ goals: [] }, ['raise_ftp'])).toBe(false)
  })

  it('names the goals in onboarding order, whatever order they were chosen in', () => {
    expect(goalsLine(['climb_better', 'raise_ftp'])).toBe('Raise my FTP, Climb better')
    expect(goalsLine(new Set(['race']))).toBe('Race')
    expect(goalsLine([])).toBe('')
  })

  it('leaves out a goal this version does not know', () => {
    expect(goalsLine(['raise_ftp', 'a_later_goal'])).toBe('Raise my FTP')
  })
})
