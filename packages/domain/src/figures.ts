// The FTP, weight and W/kg tiles of Profile, ported from `ProfileWording.Figures`
// (Sources/WorkoutDomain/ProfilePresentation.swift): null for what wasn't entered, and W/kg only from both.
import type { UnitSystem } from './weight'
import { weightSymbol, weightValueText, wattsPerKilogram, wattsPerKilogramText } from './weight'

export interface Figures {
  readonly ftp: string | null
  readonly weight: string | null
  /** The weight's unit, shown only with a weight. */
  readonly weightUnit: string | null
  readonly wattsPerKilogram: string | null
}

export function figures(ftpWatts: number | null, weightKilograms: number | null, unit: UnitSystem, locale?: string): Figures {
  const perKilogram = ftpWatts !== null && weightKilograms !== null ? wattsPerKilogram(ftpWatts, weightKilograms) : null
  return {
    ftp: ftpWatts === null ? null : String(ftpWatts),
    weight: weightKilograms === null ? null : weightValueText(unit, weightKilograms, locale),
    weightUnit: weightKilograms === null ? null : weightSymbol(unit),
    wattsPerKilogram: perKilogram === null ? null : wattsPerKilogramText(perKilogram, locale),
  }
}
