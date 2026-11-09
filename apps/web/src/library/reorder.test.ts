import { describe, expect, it } from 'vitest'
import { gapAt, liftOffset } from './reorder'

const rows = [
  { top: 0, height: 60 },
  { top: 60, height: 60 },
  { top: 120, height: 30 },
]

describe('reordering with a finger', () => {
  it('drops into the gap before the first row whose middle is below the finger', () => {
    expect(gapAt(-20, rows)).toBe(0)
    expect(gapAt(29, rows)).toBe(0)
    expect(gapAt(31, rows)).toBe(1)
    expect(gapAt(89, rows)).toBe(1)
    expect(gapAt(134, rows)).toBe(2)
    expect(gapAt(136, rows)).toBe(3)
    expect(gapAt(500, rows)).toBe(3)
  })

  it('drops into the only gap of an empty list', () => {
    expect(gapAt(10, [])).toBe(0)
  })

  it('lets the lifted row follow the finger, but not past the list’s ends', () => {
    const list = { top: 0, height: 150 }
    expect(liftOffset(40, rows[0]!, list)).toBe(40)
    expect(liftOffset(-10, rows[0]!, list)).toBe(0)
    expect(liftOffset(200, rows[0]!, list)).toBe(90)
    expect(liftOffset(-200, rows[1]!, list)).toBe(-60)
  })
})
