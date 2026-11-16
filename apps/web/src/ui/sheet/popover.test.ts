import { describe, expect, it } from 'vitest'
import { type PopoverAnchor, popoverPlace } from './Popover'

const view = { width: 1200, height: 900 }
const card = { width: 420, height: 560 }
const button = (left: number, top: number): PopoverAnchor => ({ left, right: left + 80, top, bottom: top + 28 })

describe('where a popover hangs on the button that opened it', () => {
  it('goes right under the button, centred on it, when the window has room below', () => {
    const place = popoverPlace(button(500, 100), card, view)
    expect(place).toEqual({ left: 500 + 40 - 210, top: 100 + 28 + 8 })
  })

  it('stays inside the window at either edge', () => {
    expect(popoverPlace(button(0, 100), card, view).left).toBe(8)
    expect(popoverPlace(button(1150, 100), card, view).left).toBe(1200 - 420 - 8)
  })

  it('goes above the button when there is no room below but room above', () => {
    const place = popoverPlace(button(500, 700), card, view)
    expect(place.top).toBe(700 - 8 - 560)
  })

  it('goes beside the button when neither side of it is tall enough, keeping its height', () => {
    const place = popoverPlace(button(100, 300), card, { width: 1200, height: 700 })
    expect(place).toEqual({ left: 100 + 80 + 8, top: 700 - 560 - 8 })
    const left = popoverPlace(button(1000, 300), card, { width: 1200, height: 700 })
    expect(left.left).toBe(1000 - 8 - 420)
  })

  it('squeezes under the button as far as the window allows when nothing else fits', () => {
    const place = popoverPlace(button(100, 100), card, { width: 480, height: 600 })
    expect(place.top).toBe(600 - 560 - 8)
    expect(place.left).toBeGreaterThanOrEqual(8)
  })
})
