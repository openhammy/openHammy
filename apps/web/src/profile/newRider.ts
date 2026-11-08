// The New Rider form's entries, ported from `NewRiderEntry` (Sources/WorkoutDomain/RiderPresentation.swift):
// a name, and only what was entered besides it. Nothing is filled in for a field left empty.
import {
  AGES,
  FTP_RANGE_MESSAGE,
  MANUAL_WATTS,
  type ProfileDetails,
  type UnitSystem,
  detailsMessage,
  emptyDetails,
  isValidWatts,
  kilogramsFromTyped,
  newWeightEntry,
  timestampOf,
  withAge,
  withWeight,
} from '@openhammy/domain'
import type { ProfileBackend } from './backend'

export interface NewRiderEntry {
  readonly ftp: string
  readonly weight: string
  readonly age: string
}

export interface ParsedNewRider {
  readonly ftpWatts: number | null
  readonly kilograms: number | null
  readonly age: number | null
}

export interface NewRiderProblems {
  readonly ftp?: string
  readonly weight?: string
  readonly age?: string
}

/** Each optional field parses to a value, nothing, or a problem shown under it. */
export function parseNewRider(entry: NewRiderEntry, unit: UnitSystem): { value: ParsedNewRider; problems: NewRiderProblems } {
  const problems: { ftp?: string; weight?: string; age?: string } = {}
  let ftpWatts: number | null = null
  let kilograms: number | null = null
  let age: number | null = null

  const ftp = entry.ftp.trim()
  if (ftp !== '') {
    if (/^\d{1,6}$/u.test(ftp) && isValidWatts(Number(ftp))) ftpWatts = Number(ftp)
    else problems.ftp = FTP_RANGE_MESSAGE
  }
  if (entry.weight.trim() !== '') {
    kilograms = kilogramsFromTyped(unit, entry.weight)
    if (kilograms === null) problems.weight = detailsMessage('invalidWeight')
  }
  const years = entry.age.trim()
  if (years !== '') {
    if (/^\d{1,3}$/u.test(years) && Number(years) >= AGES.min && Number(years) <= AGES.max) age = Number(years)
    else problems.age = detailsMessage('invalidAge')
  }
  return { value: { ftpWatts, kilograms, age }, problems }
}

export { MANUAL_WATTS }

/** Saves what was entered besides the name for a rider just added: their FTP, and their weight and age in a first details row. */
export async function saveNewRiderExtras(options: {
  backend: ProfileBackend
  riderId: string
  value: ParsedNewRider
  now: Date
  newId: () => string
}): Promise<void> {
  const { backend, riderId, value, now, newId } = options
  const stamp = timestampOf(now)
  if (value.ftpWatts !== null) await backend.addFtp(riderId, { id: newId(), date: stamp, watts: value.ftpWatts })
  let details: ProfileDetails = emptyDetails
  if (value.age !== null) details = withAge(details, value.age)
  if (value.kilograms !== null) details = withWeight(details, newWeightEntry(value.kilograms, stamp, newId()))
  if (details !== emptyDetails) {
    const result = await backend.pushDetails(riderId, 0, details)
    if (result.status !== 'ok') throw new Error('details_conflict')
  }
}
