import { describe, expect, it } from 'vitest'
import { relativeDayWord } from './shortDates'

// Wednesday 11 November 2026, 10:00.
const now = new Date(2026, 10, 11, 10, 0)

describe('the day a ride is said to be on', () => {
  it('is Today and Yesterday for those days, whatever the time of day', () => {
    expect(relativeDayWord(new Date(2026, 10, 11, 0, 5), now)).toBe('Today')
    expect(relativeDayWord(new Date(2026, 10, 11, 23, 59), now)).toBe('Today')
    expect(relativeDayWord(new Date(2026, 10, 10, 23, 59), now)).toBe('Yesterday')
    expect(relativeDayWord(new Date(2026, 10, 10, 0, 1), now)).toBe('Yesterday')
  })

  it('is the weekday and date for any other day, across a month and a daylight-saving change', () => {
    expect(relativeDayWord(new Date(2026, 10, 9, 18, 0), now)).toBe('Mon 9 Nov')
    expect(relativeDayWord(new Date(2026, 9, 25, 9, 0), new Date(2026, 9, 26, 9, 0))).toBe('Yesterday')
    expect(relativeDayWord(new Date(2026, 9, 31, 7, 0), now)).toBe('Sat 31 Oct')
  })
})
