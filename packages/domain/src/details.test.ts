import { describe, expect, it } from 'vitest'
import {
  DetailsError,
  type HeartRateConsent,
  type ProfileDetails,
  answerHeartRateConsent,
  currentWeight,
  detailsEqual,
  detailsFromRow,
  emptyDetails,
  eraseHeartRate,
  keepsHeartRate,
  mergeDetails,
  mergedConsent,
  newWeightEntry,
  pushArguments,
  savesHeartRate,
  weightHistory,
  withAge,
  withGoals,
  withUnit,
  withWeight,
  withoutWeight,
} from './details'
import { timestampOf } from './timestamps'

const day = '2026-10-08T12:00:00.000000Z'
const at = (seconds: number): string => timestampOf(new Date(Date.parse(day) + seconds * 1000))
const entry = (id: string, kilograms: number, seconds: number) => newWeightEntry(kilograms, at(seconds), id)

function fail(action: () => unknown, kind: string): void {
  try {
    action()
  } catch (error) {
    expect(error).toBeInstanceOf(DetailsError)
    expect((error as DetailsError).kind).toBe(kind)
    return
  }
  throw new Error(`Expected ${kind}.`)
}

describe('rider details', () => {
  it('start with nothing filled in', () => {
    expect(emptyDetails.unit).toBeNull()
    expect(emptyDetails.age).toBeNull()
    expect(emptyDetails.goals).toEqual([])
    expect(emptyDetails.weights).toEqual([])
    expect(emptyDetails.heartRateConsent).toBeNull()
    expect(savesHeartRate(emptyDetails)).toBe(false)
  })

  it('check an age against the same range as the app and the server', () => {
    expect(withAge(emptyDetails, 13).age).toBe(13)
    expect(withAge(emptyDetails, 100).age).toBe(100)
    expect(withAge(withAge(emptyDetails, 30), null).age).toBeNull()
    fail(() => withAge(emptyDetails, 12), 'invalidAge')
    fail(() => withAge(emptyDetails, 101), 'invalidAge')
    fail(() => withAge(emptyDetails, 30.5), 'invalidAge')
  })

  it('keep weights in kilograms to the gram, 20 to 300, and never twice', () => {
    expect(entry('a', 72.0004, 0).kilograms).toBe(72)
    expect(entry('b', 20, 0).kilograms).toBe(20)
    expect(entry('c', 300, 0).kilograms).toBe(300)
    fail(() => entry('d', 19.99, 0), 'invalidWeight')
    fail(() => entry('e', 300.1, 0), 'invalidWeight')
    fail(() => entry('f', Number.NaN, 0), 'invalidWeight')
    fail(() => newWeightEntry(70, '2026-10-08', 'g'), 'invalidDate')
    const once = withWeight(emptyDetails, entry('a', 70, 0))
    fail(() => withWeight(once, entry('a', 71, 1)), 'duplicateEntry')
    fail(() => withoutWeight(once, 'missing'), 'unknownEntry')
    expect(withoutWeight(once, 'a').weights).toEqual([])
  })

  it('count the newest weight not dated later as the current one', () => {
    let details = withWeight(emptyDetails, entry('old', 80, 0))
    details = withWeight(details, entry('new', 78, 60))
    details = withWeight(details, entry('future', 70, 3600))
    const now = new Date(Date.parse(day) + 120_000)
    expect(currentWeight(details, now)?.id).toBe('new')
    expect(weightHistory(details).map((item) => item.id)).toEqual(['future', 'new', 'old'])
    // The later-added entry comes first on the same date.
    const same = withWeight(withWeight(emptyDetails, entry('first', 70, 0)), entry('second', 71, 0))
    expect(weightHistory(same).map((item) => item.id)).toEqual(['second', 'first'])
    expect(currentWeight(emptyDetails)).toBeNull()
  })

  it('store goals sorted and without repeats, and refuse a malformed one', () => {
    expect(withGoals(emptyDetails, ['race', 'climb_better', 'race']).goals).toEqual(['climb_better', 'race'])
    // A goal a later version adds survives a round trip.
    expect(withGoals(emptyDetails, ['new_goal_from_later']).goals).toEqual(['new_goal_from_later'])
    fail(() => withGoals(emptyDetails, ['Not A Goal']), 'invalidGoal')
    fail(() => withGoals(emptyDetails, ['a'.repeat(41)]), 'invalidGoal')
  })
})

describe('merging two devices’ changes', () => {
  it('takes the value of the side that changed a field', () => {
    const base = withUnit(withAge(emptyDetails, 30), 'metric')
    const local = withAge(base, 31)
    const remote: ProfileDetails = { ...withUnit(base, 'imperial'), onboardingStep: 'ftp' }
    const merged = mergeDetails(base, local, remote)
    expect(merged.age).toBe(31)
    expect(merged.unit).toBe('imperial')
    expect(merged.onboardingStep).toBe('ftp')
  })

  it('takes this device’s value when both changed the same field', () => {
    const merged = mergeDetails(emptyDetails, withUnit(emptyDetails, 'metric'), withUnit(emptyDetails, 'imperial'))
    expect(merged.unit).toBe('metric')
  })

  it('merges goals and weights item by item', () => {
    let base = withGoals(emptyDetails, ['raise_ftp', 'race'])
    base = withWeight(base, entry('shared', 75, 0))
    base = withWeight(base, entry('dropped-there', 74, 1))
    base = withWeight(base, entry('dropped-here', 73, 2))

    let local = withGoals(base, ['raise_ftp', 'climb_better'])
    local = withoutWeight(local, 'dropped-here')
    local = withWeight(local, entry('mine', 72, 3))

    let remote = withGoals(base, ['raise_ftp', 'race', 'long_rides'])
    remote = withoutWeight(remote, 'dropped-there')
    remote = withWeight(remote, entry('theirs', 71, 4))

    const merged = mergeDetails(base, local, remote)
    expect(merged.goals).toEqual(['climb_better', 'long_rides', 'raise_ftp'])
    expect(new Set(merged.weights.map((item) => item.id))).toEqual(new Set(['shared', 'mine', 'theirs']))
  })

  it('keeps a finished onboarding finished, from the earlier date', () => {
    const local: ProfileDetails = { ...emptyDetails, onboardingStep: 'age' }
    const remote: ProfileDetails = { ...emptyDetails, onboardedAt: at(0) }
    expect(mergeDetails(emptyDetails, local, remote).onboardedAt).toBe(at(0))
    const earlier: ProfileDetails = { ...emptyDetails, onboardedAt: at(-60) }
    expect(mergeDetails(emptyDetails, earlier, remote).onboardedAt).toBe(at(-60))
  })

  it('is the cloud’s version when nothing changed here', () => {
    const base = withAge(emptyDetails, 40)
    const remote = withWeight(withUnit(emptyDetails, 'imperial'), entry('w', 80, 0))
    expect(detailsEqual(mergeDetails(base, base, remote), remote)).toBe(true)
  })

  it('does not add a weight twice when both sides already have it', () => {
    const added = entry('same', 70, 0)
    const local = withWeight(emptyDetails, added)
    const remote = withWeight(emptyDetails, added)
    expect(mergeDetails(emptyDetails, local, remote).weights).toHaveLength(1)
  })
})

describe('the heart rate answer', () => {
  const yes: HeartRateConsent = { isGranted: true, answeredAt: at(0), erasedThrough: null }
  const no: HeartRateConsent = { isGranted: false, answeredAt: at(10), erasedThrough: at(10) }

  it('counts no answer as no, and a yes as saving', () => {
    expect(savesHeartRate(emptyDetails)).toBe(false)
    const allowed = answerHeartRateConsent(emptyDetails, true, at(0))
    expect(allowed.heartRateConsent).toEqual(yes)
    expect(savesHeartRate(allowed)).toBe(true)
  })

  it('withdrawing deletes from past rides: it turns saving off and sets the boundary to now', () => {
    const allowed = answerHeartRateConsent(emptyDetails, true, at(0))
    const withdrawn = answerHeartRateConsent(allowed, false, at(100))
    expect(withdrawn.heartRateConsent).toEqual({ isGranted: false, answeredAt: at(100), erasedThrough: at(100) })
    // A refusal from someone who never said yes records the answer without a boundary.
    expect(answerHeartRateConsent(emptyDetails, false, at(5)).heartRateConsent).toEqual({
      isGranted: false,
      answeredAt: at(5),
      erasedThrough: null,
    })
  })

  it('allowing again keeps the earlier boundary, and an earlier clock reading never pulls anything back', () => {
    let details = answerHeartRateConsent(emptyDetails, true, at(0))
    details = answerHeartRateConsent(details, false, at(100))
    details = answerHeartRateConsent(details, true, at(200))
    expect(details.heartRateConsent).toEqual({ isGranted: true, answeredAt: at(200), erasedThrough: at(100) })
    expect(keepsHeartRate(details.heartRateConsent, at(50))).toBe(false)
    expect(keepsHeartRate(details.heartRateConsent, at(150))).toBe(true)
    details = eraseHeartRate(details, at(0))
    expect(details.heartRateConsent?.erasedThrough).toBe(at(100))
    expect(details.heartRateConsent?.answeredAt).toBe(at(200))
    expect(keepsHeartRate(null, at(1))).toBe(false)
  })

  it('keeps the later answer of two devices and never undoes a deletion', () => {
    expect(mergedConsent(null, yes, null)).toEqual(yes)
    expect(mergedConsent(null, null, no)).toEqual(no)
    const both = mergedConsent(null, yes, no)
    expect(both?.isGranted).toBe(false)
    expect(both?.erasedThrough).toBe(no.erasedThrough)
    const later: HeartRateConsent = { isGranted: true, answeredAt: at(20), erasedThrough: null }
    const again = mergedConsent(yes, later, no)
    expect(again?.isGranted).toBe(true)
    expect(again?.erasedThrough).toBe(no.erasedThrough)
    // Through the details merge nothing else is disturbed.
    const local = answerHeartRateConsent(emptyDetails, true, at(0))
    expect(mergeDetails(emptyDetails, local, emptyDetails).heartRateConsent).toEqual(yes)
  })

  it('takes this device’s answer on a tie', () => {
    const mine: HeartRateConsent = { isGranted: true, answeredAt: at(5), erasedThrough: null }
    const theirs: HeartRateConsent = { isGranted: false, answeredAt: at(5), erasedThrough: null }
    expect(mergedConsent(null, mine, theirs)?.isGranted).toBe(true)
  })
})

describe('the row on the wire', () => {
  const row = {
    revision: 3,
    unit: 'imperial',
    age: 41,
    goals: ['race', 'raise_ftp'],
    weights: [{ id: 'AAAAAAAA-0000-4000-8000-000000000001', date: '2026-10-08T12:00:00+00:00', kilograms: 72.5 }],
    onboarding_step: 'ftp',
    onboarded_at: '2026-10-08T12:00:00.123456+00:00',
    schema_version: 1,
    heart_rate_consent: true,
    heart_rate_consent_at: '2026-10-09T08:00:00.5+00:00',
    heart_rate_erased_through: null,
    updated_at: '2026-10-09T08:00:00+00:00',
  }

  it('reads what Postgres prints, normalizing timestamps and ids', () => {
    const read = detailsFromRow(row)
    expect(read?.revision).toBe(3)
    expect(read?.details.unit).toBe('imperial')
    expect(read?.details.weights).toEqual([{ id: 'aaaaaaaa-0000-4000-8000-000000000001', date: '2026-10-08T12:00:00.000000Z', kilograms: 72.5 }])
    expect(read?.details.onboardedAt).toBe('2026-10-08T12:00:00.123456Z')
    expect(read?.details.heartRateConsent).toEqual({ isGranted: true, answeredAt: '2026-10-09T08:00:00.500000Z', erasedThrough: null })
  })

  it('reads a bare row as empty details, and refuses a newer or damaged one', () => {
    expect(detailsFromRow({ revision: 1 })?.details).toEqual(emptyDetails)
    expect(detailsFromRow({ ...row, schema_version: 2 })).toBeNull()
    expect(detailsFromRow({ ...row, unit: 'cubits' })).toBeNull()
    expect(detailsFromRow({ ...row, age: 12 })).toBeNull()
    expect(detailsFromRow({ ...row, goals: ['NOT OK'] })).toBeNull()
    expect(detailsFromRow({ ...row, weights: [{ id: 'x', date: 'soon', kilograms: 70 }] })).toBeNull()
    expect(detailsFromRow({ ...row, revision: 0 })).toBeNull()
    expect(detailsFromRow(null)).toBeNull()
  })

  it('sends every field, nulls included, in the shape push_profile_details takes', () => {
    const details = detailsFromRow(row)?.details ?? emptyDetails
    expect(pushArguments('profile-1', 3, details)).toEqual({
      p_profile: 'profile-1',
      p_base: 3,
      p_unit: 'imperial',
      p_age: 41,
      p_goals: ['race', 'raise_ftp'],
      p_weights: [{ id: 'aaaaaaaa-0000-4000-8000-000000000001', date: '2026-10-08T12:00:00.000000Z', kilograms: 72.5 }],
      p_onboarding_step: 'ftp',
      p_onboarded_at: '2026-10-08T12:00:00.123456Z',
      p_heart_rate_consent: true,
      p_heart_rate_consent_at: '2026-10-09T08:00:00.500000Z',
      p_heart_rate_erased_through: null,
    })
    // A cleared age and no heart rate answer are sent as nulls, so the server clears one and keeps the other.
    expect(pushArguments('p', 1, emptyDetails)).toMatchObject({
      p_age: null,
      p_unit: null,
      p_heart_rate_consent: null,
      p_heart_rate_consent_at: null,
      p_heart_rate_erased_through: null,
    })
  })
})
