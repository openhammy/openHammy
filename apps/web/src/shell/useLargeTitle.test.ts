import { describe, expect, it } from 'vitest'
import { titleCollapsed } from './useLargeTitle'

describe('titleCollapsed', () => {
  it('keeps the large title while any of it is below the top bar', () => {
    expect(titleCollapsed(140, 44, 0)).toBe(false)
    expect(titleCollapsed(45, 44, 95)).toBe(false)
  })

  it('collapses into the bar once the large title has gone under it', () => {
    expect(titleCollapsed(44, 44, 96)).toBe(true)
    expect(titleCollapsed(-200, 91, 400)).toBe(true)
  })

  it('on a page without a large title, collapses as soon as the page scrolls', () => {
    expect(titleCollapsed(null, 44, 0)).toBe(false)
    expect(titleCollapsed(null, 44, 1)).toBe(true)
  })
})
