import { detailsFromRow } from '@openhammy/domain'
import { describe, expect, it } from 'vitest'
import { signedInHarness } from './helpers'

const WEIGHT = { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', date: '2026-10-01T07:00:00.000000Z', kilograms: 72.5 }

const details = (overrides: Record<string, unknown> = {}) => ({
  base_revision: 0,
  unit: 'metric',
  age: 34,
  goals: ['endurance'],
  weights: [WEIGHT],
  onboarding_step: null,
  onboarded_at: null,
  heart_rate_consent: null,
  heart_rate_consent_at: null,
  heart_rate_erased_through: null,
  ...overrides,
})

async function setup() {
  const h = await signedInHarness()
  const rider = await h.rider()
  const url = `/api/profiles/${rider}/details`
  const stored = () => h.db.prepare('SELECT * FROM profile_details').get() as Record<string, unknown>
  return { h, rider, url, stored }
}

describe('profile details', () => {
  it('creates the row at revision 1 and changes it by compare-and-set', async () => {
    const { h, url } = await setup()
    expect((await h.as('PUT', url, details())).body).toEqual({ status: 'ok', revision: 1 })
    expect((await h.as('PUT', url, details({ base_revision: 1, age: 35 }))).body).toEqual({ status: 'ok', revision: 2 })
    const stale = await h.as('PUT', url, details({ base_revision: 1, age: 40 }))
    expect(stale.status).toBe(409)
    expect(stale.body.status).toBe('conflict')
    expect(stale.body.current).toMatchObject({ revision: 2, age: 35, unit: 'metric', goals: ['endurance'], weights: [WEIGHT] })
  })

  it('hands back a conflict the client can read as a details row', async () => {
    const { h, url } = await setup()
    await h.as('PUT', url, details({ onboarded_at: '2026-10-02T08:00:00Z', heart_rate_consent: true, heart_rate_consent_at: '2026-10-02T08:01:00Z' }))
    const stale = await h.as('PUT', url, details({ base_revision: 0 }))
    const row = detailsFromRow(stale.body.current)
    expect(row).not.toBeNull()
    expect(row!.revision).toBe(1)
    expect(row!.details).toMatchObject({
      unit: 'metric',
      age: 34,
      goals: ['endurance'],
      onboardedAt: '2026-10-02T08:00:00.000000Z',
      heartRateConsent: { isGranted: true, answeredAt: '2026-10-02T08:01:00.000000Z', erasedThrough: null },
    })
    expect(row!.details.weights).toEqual([WEIGHT])
  })

  it('stores a cleared age as cleared, not as the old one', async () => {
    const { h, url, stored } = await setup()
    await h.as('PUT', url, details())
    await h.as('PUT', url, details({ base_revision: 1, age: null, unit: null, weights: [], goals: [] }))
    expect(stored()).toMatchObject({ age: null, unit: null, weights: '[]', goals: '[]' })
  })

  it('sorts goals, drops repeats and lower-cases weight ids', async () => {
    const { h, url, stored } = await setup()
    await h.as('PUT', url, details({ goals: ['strength', 'endurance', 'strength'], weights: [{ ...WEIGHT, id: WEIGHT.id.toUpperCase() }] }))
    expect(JSON.parse(stored()['goals'] as string)).toEqual(['endurance', 'strength'])
    expect(JSON.parse(stored()['weights'] as string)[0].id).toBe(WEIGHT.id)
  })

  it.each([
    ['a unit that does not exist', { unit: 'furlongs' }],
    ['an age of 12', { age: 12 }],
    ['an age of 101', { age: 101 }],
    ['an age with decimals', { age: 30.5 }],
    ['a goal that is not a key', { goals: ['Get Fast'] }],
    ['a weight that is not a uuid', { weights: [{ ...WEIGHT, id: 'w1' }] }],
    ['a weight under 20 kg', { weights: [{ ...WEIGHT, kilograms: 19.9 }] }],
    ['a weight over 300 kg', { weights: [{ ...WEIGHT, kilograms: 300.1 }] }],
    ['a weight dated nowhere', { weights: [{ ...WEIGHT, date: 'last week' }] }],
    ['the same weight twice', { weights: [WEIGHT, WEIGHT] }],
    ['an onboarding step that is not a key', { onboarding_step: 'Step 1!' }],
    ['a consent without the time it was given', { heart_rate_consent: true }],
    ['a consent as text', { heart_rate_consent: 'yes', heart_rate_consent_at: '2026-10-02T08:01:00Z' }],
    ['no base revision', { base_revision: undefined }],
  ])('refuses %s', async (_name, change) => {
    const { h, url } = await setup()
    expect((await h.as('PUT', url, details(change))).status).toBe(400)
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM profile_details').get()).toEqual({ n: 0 })
  })

  describe('the heart rate answer', () => {
    const yes = { heart_rate_consent: true, heart_rate_consent_at: '2026-10-02T08:00:00.000000Z' }
    const consentOf = (stored: Record<string, unknown>) => ({ granted: stored['heart_rate_consent'], at: stored['heart_rate_consent_at'], through: stored['heart_rate_erased_through'] })

    it('is kept when a push brings none', async () => {
      const { h, url, stored } = await setup()
      await h.as('PUT', url, details(yes))
      await h.as('PUT', url, details({ base_revision: 1, age: 36 }))
      expect(consentOf(stored())).toEqual({ granted: 1, at: yes.heart_rate_consent_at, through: null })
    })

    it('takes the later answer and ignores an older one', async () => {
      const { h, url, stored } = await setup()
      await h.as('PUT', url, details(yes))
      const later = { heart_rate_consent: false, heart_rate_consent_at: '2026-10-03T08:00:00.000000Z', heart_rate_erased_through: '2026-10-03T08:00:00.000000Z' }
      await h.as('PUT', url, details({ base_revision: 1, ...later }))
      expect(consentOf(stored())).toEqual({ granted: 0, at: later.heart_rate_consent_at, through: later.heart_rate_erased_through })
      // A device that answered earlier and syncs late can't turn it back on.
      await h.as('PUT', url, details({ base_revision: 2, heart_rate_consent: true, heart_rate_consent_at: '2026-10-02T09:00:00.000000Z' }))
      expect(consentOf(stored())).toEqual({ granted: 0, at: later.heart_rate_consent_at, through: later.heart_rate_erased_through })
    })

    it('moves the deletion boundary later and never back, even with an older answer', async () => {
      const { h, url, stored } = await setup()
      await h.as('PUT', url, details({ ...yes, heart_rate_erased_through: '2026-10-05T00:00:00.000000Z' }))
      // A newer answer with an earlier boundary keeps the later boundary.
      await h.as('PUT', url, details({ base_revision: 1, heart_rate_consent: true, heart_rate_consent_at: '2026-10-06T00:00:00.000000Z', heart_rate_erased_through: '2026-10-04T00:00:00.000000Z' }))
      expect(consentOf(stored()).through).toBe('2026-10-05T00:00:00.000000Z')
      // An older answer with a later boundary moves only the boundary.
      await h.as('PUT', url, details({ base_revision: 2, heart_rate_consent: false, heart_rate_consent_at: '2026-10-01T00:00:00.000000Z', heart_rate_erased_through: '2026-10-09T00:00:00.000000Z' }))
      expect(consentOf(stored())).toEqual({ granted: 1, at: '2026-10-06T00:00:00.000000Z', through: '2026-10-09T00:00:00.000000Z' })
    })
  })
})

describe('FTP entries', () => {
  it('adds an entry once: the same id again is the same entry', async () => {
    const { h, rider } = await setup()
    const url = `/api/profiles/${rider}/ftp-entries`
    const entry = { id: 'e1', entry_date: '2026-10-01T07:00:00Z', watts: 250 }
    const added = await h.as('POST', url, entry)
    expect(added.body).toEqual({ status: 'ok', entry: { id: 'e1', entry_date: '2026-10-01T07:00:00.000000Z', watts: 250 } })
    const again = await h.as('POST', url, { ...entry, watts: 300 })
    expect(again.body.entry.watts).toBe(250)
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM ftp_entries').get()).toEqual({ n: 1 })
  })

  it.each([
    ['49 W', { watts: 49 }],
    ['2001 W', { watts: 2001 }],
    ['250.5 W', { watts: 250.5 }],
    ['watts as text', { watts: '250' }],
    ['a date that is not one', { entry_date: 'soon' }],
    ['no id', { id: undefined }],
  ])('refuses %s', async (_name, change) => {
    const { h, rider } = await setup()
    const reply = await h.as('POST', `/api/profiles/${rider}/ftp-entries`, { id: 'e1', entry_date: '2026-10-01T07:00:00Z', watts: 250, ...change })
    expect(reply.status).toBe(400)
  })
})

describe('FTP test decisions', () => {
  const decision = { choice: 'accepted', watts: 260, decided_at: '2026-10-05T07:00:00Z' }

  it('keeps the first answer for a ride', async () => {
    const { h, rider } = await setup()
    const url = `/api/profiles/${rider}/ftp-test-decisions/ride-1`
    expect((await h.as('POST', url, decision)).body).toEqual({
      status: 'ok',
      decision: { ride_id: 'ride-1', choice: 'accepted', watts: 260, decided_at: '2026-10-05T07:00:00.000000Z', entry_id: null },
    })
    const second = await h.as('POST', url, { choice: 'dismissed', watts: 200, decided_at: '2026-10-06T07:00:00Z' })
    expect(second.body.decision).toMatchObject({ choice: 'accepted', watts: 260 })
    expect(h.db.prepare('SELECT choice FROM ftp_test_decisions').all()).toEqual([{ choice: 'accepted' }])
  })

  it('fills in a missing entry id later, once', async () => {
    const { h, rider } = await setup()
    const url = `/api/profiles/${rider}/ftp-test-decisions/ride-1`
    await h.as('POST', url, decision)
    expect((await h.as('POST', url, { ...decision, entry_id: 'e1' })).body.decision.entry_id).toBe('e1')
    expect((await h.as('POST', url, { ...decision, entry_id: 'e2' })).body.decision.entry_id).toBe('e1')
  })

  it.each([
    ['a choice that is neither', { choice: 'maybe' }],
    ['watts out of range', { watts: 10 }],
    ['no time', { decided_at: undefined }],
  ])('refuses %s', async (_name, change) => {
    const { h, rider } = await setup()
    expect((await h.as('POST', `/api/profiles/${rider}/ftp-test-decisions/ride-1`, { ...decision, ...change })).status).toBe(400)
  })
})
