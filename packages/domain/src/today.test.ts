import { describe, expect, it } from 'vitest'
import { dateLine, greetingForHour, greetingText } from './today'

describe('greetingForHour', () => {
  it.each([
    [0, 'evening'],
    [4, 'evening'],
    [5, 'morning'],
    [11, 'morning'],
    [12, 'afternoon'],
    [17, 'afternoon'],
    [18, 'evening'],
    [23, 'evening'],
  ] as const)('at %i it is %s', (hour, greeting) => {
    expect(greetingForHour(hour)).toBe(greeting)
  })
})

describe('Today’s words', () => {
  it('greets the rider by name', () => {
    expect(greetingText(new Date(2026, 8, 26, 9, 30), 'Cleo')).toBe('Good morning, Cleo')
  })

  it('writes the date line', () => {
    expect(dateLine(new Date(2026, 8, 26, 9, 30), 'en-GB')).toBe('Saturday, 26 September')
  })
})
