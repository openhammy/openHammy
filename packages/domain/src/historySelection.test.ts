// History's wide pane: the Swift HistorySelectionTests, one to one.

import { describe, expect, it } from 'vitest'
import { settledRide, shownRide } from './historySelection'

const rides = ['a', 'b', 'c', 'd']

describe('HistorySelection', () => {
  it('shows the most recent ride until one is chosen', () => {
    expect(shownRide(null, rides)).toBe('a')
    expect(shownRide('c', rides)).toBe('c')
  })

  it('falls back to the most recent ride when a selection is no longer saved', () => {
    expect(shownRide('x', rides)).toBe('a')
    expect(shownRide('a', [])).toBeNull()
  })

  it('selects the next older ride when the selected one is deleted', () => {
    expect(settledRide('b', rides, ['a', 'c', 'd'])).toBe('c')
  })

  it('selects the last ride when the oldest selected one is deleted', () => {
    expect(settledRide('d', rides, ['a', 'b', 'c'])).toBe('c')
  })

  it('leaves nothing selected when the last ride is deleted', () => {
    expect(settledRide('a', ['a'], [])).toBeNull()
  })

  it('keeps a selection that survives', () => {
    expect(settledRide('c', rides, ['a', 'c'])).toBe('c')
    expect(settledRide(null, rides, ['b'])).toBeNull()
  })

  it('clears a selection that was never in the list', () => {
    expect(settledRide('x', rides, ['a'])).toBeNull()
  })
})
