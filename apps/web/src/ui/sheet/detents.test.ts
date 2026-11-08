import { describe, expect, it } from 'vitest'
import { dragOffset, dragOutcome } from './detents'

describe('dragOutcome', () => {
  const both = ['medium', 'large'] as const
  const large = ['large'] as const

  it('stays put after a short, slow drag', () => {
    expect(dragOutcome(40, 0.1, 700, 'large', both)).toBe('large')
    expect(dragOutcome(-30, -0.1, 700, 'medium', both)).toBe('medium')
  })

  it('steps down one detent, and closes from the lowest', () => {
    expect(dragOutcome(240, 0.2, 700, 'large', both)).toBe('medium')
    expect(dragOutcome(240, 0.2, 700, 'medium', both)).toBe('dismiss')
    expect(dragOutcome(240, 0.2, 700, 'large', large)).toBe('dismiss')
  })

  it('closes on a flick down, even a short one', () => {
    expect(dragOutcome(30, 1.2, 700, 'large', large)).toBe('dismiss')
  })

  it('needs at least 100 pixels on a short sheet', () => {
    expect(dragOutcome(90, 0.1, 200, 'large', large)).toBe('large')
    expect(dragOutcome(110, 0.1, 200, 'large', large)).toBe('dismiss')
  })

  it('steps up on a drag or flick up, never past the tallest', () => {
    expect(dragOutcome(-80, 0, 400, 'medium', both)).toBe('large')
    expect(dragOutcome(-10, -0.9, 400, 'medium', both)).toBe('large')
    expect(dragOutcome(-200, -1, 700, 'large', both)).toBe('large')
  })

  it('stays when the finger turns back before letting go', () => {
    expect(dragOutcome(300, -0.6, 700, 'large', large)).toBe('large')
  })
})

describe('dragOffset', () => {
  it('follows the finger down, and up toward a taller detent', () => {
    expect(dragOffset(120, 'large', ['large'])).toBe(120)
    expect(dragOffset(-50, 'medium', ['medium', 'large'])).toBe(-50)
  })

  it('resists upward past the tallest detent', () => {
    expect(dragOffset(-50, 'large', ['medium', 'large'])).toBe(-10)
  })
})
