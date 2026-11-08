// Weight as a rider reads and types it, and watts per kilo from it. A stored weight is always in
// kilograms; the rider's unit only changes what they see and type. Ported from
// Sources/WorkoutDomain/RiderWeight.swift and the unit and weight rules of ProfileDetails.swift.

export type UnitSystem = 'metric' | 'imperial'

export const unitSystems: readonly UnitSystem[] = ['metric', 'imperial']

export const POUNDS_PER_KILOGRAM = 2.2046226218

/** What a weight entry may be, in kilograms (about 44 to 661 lb). */
export const KILOGRAMS = { min: 20, max: 300 } as const

export function unitTitle(unit: UnitSystem): string {
  return unit === 'metric' ? 'Metric' : 'Imperial'
}

export function weightSymbol(unit: UnitSystem): 'kg' | 'lb' {
  return unit === 'metric' ? 'kg' : 'lb'
}

/** The default for a rider who hasn't chosen: whatever the browser's region uses. */
export function defaultUnit(locale: string | undefined = typeof navigator === 'undefined' ? undefined : navigator.language): UnitSystem {
  const region = locale === undefined ? undefined : /[-_]([A-Za-z]{2})\b/u.exec(locale)?.[1]?.toUpperCase()
  // The few places that use pounds in everyday life.
  return region === 'US' || region === 'LR' || region === 'MM' ? 'imperial' : 'metric'
}

/** Rounded to the gram, so a value entered in pounds still reads back as the same pounds. */
export function roundedKilograms(kilograms: number): number {
  return Math.round(kilograms * 1000) / 1000
}

export function isPlausibleKilograms(kilograms: number): boolean {
  return Number.isFinite(kilograms) && kilograms >= KILOGRAMS.min && kilograms <= KILOGRAMS.max
}

/** What `kilograms` reads as in `unit`, to one decimal. */
export function weightIn(unit: UnitSystem, kilograms: number): number {
  const value = unit === 'metric' ? kilograms : kilograms * POUNDS_PER_KILOGRAM
  return Math.round(value * 10) / 10
}

/** Such as "72" or "158.7". */
export function weightValueText(unit: UnitSystem, kilograms: number, locale?: string): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(weightIn(unit, kilograms))
}

/** Such as "72 kg" or "158.7 lb". */
export function weightText(unit: UnitSystem, kilograms: number, locale?: string): string {
  return `${weightValueText(unit, kilograms, locale)} ${weightSymbol(unit)}`
}

/**
 * A weight typed in `unit`, such as "72", "72.5" or "72,5", as kilograms to the gram; null when it
 * isn't a number or isn't a plausible weight. It is kept to one decimal in this unit, so it reads back
 * as typed.
 */
export function kilogramsFromTyped(unit: UnitSystem, text: string): number | null {
  const trimmed = text.trim().replace(',', '.')
  if (!/^(\d+\.?\d*|\.\d+)$/u.test(trimmed)) return null
  const value = Math.round(Number(trimmed) * 10) / 10
  const kilograms = roundedKilograms(unit === 'metric' ? value : value / POUNDS_PER_KILOGRAM)
  return isPlausibleKilograms(kilograms) ? kilograms : null
}

/** Watts per kilogram; null for a power that isn't a real reading. */
export function wattsPerKilogram(watts: number, kilograms: number): number | null {
  if (!Number.isFinite(watts) || watts < 0 || kilograms <= 0) return null
  return watts / kilograms
}

/** Watts per kilo as the rider reads it, such as "3.64". */
export function wattsPerKilogramText(value: number, locale?: string): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
}
