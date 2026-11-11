// Abbreviated dates in the app's English wording, spelled out so every browser's ICU data agrees
// ("Sep", never "Sept"). The long forms ("Thursday", "September") are the same everywhere already.

export const monthsShort = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const
export const weekdaysShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

/** "5 Oct". */
export function dayAndMonth(date: Date): string {
  return `${date.getDate()} ${monthsShort[date.getMonth()]}`
}

/** "Thu 24 Sep". */
export function weekdayDayMonth(date: Date): string {
  return `${weekdaysShort[date.getDay()]} ${dayAndMonth(date)}`
}

/** "18:42", the 24-hour clock the app shows in the UK. */
export function timeOfDay(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** "Today", "Yesterday" or "Thu 24 Sep": how a ride's day is said next to a time. `now` is the day to count from. */
export function relativeDayWord(date: Date, now: Date): string {
  const start = (value: Date): number => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime()
  const days = Math.round((start(now) - start(date)) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return weekdayDayMonth(date)
}
