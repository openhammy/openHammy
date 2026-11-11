import { describe, expect, it } from 'vitest'
import { dateLine, greetingForHour, greetingText } from './today'
import { upNextEntry, upNextKicker } from './todayBoard'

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

describe('what Today leads with', () => {
  const entry = (id: string, day: string, rideId: string | null = null) =>
    ({ id, day, workout: { source: 'library', id: 'rec', name: 'Recovery Spin 40', focus: 'Recovery', detail: '', workout: undefined }, rideId, madeBy: 'user', deletedAt: null }) as never
  const today = '2026-10-14'

  it('says Today, Tomorrow or the day in its kicker', () => {
    expect(upNextKicker('2026-10-14', today)).toBe('Today · Up next')
    expect(upNextKicker('2026-10-15', today)).toBe('Tomorrow · Up next')
    expect(upNextKicker('2026-10-16', today)).toBe('Friday 16 October · Up next')
    expect(upNextKicker('2026-12-01', today)).toBe('Tuesday 1 December · Up next')
  })

  it('finds the first upcoming workout however far ahead, and none when nothing comes', () => {
    const plan = [entry('a', '2026-10-12'), entry('b', '2026-11-20'), entry('c', '2026-12-02')]
    expect(upNextEntry(plan, today)?.id).toBe('b')
    expect(upNextEntry([entry('a', '2026-10-12')], today)).toBeUndefined()
  })
})
