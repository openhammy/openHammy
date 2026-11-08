import {
  AGES,
  type HeartRateConsent,
  KILOGRAMS,
  MAXIMUM_WEIGHTS,
  isWellFormedGoal,
  normalizeTimestamp,
  storedConsentAfterPush,
  unitSystems,
  type UnitSystem,
} from '@openhammy/domain'
import { type Db, nextSeq } from '../db'
import { badRequest } from '../errors'
import { timestamp } from '../time'
import { type Json, baseRevision, isRecord, isUuid, optionalMoment } from '../validate'
import { type DetailsDb, type PushOutcome, wireDetails } from './rows'

interface Pushed {
  unit: UnitSystem | null
  age: number | null
  goals: string[]
  weights: { id: string; date: string; kilograms: number }[]
  onboardingStep: string | null
  onboardedAt: string | null
  consent: HeartRateConsent | null
}

/** The checks the details row carries on the server: a unit, an age from 13 to 100, goals as lower-case keys, weights with a uuid, a date and 20 to 300 kg, no entry twice. */
function readDetails(body: Json): Pushed {
  const unit = body['unit'] ?? null
  if (unit !== null && !unitSystems.includes(unit as UnitSystem)) throw badRequest('invalid_unit')
  const age = body['age'] ?? null
  if (age !== null && (typeof age !== 'number' || !Number.isInteger(age) || age < AGES.min || age > AGES.max)) throw badRequest('invalid_age')
  const goals = body['goals'] ?? []
  if (!Array.isArray(goals) || !goals.every((goal) => typeof goal === 'string' && isWellFormedGoal(goal))) throw badRequest('invalid_goals')
  const weightsValue = body['weights'] ?? []
  if (!Array.isArray(weightsValue) || weightsValue.length > MAXIMUM_WEIGHTS) throw badRequest('invalid_weights')
  const weights: Pushed['weights'] = []
  for (const item of weightsValue as unknown[]) {
    if (!isRecord(item) || !isUuid(item['id']) || typeof item['kilograms'] !== 'number') throw badRequest('invalid_weights')
    const date = typeof item['date'] === 'string' ? normalizeTimestamp(item['date']) : null
    if (date === null || !(item['kilograms'] >= KILOGRAMS.min && item['kilograms'] <= KILOGRAMS.max)) throw badRequest('invalid_weights')
    weights.push({ id: item['id'].toLowerCase(), date, kilograms: item['kilograms'] })
  }
  if (new Set(weights.map((entry) => entry.id)).size !== weights.length) throw badRequest('invalid_weights')
  const step = body['onboarding_step'] ?? null
  if (step !== null && (typeof step !== 'string' || !isWellFormedGoal(step))) throw badRequest('invalid_onboarding_step')

  const granted = body['heart_rate_consent'] ?? null
  if (granted !== null && typeof granted !== 'boolean') throw badRequest('invalid_heart_rate_consent')
  const answeredAt = optionalMoment(body, 'heart_rate_consent_at')
  const erasedThrough = optionalMoment(body, 'heart_rate_erased_through')
  if (granted !== null && answeredAt === null) throw badRequest('invalid_heart_rate_consent_at')

  return {
    unit: unit as UnitSystem | null,
    age,
    goals: [...new Set(goals as string[])].sort(),
    weights,
    onboardingStep: step,
    onboardedAt: optionalMoment(body, 'onboarded_at'),
    consent: granted === null || answeredAt === null ? null : { isGranted: granted, answeredAt, erasedThrough },
  }
}

export function readDetailsRow(db: Db, profileId: string): DetailsDb | undefined {
  return db.prepare('SELECT * FROM profile_details WHERE profile_id = ?').get(profileId) as DetailsDb | undefined
}

/**
 * `push_profile_details`: a compare-and-set against the revision the device last saw. A device with
 * no row yet creates it. The heart rate answer follows the server's rules: a push without one leaves
 * the stored answer, an older answer is ignored, and the deletion boundary only moves later.
 */
export function pushDetails(db: Db, now: Date, profileId: string, body: Json): PushOutcome<ReturnType<typeof wireDetails>> {
  const base = baseRevision(body)
  const pushed = readDetails(body)
  return db
    .transaction((): PushOutcome<ReturnType<typeof wireDetails>> => {
      const current = readDetailsRow(db, profileId)
      if (current !== undefined && current.revision !== base) return { status: 'conflict', current: wireDetails(current) }
      const stored: HeartRateConsent | null =
        current?.heart_rate_consent_at == null || current.heart_rate_consent === null
          ? null
          : { isGranted: current.heart_rate_consent === 1, answeredAt: current.heart_rate_consent_at, erasedThrough: current.heart_rate_erased_through }
      const consent = storedConsentAfterPush(stored, pushed.consent)
      const row: DetailsDb = {
        profile_id: profileId,
        revision: (current?.revision ?? 0) + 1,
        schema_version: 1,
        unit: pushed.unit,
        age: pushed.age,
        goals: JSON.stringify(pushed.goals),
        weights: JSON.stringify(pushed.weights),
        onboarding_step: pushed.onboardingStep,
        onboarded_at: pushed.onboardedAt,
        heart_rate_consent: consent === null ? null : consent.isGranted ? 1 : 0,
        heart_rate_consent_at: consent?.answeredAt ?? null,
        heart_rate_erased_through: consent?.erasedThrough ?? null,
        updated_at: timestamp(now),
        seq: nextSeq(db),
      }
      db.prepare(
        `INSERT OR REPLACE INTO profile_details (profile_id, revision, schema_version, unit, age, goals, weights, onboarding_step, onboarded_at,
           heart_rate_consent, heart_rate_consent_at, heart_rate_erased_through, updated_at, seq)
         VALUES (@profile_id, @revision, @schema_version, @unit, @age, @goals, @weights, @onboarding_step, @onboarded_at,
           @heart_rate_consent, @heart_rate_consent_at, @heart_rate_erased_through, @updated_at, @seq)`,
      ).run(row)
      return { status: 'ok', revision: row.revision }
    })
    .immediate()
}
