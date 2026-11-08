// Today in words: the greeting and the date line, as the app's Today screen says them
// (Sources/WorkoutDomain/TodayBoard.swift).

export type Greeting = 'morning' | 'afternoon' | 'evening'

/** Morning from 5 to noon, afternoon to 6 pm, evening otherwise. */
export function greetingForHour(hour: number): Greeting {
  if (hour >= 5 && hour < 12) return 'morning'
  if (hour >= 12 && hour < 18) return 'afternoon'
  return 'evening'
}

/** "Good morning, Cleo". */
export function greetingText(date: Date, name: string): string {
  return `Good ${greetingForHour(date.getHours())}, ${name}`
}

/** "Saturday, 26 September": the same words in the same order whatever the browser's ICU version. */
export function dateLine(date: Date, locale = 'en-GB'): string {
  const parts = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('weekday')}, ${part('day')} ${part('month')}`
}
