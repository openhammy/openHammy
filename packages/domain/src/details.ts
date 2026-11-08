// A rider's personal details: weight history, units, age, goals, how far onboarding got and the
// heart rate answer. One small document per profile, stored as the revisioned `profile_details`
// row the server syncs between devices. Every
// field is optional: a rider who skips them all has an empty document, and nothing here is ever
// estimated or filled in. Ported from Sources/WorkoutDomain/ProfileDetails.swift and
// HeartRateConsent.swift, including the field-by-field merge of two devices' changes.
import { isWellFormedGoal } from './goals'
import { type Timestamp, compareTimestamps, laterOf, normalizeTimestamp } from './timestamps'
import { KILOGRAMS, type UnitSystem, isPlausibleKilograms, roundedKilograms, unitSystems } from './weight'

export const AGES = { min: 13, max: 100 } as const
/** The weight history is small, but not unbounded. */
export const MAXIMUM_WEIGHTS = 1000

export type DetailsErrorKind = 'invalidAge' | 'invalidWeight' | 'invalidDate' | 'duplicateEntry' | 'unknownEntry' | 'invalidGoal'

export class DetailsError extends Error {
  readonly kind: DetailsErrorKind

  constructor(kind: DetailsErrorKind) {
    super(detailsMessage(kind))
    this.name = 'DetailsError'
    this.kind = kind
  }
}

export function detailsMessage(kind: DetailsErrorKind): string {
  switch (kind) {
    case 'invalidAge':
      return `An age has to be between ${AGES.min} and ${AGES.max}.`
    case 'invalidWeight':
      return "That weight doesn't look right."
    case 'invalidDate':
      return "That date doesn't look right."
    case 'duplicateEntry':
    case 'unknownEntry':
      return 'The weight history is damaged.'
    case 'invalidGoal':
      return "That goal isn't one openHammy knows."
  }
}

/** A dated weight, for W/kg. Entries are never edited: a correction removes one and adds another. */
export interface WeightEntry {
  readonly id: string
  readonly date: Timestamp
  readonly kilograms: number
}

/** A rider's answer to "may openHammy save your heart rate?". A rider who has not been asked has none, and counts as not having consented. */
export interface HeartRateConsent {
  /** True when the rider allows saving heart rate with their rides. */
  readonly isGranted: boolean
  /** When the rider last answered: the record of the consent and of its withdrawal. */
  readonly answeredAt: Timestamp
  /**
   * Set when the rider withdrew consent or had heart rate deleted from their past rides: every ride
   * that started at or before this time has none, on every device and in the account. Only ever moves later.
   */
  readonly erasedThrough: Timestamp | null
}

export interface ProfileDetails {
  readonly unit: UnitSystem | null
  readonly age: number | null
  /** Sorted, without repeats. */
  readonly goals: readonly string[]
  /** In the order they were added. */
  readonly weights: readonly WeightEntry[]
  readonly onboardingStep: string | null
  /** Set once, when onboarding finishes. A finished onboarding is never shown again. */
  readonly onboardedAt: Timestamp | null
  readonly heartRateConsent: HeartRateConsent | null
}

export const emptyDetails: ProfileDetails = {
  unit: null,
  age: null,
  goals: [],
  weights: [],
  onboardingStep: null,
  onboardedAt: null,
  heartRateConsent: null,
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

// MARK: Reading

/** The rider's unit, or the browser region's when they haven't chosen one. */
export function unitOf(details: ProfileDetails, fallback: UnitSystem): UnitSystem {
  return details.unit ?? fallback
}

/** Newest first; entries on the same date keep the later-added one first. */
export function weightHistory(details: ProfileDetails): WeightEntry[] {
  return details.weights
    .map((entry, index) => ({ entry, index }))
    .sort((left, right) => compareTimestamps(right.entry.date, left.entry.date) || right.index - left.index)
    .map(({ entry }) => entry)
}

/** The weight in effect at `asOf`: an entry dated later doesn't count yet. */
export function currentWeight(details: ProfileDetails, asOf: Date = new Date()): WeightEntry | null {
  const limit = `${asOf.toISOString().slice(0, 23)}000Z`
  return weightHistory(details).find((entry) => compareTimestamps(entry.date, limit) <= 0) ?? null
}

/** No answer is no consent. */
export function savesHeartRate(details: ProfileDetails): boolean {
  return details.heartRateConsent?.isGranted ?? false
}

/** The rider had heart rate deleted from the rides up to then, and this ride is one of them. */
export function heartRateErased(consent: HeartRateConsent | null, rideStartedAt: Timestamp): boolean {
  const through = consent?.erasedThrough ?? null
  return through !== null && compareTimestamps(rideStartedAt, through) <= 0
}

/** A ride that started at `rideStartedAt` may leave the account (a shared file, an export) with its heart rate: the rider consents, and it was not deleted from it. */
export function keepsHeartRate(consent: HeartRateConsent | null, rideStartedAt: Timestamp): boolean {
  return consent !== null && consent.isGranted && !heartRateErased(consent, rideStartedAt)
}

// MARK: Changing (each returns a new value, or throws a DetailsError)

export function withUnit(details: ProfileDetails, unit: UnitSystem | null): ProfileDetails {
  return { ...details, unit }
}

export function withAge(details: ProfileDetails, age: number | null): ProfileDetails {
  if (age !== null && (!Number.isInteger(age) || age < AGES.min || age > AGES.max)) throw new DetailsError('invalidAge')
  return { ...details, age }
}

export function withGoals(details: ProfileDetails, goals: Iterable<string>): ProfileDetails {
  const unique = [...new Set(goals)]
  if (!unique.every(isWellFormedGoal)) throw new DetailsError('invalidGoal')
  return { ...details, goals: unique.sort(compareText) }
}

/** A weight entry as a rider entering it would make it: rounded to the gram, checked, and dated `date`. */
export function newWeightEntry(kilograms: number, date: Timestamp, id: string): WeightEntry {
  const rounded = roundedKilograms(kilograms)
  if (!isPlausibleKilograms(rounded)) throw new DetailsError('invalidWeight')
  if (normalizeTimestamp(date) !== date) throw new DetailsError('invalidDate')
  return { id, date, kilograms: rounded }
}

export function withWeight(details: ProfileDetails, entry: WeightEntry): ProfileDetails {
  if (details.weights.some((existing) => existing.id === entry.id)) throw new DetailsError('duplicateEntry')
  if (details.weights.length >= MAXIMUM_WEIGHTS) throw new DetailsError('invalidWeight')
  return { ...details, weights: [...details.weights, entry] }
}

export function withoutWeight(details: ProfileDetails, id: string): ProfileDetails {
  if (!details.weights.some((entry) => entry.id === id)) throw new DetailsError('unknownEntry')
  return { ...details, weights: details.weights.filter((entry) => entry.id !== id) }
}

/**
 * Records the rider's answer. Withdrawing consent also deletes heart rate from the rides saved so far
 * (`eraseHeartRate`, then the account's copies in `heartRateErasure.ts`). Allowing again keeps an
 * earlier deletion boundary (those rides stay without heart rate); an answer never moves backwards in time.
 */
export function answerHeartRateConsent(details: ProfileDetails, allowed: boolean, at: Timestamp): ProfileDetails {
  if (!allowed && savesHeartRate(details)) return eraseHeartRate(details, at)
  const previous = details.heartRateConsent
  return {
    ...details,
    heartRateConsent: {
      isGranted: allowed,
      answeredAt: previous === null ? at : laterOf(at, previous.answeredAt),
      erasedThrough: previous?.erasedThrough ?? null,
    },
  }
}

/** Withdraws consent (or confirms a refusal) and marks every ride up to `at` as having its heart rate deleted. */
export function eraseHeartRate(details: ProfileDetails, at: Timestamp): ProfileDetails {
  const previous = details.heartRateConsent
  return {
    ...details,
    heartRateConsent: {
      isGranted: false,
      answeredAt: previous === null ? at : laterOf(at, previous.answeredAt),
      erasedThrough: previous?.erasedThrough == null ? at : laterOf(at, previous.erasedThrough),
    },
  }
}

// MARK: Equality

export function consentEqual(left: HeartRateConsent | null, right: HeartRateConsent | null): boolean {
  if (left === null || right === null) return left === right
  return left.isGranted === right.isGranted && left.answeredAt === right.answeredAt && left.erasedThrough === right.erasedThrough
}

function weightsEqual(left: readonly WeightEntry[], right: readonly WeightEntry[]): boolean {
  return (
    left.length === right.length &&
    left.every((entry, index) => {
      const other = right[index]
      return other !== undefined && entry.id === other.id && entry.date === other.date && entry.kilograms === other.kilograms
    })
  )
}

export function detailsEqual(left: ProfileDetails, right: ProfileDetails): boolean {
  return (
    left.unit === right.unit &&
    left.age === right.age &&
    left.goals.length === right.goals.length &&
    left.goals.every((goal, index) => goal === right.goals[index]) &&
    weightsEqual(left.weights, right.weights) &&
    left.onboardingStep === right.onboardingStep &&
    left.onboardedAt === right.onboardedAt &&
    consentEqual(left.heartRateConsent, right.heartRateConsent)
  )
}

// MARK: Merging two devices' changes

/**
 * Two devices' answers to the same question. The later answer decides (this device's on a tie); the
 * deletion boundary is the latest of the three versions, because a deletion is never undone.
 */
export function mergedConsent(
  base: HeartRateConsent | null,
  local: HeartRateConsent | null,
  remote: HeartRateConsent | null,
): HeartRateConsent | null {
  const localChanged = !consentEqual(local, base)
  const remoteChanged = !consentEqual(remote, base)
  let winner: HeartRateConsent | null
  if (localChanged && !remoteChanged) winner = local
  else if (!localChanged) winner = remote
  else {
    const answers = [local, remote].filter((answer): answer is HeartRateConsent => answer !== null)
    winner = answers.reduce<HeartRateConsent | null>(
      (best, answer) => (best === null || compareTimestamps(answer.answeredAt, best.answeredAt) > 0 ? answer : best),
      null,
    )
  }
  if (winner === null) return null
  const boundaries = [local?.erasedThrough, remote?.erasedThrough, base?.erasedThrough].filter(
    (boundary): boundary is Timestamp => boundary != null,
  )
  const erasedThrough = boundaries.reduce<Timestamp | null>((best, value) => (best === null ? value : laterOf(best, value)), null)
  return { ...winner, erasedThrough }
}

/**
 * Combines this device's details with the cloud's, given the version both last agreed on.
 *
 * - A field changed here since `base` keeps this device's value (it is the later writer: it is about
 *   to send it); otherwise the cloud's value is taken.
 * - Goals and weight entries merge item by item: one added on either side is kept, one removed on
 *   either side is gone. So two phones each logging a weight both keep both.
 * - Once either side finished onboarding, the rider stays onboarded, from the earlier date.
 * - The heart rate answer given last wins, and a deletion of past heart rate is never undone.
 */
export function mergeDetails(base: ProfileDetails, local: ProfileDetails, remote: ProfileDetails): ProfileDetails {
  const pick = <Value>(field: (details: ProfileDetails) => Value): Value => (field(local) !== field(base) ? field(local) : field(remote))

  const onboarded = [local.onboardedAt, remote.onboardedAt].filter((date): date is Timestamp => date !== null)
  const onboardedAt = onboarded.length === 0 ? null : onboarded.reduce((a, b) => (compareTimestamps(a, b) <= 0 ? a : b))

  const removedGoals = new Set(base.goals.filter((goal) => !local.goals.includes(goal)))
  const addedGoals = local.goals.filter((goal) => !base.goals.includes(goal))
  const goals = [...new Set([...remote.goals.filter((goal) => !removedGoals.has(goal)), ...addedGoals])].sort(compareText)

  const baseIds = new Set(base.weights.map((entry) => entry.id))
  const localIds = new Set(local.weights.map((entry) => entry.id))
  const removedHere = new Set([...baseIds].filter((id) => !localIds.has(id)))
  const weights = remote.weights.filter((entry) => !removedHere.has(entry.id))
  const present = new Set(weights.map((entry) => entry.id))
  for (const entry of local.weights) {
    if (!baseIds.has(entry.id) && !present.has(entry.id)) {
      present.add(entry.id)
      weights.push(entry)
    }
  }

  return {
    unit: pick((details) => details.unit),
    age: pick((details) => details.age),
    goals,
    weights: weights.slice(-MAXIMUM_WEIGHTS),
    onboardingStep: pick((details) => details.onboardingStep),
    onboardedAt,
    heartRateConsent: mergedConsent(base.heartRateConsent, local.heartRateConsent, remote.heartRateConsent),
  }
}

// MARK: What the server stores

/**
 * The heart rate answer the server keeps when a push brings `sent` and the stored one is `stored`
 * (its rules for `push_profile_details`). A push without an answer leaves the stored one alone; an
 * answer older than the stored one is ignored; and the deletion boundary only ever moves later.
 */
export function storedConsentAfterPush(stored: HeartRateConsent | null, sent: HeartRateConsent | null): HeartRateConsent | null {
  if (sent === null) return stored
  const newer = stored === null || compareTimestamps(sent.answeredAt, stored.answeredAt) >= 0
  if (newer) {
    const boundaries = [stored?.erasedThrough ?? null, sent.erasedThrough].filter((value): value is Timestamp => value !== null)
    return { ...sent, erasedThrough: boundaries.length === 0 ? null : boundaries.reduce(laterOf) }
  }
  if (sent.erasedThrough === null) return stored
  return { ...stored, erasedThrough: stored.erasedThrough === null ? sent.erasedThrough : laterOf(stored.erasedThrough, sent.erasedThrough) }
}

// MARK: The row on the wire

/** The newest row layout this version reads; a newer one is never misread. */
export const SCHEMA_VERSION = 1

export interface DetailsRow {
  readonly revision: number
  readonly details: ProfileDetails
}

/** The details a `profile_details` row (or a conflict's `current`) holds, or null when it is from a newer app or damaged. */
export function detailsFromRow(row: unknown): DetailsRow | null {
  if (typeof row !== 'object' || row === null) return null
  const value = row as Record<string, unknown>
  const schema = value['schema_version'] ?? 1
  if (typeof schema !== 'number' || schema > SCHEMA_VERSION) return null
  const revision = value['revision']
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1) return null

  const unit = value['unit'] ?? null
  if (unit !== null && !unitSystems.includes(unit as UnitSystem)) return null
  const age = value['age'] ?? null
  if (age !== null && (typeof age !== 'number' || age < AGES.min || age > AGES.max)) return null
  const goalsValue = value['goals'] ?? []
  if (!Array.isArray(goalsValue) || !goalsValue.every((goal) => typeof goal === 'string' && isWellFormedGoal(goal))) return null
  const weightsValue = value['weights'] ?? []
  if (!Array.isArray(weightsValue)) return null
  const weights: WeightEntry[] = []
  for (const item of weightsValue as unknown[]) {
    if (typeof item !== 'object' || item === null) return null
    const { id, date, kilograms } = item as Record<string, unknown>
    if (typeof id !== 'string' || typeof date !== 'string' || typeof kilograms !== 'number') return null
    const normalized = normalizeTimestamp(date)
    if (normalized === null || kilograms < KILOGRAMS.min || kilograms > KILOGRAMS.max) return null
    weights.push({ id: id.toLowerCase(), date: normalized, kilograms })
  }
  if (new Set(weights.map((entry) => entry.id)).size !== weights.length) return null
  const step = value['onboarding_step'] ?? null
  if (step !== null && (typeof step !== 'string' || !isWellFormedGoal(step))) return null
  const onboardedValue = value['onboarded_at'] ?? null
  const onboardedAt = typeof onboardedValue === 'string' ? normalizeTimestamp(onboardedValue) : null
  if (onboardedValue !== null && onboardedAt === null) return null

  let consent: HeartRateConsent | null = null
  const granted = value['heart_rate_consent']
  const answered = value['heart_rate_consent_at']
  if (typeof granted === 'boolean' && typeof answered === 'string') {
    const answeredAt = normalizeTimestamp(answered)
    if (answeredAt === null) return null
    const erased = value['heart_rate_erased_through'] ?? null
    const erasedThrough = typeof erased === 'string' ? normalizeTimestamp(erased) : null
    if (erased !== null && erasedThrough === null) return null
    consent = { isGranted: granted, answeredAt, erasedThrough }
  }

  return {
    revision,
    details: {
      unit: unit as UnitSystem | null,
      age: age as number | null,
      goals: [...new Set(goalsValue as string[])].sort(compareText),
      weights,
      onboardingStep: step as string | null,
      onboardedAt,
      heartRateConsent: consent,
    },
  }
}

/**
 * The arguments of `push_profile_details`. Nulls are sent, not left out: a cleared age has to reach the
 * server as a cleared age. A rider with no heart rate answer sends none, which leaves the stored one as it is.
 */
export function pushArguments(profileId: string, baseRevision: number, details: ProfileDetails): Record<string, unknown> {
  const consent = details.heartRateConsent
  return {
    p_profile: profileId,
    p_base: baseRevision,
    p_unit: details.unit,
    p_age: details.age,
    p_goals: [...details.goals],
    p_weights: details.weights.map((entry) => ({ id: entry.id, date: entry.date, kilograms: entry.kilograms })),
    p_onboarding_step: details.onboardingStep,
    p_onboarded_at: details.onboardedAt,
    p_heart_rate_consent: consent?.isGranted ?? null,
    p_heart_rate_consent_at: consent?.answeredAt ?? null,
    p_heart_rate_erased_through: consent?.erasedThrough ?? null,
  }
}
