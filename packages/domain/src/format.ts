// How the screens word numbers: a port of `ClockText.swift` and the formatting helpers of
// `WorkoutPresentation.swift`. Rounding is half away from zero, as Swift's `.rounded()`.

/** Rounds half away from zero, as Swift's `Double.rounded()`; JavaScript's `Math.round` rounds halves up. */
export function roundHalfAway(value: number): number {
  return value < 0 ? -Math.round(-value) : Math.round(value)
}

/** The nearest whole number, for showing: 0 for NaN, and the end of the range for a value too large. */
export function roundedWhole(value: number): number {
  if (Number.isNaN(value)) return 0
  return roundHalfAway(Math.max(Math.min(value, 9e18), -9e18))
}

const pad2 = (value: number): string => String(value).padStart(2, '0')

/** A duration as the screens show it: "4:05", or "1:02:03" from an hour on. Negative and NaN read as 0:00. */
export function clock(seconds: number): string {
  const total = Math.max(0, roundedWhole(seconds))
  const minutes = Math.floor(total / 60)
  return total >= 3600
    ? `${Math.floor(total / 3600)}:${pad2(minutes % 60)}:${pad2(total % 60)}`
    : `${minutes}:${pad2(total % 60)}`
}

/** An IF as shown: two decimals in the rider's locale (the browser's, unless one is given). */
export function intensityText(value: number, locale?: string): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
}

/** "92% · 241 W", or "92%" without an FTP: a relative target as the editor reads it. */
export function targetText(target: number, ftpWatts: number | null): string {
  const percent = `${roundHalfAway(target * 100)}%`
  if (ftpWatts === null) return percent
  return `${percent} · ${roundHalfAway(target * ftpWatts)} W`
}

/** "1 hour 4 minutes" style words are not used on the web; this is the plain minutes label ("64 min"). */
export function minutesText(seconds: number): string {
  return `${roundHalfAway(seconds / 60)} min`
}
