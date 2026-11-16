import { describe, expect, it } from 'vitest'
import { TabStacks, depthOf, directionBetween, parentOf, pathOnly, rootOf, swipeGoesBack, tabOf } from './stack'

describe('depthOf', () => {
  it('puts each section’s own screens at the root', () => {
    for (const path of ['/', '/plan', '/plan?day=2026-10-12', '/library', '/library/mine', '/library/collections', '/history', '/profile', '/plan/']) {
      expect(depthOf(path), path).toBe(0)
    }
  })

  it('keeps Profile’s Settings tab on a computer, and its sections, at Profile’s own level', () => {
    for (const path of ['/profile/settings', '/profile/settings/', '/profile/settings/backups']) expect(depthOf(path), path).toBe(0)
    expect(directionBetween('/profile', '/profile/settings')).toBe('none')
    expect(directionBetween('/profile/settings', '/profile/settings/backups')).toBe('none')
    expect(parentOf('/profile/settings/backups')).toBeNull()
    // The screens a phone pushes are still pushed.
    expect(depthOf('/profile/units')).toBe(1)
  })

  it('puts a pushed screen one level up, and a collection’s workout two', () => {
    expect(depthOf('/library/workout/w1')).toBe(1)
    expect(depthOf('/library/collection/c1')).toBe(1)
    expect(depthOf('/library/collection/c1/w1')).toBe(2)
    expect(depthOf('/plan/workout/e1')).toBe(1)
    expect(depthOf('/history/r1')).toBe(1)
  })
})

describe('parentOf', () => {
  it('has no parent at a section’s root', () => {
    expect(parentOf('/library/mine')).toBeNull()
    expect(parentOf('/')).toBeNull()
  })

  it('goes back to the section, or along the collection’s path', () => {
    expect(parentOf('/library/workout/w1')).toBe('/library')
    expect(parentOf('/library/collection/c1')).toBe('/library/collections')
    expect(parentOf('/library/collection/c1/w1')).toBe('/library/collection/c1')
    expect(parentOf('/plan/workout/e1')).toBe('/plan')
    expect(parentOf('/history/r1')).toBe('/history')
  })
})

describe('directionBetween', () => {
  it('pushes deeper and pops shallower in the same section', () => {
    expect(directionBetween('/library', '/library/workout/w1')).toBe('push')
    expect(directionBetween('/library/collection/c1/w1', '/library/collection/c1')).toBe('pop')
    expect(directionBetween('/history/r1', '/history')).toBe('pop')
  })

  it('does neither between sections, along a level, or to the same screen', () => {
    expect(directionBetween('/library/workout/w1', '/plan')).toBe('none')
    expect(directionBetween('/', '/history/r1')).toBe('none')
    expect(directionBetween('/library', '/library/mine')).toBe('none')
    expect(directionBetween('/plan?day=2026-10-12', '/plan')).toBe('none')
  })
})

describe('tabOf, rootOf and pathOnly', () => {
  it('name the section and its root', () => {
    expect(tabOf('/plan?day=2026-10-12')).toBe('plan')
    expect(tabOf('/history/r1')).toBe('history')
    expect(rootOf('library')).toBe('/library')
    expect(rootOf('today')).toBe('/')
    expect(pathOnly('/plan/?day=1#x')).toBe('/plan')
  })
})

describe('TabStacks', () => {
  it('starts each section at its root', () => {
    const stacks = new TabStacks()
    expect(stacks.top('library')).toBe('/library')
    expect(stacks.stack('library')).toEqual(['/library'])
  })

  it('pushes deeper screens and pops back to one already in the stack', () => {
    const stacks = new TabStacks()
    stacks.show('/library/collections')
    stacks.show('/library/collection/c1')
    stacks.show('/library/collection/c1/w1')
    expect(stacks.stack('library')).toEqual(['/library/collections', '/library/collection/c1', '/library/collection/c1/w1'])
    stacks.show('/library/collection/c1')
    expect(stacks.stack('library')).toEqual(['/library/collections', '/library/collection/c1'])
  })

  it('keeps each section’s stack while another is shown, so its tab brings the screen back', () => {
    const stacks = new TabStacks()
    stacks.show('/library/mine')
    stacks.show('/library/workout/w1')
    stacks.show('/plan')
    stacks.show('/plan/workout/e1')
    expect(stacks.top('library')).toBe('/library/workout/w1')
    expect(stacks.top('plan')).toBe('/plan/workout/e1')
    expect(stacks.stack('library')).toEqual(['/library/mine', '/library/workout/w1'])
  })

  it('swaps the root for a screen at the same level', () => {
    const stacks = new TabStacks()
    stacks.show('/library/workout/w1')
    stacks.show('/library/mine')
    expect(stacks.stack('library')).toEqual(['/library/mine'])
    stacks.show('/plan?day=2026-10-12')
    stacks.show('/plan?day=2026-10-19')
    expect(stacks.stack('plan')).toEqual(['/plan?day=2026-10-19'])
  })

  it('fills the levels a link skipped, so back still has somewhere to go', () => {
    const stacks = new TabStacks()
    stacks.show('/library/collection/c1/w1')
    expect(stacks.stack('library')).toEqual(['/library/collections', '/library/collection/c1', '/library/collection/c1/w1'])
    stacks.show('/history/r1')
    expect(stacks.stack('history')).toEqual(['/history', '/history/r1'])
  })

  it('pops to the section’s root', () => {
    const stacks = new TabStacks()
    stacks.show('/library/mine')
    stacks.show('/library/workout/w1')
    expect(stacks.popToRoot('library')).toBe('/library/mine')
    expect(stacks.stack('library')).toEqual(['/library/mine'])
  })
})

describe('About’s Licences on a phone', () => {
  it('is pushed on About, so it slides in, Back pops to About and the stack keeps About under it', () => {
    expect(depthOf('/profile/licences')).toBe(2)
    expect(depthOf('/profile/licences/')).toBe(2)
    expect(parentOf('/profile/licences')).toBe('/profile/about')
    expect(directionBetween('/profile/about', '/profile/licences')).toBe('push')
    expect(directionBetween('/profile/licences', '/profile/about')).toBe('pop')
    const stacks = new TabStacks()
    stacks.show('/profile')
    stacks.show('/profile/about')
    stacks.show('/profile/licences')
    expect(stacks.stack('profile')).toEqual(['/profile', '/profile/about', '/profile/licences'])
    const opened = new TabStacks()
    opened.show('/profile/licences')
    expect(opened.stack('profile')).toEqual(['/profile', '/profile/about', '/profile/licences'])
  })
})

describe('swipeGoesBack', () => {
  const width = 390

  it('goes back past a third of the screen', () => {
    expect(swipeGoesBack(140, 0, width)).toBe(true)
    expect(swipeGoesBack(120, 0, width)).toBe(false)
  })

  it('goes back on a flick, and not when the finger turns back', () => {
    expect(swipeGoesBack(40, 0.8, width)).toBe(true)
    expect(swipeGoesBack(20, 0.8, width)).toBe(false)
    expect(swipeGoesBack(200, -0.5, width)).toBe(false)
  })

  it('never goes back leftwards', () => {
    expect(swipeGoesBack(-50, 1, width)).toBe(false)
  })
})
