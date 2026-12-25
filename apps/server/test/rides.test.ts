import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { parseRideDetail } from '@openhammy/domain/rideRows'
import { describe, expect, it } from 'vitest'
import { MAXIMUM_NEW_RIDES_PER_DAY, MAXIMUM_NEW_SAMPLES_PER_DAY, MAXIMUM_SAMPLES_BYTES } from '../src/sync/rides'
import { signedInHarness, workoutDocument } from './helpers'

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** A samples object the way the browser writes one: gzip of columnar JSON. `seed` makes a different object. */
function samplesObject(count = 3, seed = 0): Uint8Array {
  const document = { version: 1, count, t: Array.from({ length: count }, (_, index) => 800_000_000 + index), power: Array.from({ length: count }, (_, index) => 100 + seed + index) }
  return new Uint8Array(gzipSync(Buffer.from(JSON.stringify(document))))
}

/** A ride row as the browser's codec makes it, for the samples object it names. */
function rideRow(samples: Uint8Array | null, overrides: Record<string, unknown> = {}, count = 3): Record<string, unknown> {
  return {
    started_at: '2026-11-08T09:00:00.000000Z',
    ftp_watts: 250,
    workout_id: 'endurance-60',
    workout_name: 'Endurance 60',
    source: 'trainer',
    planned_seconds: 3600,
    tolerance: 0.05,
    ending: 'completed',
    duration_seconds: 3,
    summary: { duration: 3, averagePower: 101, trainingStressScore: 0.4 },
    step_results: { tolerance: 0.05, controlledResistance: true, steps: [], spans: [] },
    events: [{ t: 1, kind: 'started', elapsed: 0 }],
    sample_count: samples === null ? 0 : count,
    ...(samples === null ? {} : { samples_sha256: sha(samples), samples_bytes: samples.length }),
    schema_version: 1,
    calc_version: 1,
    ...overrides,
  }
}

async function setup() {
  const h = await signedInHarness()
  const rider = await h.rider()
  const base = `/api/profiles/${rider}/rides`
  const uploadSamples = (rideId: string, bytes: Uint8Array, hash: string | null = sha(bytes), profile = rider) =>
    h.call('PUT', `/api/profiles/${profile}/rides/${rideId}/samples`, { cookie: h.cookie, bytes, headers: hash === null ? {} : { 'x-content-sha256': hash } })
  const putRow = (rideId: string, row: Record<string, unknown>, profile = rider) => h.as('PUT', `/api/profiles/${profile}/rides/${rideId}`, row)
  /** The whole upload of a ride, samples first. */
  const upload = async (rideId: string, seed = 0) => {
    const samples = samplesObject(3, seed)
    const first = await uploadSamples(rideId, samples)
    expect(first.status).toBe(200)
    const second = await putRow(rideId, rideRow(samples))
    expect(second.status).toBe(200)
    return samples
  }
  const changes = async (after = 0) => (await h.as('GET', `/api/profiles/${rider}/changes?after=${after}`)).body
  const stored = (table: string) => h.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }
  return { h, rider, base, uploadSamples, putRow, upload, changes, stored }
}

const RIDE = '8f3c2b1a-6d5e-4f70-9a1b-2c3d4e5f6a7b'
const OTHER = '1b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8'

describe('storing a ride', () => {
  it('takes the samples first and then the row, and shows the ride in the changes feed as a row History can read', async () => {
    const { h, rider, uploadSamples, putRow, changes } = await setup()
    const samples = samplesObject()
    const stored = await uploadSamples(RIDE, samples)
    expect(stored.status).toBe(200)
    expect(stored.body).toEqual({ status: 'ok', sha256: sha(samples) })
    // The samples alone are not a ride.
    expect((await changes()).changes).toEqual([])
    expect((await putRow(RIDE, rideRow(samples))).body).toEqual({ status: 'ok' })

    const page = await changes()
    expect(page.changes).toHaveLength(1)
    const change = page.changes[0]
    expect(change).toMatchObject({
      kind: 'ride',
      id: RIDE,
      started_at: '2026-11-08T09:00:00.000000Z',
      ftp_watts: 250,
      workout_name: 'Endurance 60',
      source: 'trainer',
      ending: 'completed',
      sample_count: 3,
      samples_path: `/api/profiles/${rider}/rides/${RIDE}/samples`,
      samples_sha256: sha(samples),
      samples_bytes: samples.length,
      schema_version: 1,
      deleted_at: null,
    })
    expect(change.created_at).toBe('2026-11-08T10:00:00.000000Z')
    // The pulled row reads with the reader History uses.
    const detail = parseRideDetail(change)
    expect(detail).toMatchObject({ id: RIDE, durationSeconds: 3, sampleCount: 3, samplesPath: change.samples_path, samplesSha256: sha(samples) })
    expect(detail.summary.averagePower).toBe(101)
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM ride_samples').get()).toEqual({ n: 1 })
  })

  it('stores a ride that has no samples', async () => {
    const { putRow, changes } = await setup()
    expect((await putRow(RIDE, rideRow(null))).status).toBe(200)
    expect((await changes()).changes[0]).toMatchObject({ id: RIDE, sample_count: 0, samples_path: null, samples_sha256: null })
  })

  it('refuses a ride without an FTP unless it is in the newer format', async () => {
    const { putRow } = await setup()
    const refused = await putRow(RIDE, rideRow(null, { ftp_watts: undefined }))
    expect(refused.status).toBe(400)
    expect(refused.body).toEqual({ error: { code: 'invalid_ftp_watts' } })
    expect((await putRow(RIDE, rideRow(null, { ftp_watts: undefined, schema_version: 2 }))).status).toBe(200)
  })

  it('is idempotent: the same samples and row again change nothing and take no new place', async () => {
    const { h, upload, changes, uploadSamples, putRow } = await setup()
    const samples = await upload(RIDE)
    const head = (await changes()).head
    expect((await uploadSamples(RIDE, samples)).body).toEqual({ status: 'ok', sha256: sha(samples) })
    expect((await putRow(RIDE, rideRow(samples))).body).toEqual({ status: 'ok' })
    const after = await changes()
    expect(after.head).toBe(head)
    expect(after.changes).toHaveLength(1)
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM ride_sample_uploads').get()).toEqual({ n: 1 })
  })

  it('refuses a row whose samples the server does not have, or has under another hash', async () => {
    const { putRow, uploadSamples, stored } = await setup()
    const samples = samplesObject()
    const missing = await putRow(RIDE, rideRow(samples))
    expect(missing.status).toBe(409)
    expect(missing.body).toEqual({ error: { code: 'samples_missing' } })
    await uploadSamples(RIDE, samplesObject(3, 5))
    expect((await putRow(RIDE, rideRow(samples))).body).toEqual({ error: { code: 'samples_missing' } })
    expect(stored('rides').n).toBe(0)
    // The row's count has to be the samples' count.
    await uploadSamples(RIDE, samples)
    expect((await putRow(RIDE, rideRow(samples, {}, 4))).body).toEqual({ error: { code: 'invalid_sample_count' } })
    expect((await putRow(RIDE, rideRow(samples, { samples_bytes: samples.length + 1 }))).body).toEqual({ error: { code: 'invalid_sample_count' } })
    expect(stored('rides').n).toBe(0)
  })

  it('replaces samples that have no row yet, but never the samples of a stored ride', async () => {
    const { h, upload, uploadSamples } = await setup()
    const first = samplesObject(3, 1)
    const second = samplesObject(3, 2)
    await uploadSamples(RIDE, first)
    expect((await uploadSamples(RIDE, second)).status).toBe(200)
    expect(h.db.prepare('SELECT sha256 FROM ride_samples').get()).toEqual({ sha256: sha(second) })
    await upload(OTHER)
    const changed = await uploadSamples(OTHER, samplesObject(3, 9))
    expect(changed.status).toBe(409)
    expect(changed.body).toEqual({ error: { code: 'samples_changed' } })
  })

  it('refuses a different ride under the id of a stored one', async () => {
    const { upload, putRow } = await setup()
    const samples = await upload(RIDE)
    const other = await putRow(RIDE, rideRow(samples, { started_at: '2026-11-08T09:30:00.000000Z' }))
    expect(other.status).toBe(409)
    expect(other.body).toEqual({ error: { code: 'ride_exists' } })
  })

  it.each([
    ['a body that is not gzip', new Uint8Array([1, 2, 3, 4])],
    ['an empty body', new Uint8Array(0)],
    ['gzip of something that is not samples', new Uint8Array(gzipSync(Buffer.from('{"hello":1}')))],
    ['gzip of samples that miscount', new Uint8Array(gzipSync(Buffer.from('{"version":1,"count":5,"t":[1,2]}')))],
  ])('refuses %s', async (_name, bytes) => {
    const { uploadSamples, stored } = await setup()
    const reply = await uploadSamples(RIDE, bytes, sha(bytes))
    expect(reply.status).toBe(400)
    expect(reply.body).toEqual({ error: { code: 'invalid_samples' } })
    expect(stored('ride_samples').n).toBe(0)
  })

  it('checks the hash the browser sent against the bytes', async () => {
    const { uploadSamples } = await setup()
    const samples = samplesObject()
    expect((await uploadSamples(RIDE, samples, null)).body).toEqual({ error: { code: 'invalid_checksum' } })
    expect((await uploadSamples(RIDE, samples, 'not a hash')).body).toEqual({ error: { code: 'invalid_checksum' } })
    const wrong = await uploadSamples(RIDE, samples, sha(samplesObject(3, 1)))
    expect(wrong.status).toBe(400)
    expect(wrong.body).toEqual({ error: { code: 'checksum_mismatch' } })
    // Upper case hex is the same hash.
    expect((await uploadSamples(RIDE, samples, sha(samples).toUpperCase())).status).toBe(200)
  })

  it('takes a samples body of several MB and refuses one over the limit', async () => {
    const { uploadSamples } = await setup()
    // Incompressible bytes behind a valid header would not parse, so only the size rule is checked here.
    const big = new Uint8Array(MAXIMUM_SAMPLES_BYTES + 1)
    const reply = await uploadSamples(RIDE, big)
    expect(reply.status).toBe(413)
    expect(reply.body).toEqual({ error: { code: 'body_too_large' } })
  })

  it.each([
    ['an id that is not the URL’s', { id: OTHER }, 'invalid_id'],
    ['a start that is not a time', { started_at: 'yesterday' }, 'invalid_started_at'],
    ['an FTP out of range', { ftp_watts: 10 }, 'invalid_ftp_watts'],
    ['a source of no kind', { source: 'rollers' }, 'invalid_source'],
    ['an ending of no kind', { ending: 'gave_up' }, 'invalid_ending'],
    ['a summary without a duration', { summary: { averagePower: 1 } }, 'invalid_summary'],
    ['interval results that are not', { step_results: [] }, 'invalid_step_results'],
    ['events that are not a list', { events: {} }, 'invalid_events'],
    ['an event without a kind', { events: [{ t: 1 }] }, 'invalid_events'],
    ['a negative duration', { duration_seconds: -1 }, 'invalid_duration_seconds'],
    ['a schema from the future', { schema_version: 3 }, 'invalid_schema_version'],
  ])('refuses %s', async (_name, change, code) => {
    const { putRow, stored } = await setup()
    const reply = await putRow(RIDE, rideRow(null, change))
    expect(reply.status).toBe(400)
    expect(reply.body).toEqual({ error: { code } })
    expect(stored('rides').n).toBe(0)
  })

  it('refuses a row that names samples but has none, or has samples but names none', async () => {
    const { putRow } = await setup()
    expect((await putRow(RIDE, rideRow(null, { sample_count: 3 }))).body).toEqual({ error: { code: 'invalid_samples_sha256' } })
    expect((await putRow(RIDE, rideRow(null, { sample_count: 0, samples_sha256: 'a'.repeat(64) }))).body).toEqual({ error: { code: 'invalid_samples_sha256' } })
  })

  it('knows only its own household’s riders', async () => {
    const { h, putRow, uploadSamples } = await setup()
    expect((await putRow(RIDE, rideRow(null), 'nobody')).status).toBe(404)
    expect((await uploadSamples(RIDE, samplesObject(), null, 'nobody')).status).toBe(404)
    expect((await h.as('DELETE', '/api/profiles/nobody/rides/x')).body).toEqual({ error: { code: 'not_your_profile' } })
    expect((await h.as('GET', `/api/profiles/nobody/rides/${RIDE}/samples`)).status).toBe(404)
  })

  it('keeps a ride with the rider who rode it', async () => {
    const { h, rider, upload } = await setup()
    const second = await h.rider('Tom')
    await upload(RIDE)
    const theirs = await h.as('GET', `/api/profiles/${second}/changes`)
    expect(theirs.body.changes).toEqual([])
    expect((await h.as('GET', `/api/profiles/${second}/rides/${RIDE}/samples`)).status).toBe(404)
    expect((await h.as('GET', `/api/profiles/${rider}/rides/${RIDE}/samples`)).status).toBe(200)
  })

  it('needs a sign-in and a page of its own, like every other write', async () => {
    const { h, rider } = await setup()
    const path = `/api/profiles/${rider}/rides/${RIDE}`
    expect((await h.call('PUT', path, { body: rideRow(null) })).body).toEqual({ error: { code: 'not_signed_in' } })
    expect((await h.call('PUT', `${path}/samples`, { bytes: samplesObject() })).status).toBe(401)
    expect((await h.call('DELETE', path)).status).toBe(401)
    expect((await h.call('GET', `${path}/samples`)).status).toBe(401)
    const foreign = { cookie: h.cookie, bare: true, headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' } }
    expect((await h.call('PUT', path, { ...foreign, body: rideRow(null) })).body).toEqual({ error: { code: 'cross_site_request' } })
    expect((await h.call('PUT', `${path}/samples`, { ...foreign, bytes: samplesObject() })).status).toBe(403)
    expect((await h.call('DELETE', path, foreign)).status).toBe(403)
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM rides').get()).toEqual({ n: 0 })
  })
})

// The ride-to-Plan link: a ride uploaded with the plan entry it was ridden from makes that entry Done.
describe('linking the plan entry a ride was ridden from', () => {
  const THIRD = '3c4d5e6f-7081-4a92-9b03-c4d5e6f70819'

  async function planned() {
    const s = await setup()
    const entry = (id: string, overrides: Record<string, unknown> = {}, profile = s.rider) =>
      s.h.as('PUT', `/api/profiles/${profile}/plan-entries/${id}`, {
        base_revision: 0,
        day: '2026-11-08',
        workout_source: 'library',
        workout_id: 'endurance-60',
        name: 'Endurance 60',
        focus: 'Endurance',
        detail: '',
        document: workoutDocument(),
        ride_id: null,
        deleted: false,
        ...overrides,
      })
    const ridden = async (rideId: string, planEntryId: unknown, seed = 0) => {
      const samples = samplesObject(3, seed)
      expect((await s.uploadSamples(rideId, samples)).status).toBe(200)
      return s.putRow(rideId, rideRow(samples, { plan_entry_id: planEntryId }))
    }
    const entries = async (profile = s.rider) =>
      ((await s.h.as('GET', `/api/profiles/${profile}/changes?limit=500`)).body.changes as Record<string, unknown>[]).filter((change) => change['kind'] === 'plan_entry')
    const one = async (id: string, profile = s.rider) => (await entries(profile)).find((change) => change['id'] === id)
    return { ...s, entry, ridden, one }
  }

  it('links the entry as the ride is stored, in a new revision that a device writing from the one before joins rather than undoes', async () => {
    const { entry, ridden, one } = await planned()
    expect((await entry('p1')).body).toEqual({ status: 'ok', revision: 1 })
    expect((await ridden(RIDE, 'p1')).body).toEqual({ status: 'ok' })
    expect(await one('p1')).toMatchObject({ ride_id: RIDE, revision: 2, deleted_at: null })

    // A device that last saw revision 1 moves the entry: the server hands back the linked one to join with.
    const stale = await entry('p1', { base_revision: 1, day: '2026-11-09' })
    expect(stale.status).toBe(409)
    expect(stale.body.current).toMatchObject({ ride_id: RIDE, revision: 2, day: '2026-11-08' })

    // The same ride again changes nothing.
    expect((await ridden(RIDE, 'p1')).body).toEqual({ status: 'ok' })
    expect(await one('p1')).toMatchObject({ ride_id: RIDE, revision: 2 })
  })

  it('keeps the first ride of an entry ridden twice, and takes a new one once the rider deleted that ride', async () => {
    const { h, base, entry, ridden, one } = await planned()
    await entry('p1')
    await ridden(OTHER, 'p1', 1)
    expect((await ridden(RIDE, 'p1', 2)).body).toEqual({ status: 'ok' })
    expect(await one('p1')).toMatchObject({ ride_id: OTHER, revision: 2 })

    expect((await h.as('DELETE', `${base}/${OTHER}`)).status).toBe(200)
    await ridden(THIRD, 'p1', 3)
    expect(await one('p1')).toMatchObject({ ride_id: THIRD, revision: 3 })
  })

  it('keeps an entry linked to a ride the server has not received yet', async () => {
    const { entry, ridden, one } = await planned()
    // Another device linked its ride through the plan and has not uploaded the ride itself.
    await entry('p1', { ride_id: OTHER })
    await ridden(RIDE, 'p1')
    expect(await one('p1')).toMatchObject({ ride_id: OTHER, revision: 1 })
  })

  it('stores a ride another entry already holds without linking a second entry to it', async () => {
    const { entry, ridden, one } = await planned()
    await entry('p1')
    // Another device linked this ride to p2 through the plan before the ride itself arrived.
    await entry('p2', { ride_id: RIDE })
    expect((await ridden(RIDE, 'p1')).body).toEqual({ status: 'ok' })
    expect(await one('p1')).toMatchObject({ ride_id: null, revision: 1 })
    expect(await one('p2')).toMatchObject({ ride_id: RIDE, revision: 1 })
  })

  it('stores the ride all the same, unlinked, when its entry was removed, is unknown or is another rider’s', async () => {
    const { h, changes, entry, ridden, one } = await planned()
    const tom = await h.rider('Tom')
    await entry('gone')
    await entry('gone', { base_revision: 1, deleted: true })
    await entry('theirs', {}, tom)
    expect((await ridden(RIDE, 'gone', 1)).status).toBe(200)
    expect((await ridden(OTHER, 'never-planned', 2)).status).toBe(200)
    expect((await ridden(THIRD, 'theirs', 3)).status).toBe(200)
    expect(await one('gone')).toMatchObject({ ride_id: null, revision: 2 })
    expect(await one('theirs', tom)).toMatchObject({ ride_id: null, revision: 1 })
    expect((await changes()).changes.filter((change: Record<string, unknown>) => change['kind'] === 'ride').map((change: Record<string, unknown>) => change['id']).sort()).toEqual([OTHER, RIDE, THIRD].sort())
  })

  it('refuses a plan entry id that is not one, and stores nothing', async () => {
    const { changes, ridden } = await planned()
    const refused = await ridden(RIDE, 'not an id')
    expect(refused.status).toBe(400)
    expect(refused.body).toEqual({ error: { code: 'invalid_plan_entry_id' } })
    expect((await ridden(RIDE, 42)).body).toEqual({ error: { code: 'invalid_plan_entry_id' } })
    expect((await changes()).changes).toEqual([])
  })
})

describe('reading the samples', () => {
  it('hands back the bytes that were stored, with their hash', async () => {
    const { h, rider, upload } = await setup()
    const samples = await upload(RIDE)
    const reply = await h.as('GET', `/api/profiles/${rider}/rides/${RIDE}/samples`)
    expect(reply.status).toBe(200)
    expect(reply.headers.get('content-type')).toBe('application/gzip')
    expect(reply.headers.get('x-content-sha256')).toBe(sha(samples))
    expect(reply.headers.get('cache-control')).toBe('no-store')
    expect(reply.headers.get('content-encoding')).toBeNull()
    expect(Buffer.from(reply.bytes).equals(Buffer.from(samples))).toBe(true)
  })

  it('has none for a ride that was never stored, only had samples uploaded, or has no samples', async () => {
    const { h, rider, uploadSamples, putRow } = await setup()
    const path = (id: string) => `/api/profiles/${rider}/rides/${id}/samples`
    expect((await h.as('GET', path(RIDE))).body).toEqual({ error: { code: 'samples_not_found' } })
    await uploadSamples(RIDE, samplesObject())
    expect((await h.as('GET', path(RIDE))).status).toBe(404)
    await putRow(OTHER, rideRow(null))
    expect((await h.as('GET', path(OTHER))).status).toBe(404)
  })
})

describe('deleting a ride', () => {
  it('turns the row into a tombstone and takes the samples away in the same step', async () => {
    const { h, rider, base, upload, changes } = await setup()
    await upload(RIDE)
    const before = (await changes()).head
    h.clock.advance(3_600_000)
    const reply = await h.as('DELETE', `${base}/${RIDE}`)
    expect(reply.status).toBe(200)
    expect(reply.body).toEqual({ status: 'ok', deleted_at: '2026-11-08T11:00:00.000000Z' })

    const page = await changes(before)
    expect(page.changes).toEqual([{ seq: before + 1, kind: 'ride', id: RIDE, deleted_at: '2026-11-08T11:00:00.000000Z' }])
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM ride_samples').get()).toEqual({ n: 0 })
    // Nothing of the ride is left in the row.
    const row = h.db.prepare('SELECT * FROM rides').get() as Record<string, unknown>
    expect(Object.entries(row).filter(([, value]) => value !== null).map(([key]) => key).sort()).toEqual(['created_at', 'deleted_at', 'id', 'profile_id', 'seq'])
    expect((await h.as('GET', `/api/profiles/${rider}/rides/${RIDE}/samples`)).status).toBe(404)
    // The ride appears once in a pull from the start, as the tombstone.
    expect((await changes()).changes).toHaveLength(1)
  })

  it('deletes twice with the first answer, and keeps the tombstone from ever changing', async () => {
    const { h, base, upload, putRow, uploadSamples, changes } = await setup()
    const samples = await upload(RIDE)
    const first = await h.as('DELETE', `${base}/${RIDE}`)
    h.clock.advance(60_000)
    const head = (await changes()).head
    const second = await h.as('DELETE', `${base}/${RIDE}`)
    expect(second.body).toEqual(first.body)
    expect((await changes()).head).toBe(head)
    // A device that missed the delete can't bring the ride back: its upload is told the ride is gone and nothing is stored.
    expect((await putRow(RIDE, rideRow(samples))).body).toEqual({ status: 'deleted' })
    expect((await uploadSamples(RIDE, samples)).body).toEqual({ status: 'deleted', sha256: sha(samples) })
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM ride_samples').get()).toEqual({ n: 0 })
    expect((await changes()).changes).toHaveLength(1)
  })

  it('leaves a tombstone for a ride the server never received', async () => {
    const { h, base, putRow, changes } = await setup()
    expect((await h.as('DELETE', `${base}/${RIDE}`)).status).toBe(200)
    expect((await changes()).changes).toMatchObject([{ kind: 'ride', id: RIDE, deleted_at: '2026-11-08T10:00:00.000000Z' }])
    expect((await putRow(RIDE, rideRow(null))).body).toEqual({ status: 'deleted' })
  })

  it('drops samples that were uploaded for a ride and then deleted before its row came', async () => {
    const { h, base, uploadSamples } = await setup()
    await uploadSamples(RIDE, samplesObject())
    await h.as('DELETE', `${base}/${RIDE}`)
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM ride_samples').get()).toEqual({ n: 0 })
  })

  it('refuses an id that is not one', async () => {
    const { h, rider } = await setup()
    expect((await h.as('DELETE', `/api/profiles/${rider}/rides/${'x'.repeat(65)}`)).body).toEqual({ error: { code: 'invalid_ride_id' } })
  })
})

describe('the daily limits', () => {
  async function fill(s: Awaited<ReturnType<typeof setup>>, rides: number, first = 0) {
    for (let index = first; index < first + rides; index += 1) {
      const reply = await s.putRow(`ride-${index}`, rideRow(null))
      expect(reply.status).toBe(200)
    }
  }

  it(`takes ${MAXIMUM_NEW_RIDES_PER_DAY} new rides in 24 hours across riders and refuses the next`, async () => {
    const s = await setup()
    const second = await s.h.rider('Tom')
    await fill(s, MAXIMUM_NEW_RIDES_PER_DAY - 1)
    expect((await s.putRow('tom-ride', rideRow(null), second)).status).toBe(200)
    const refused = await s.putRow('one-too-many', rideRow(null))
    expect(refused.status).toBe(400)
    expect(refused.body).toEqual({ error: { code: 'daily_ride_limit' } })
    // A ride the server already has is not a new one.
    expect((await s.putRow('ride-0', rideRow(null))).body).toEqual({ status: 'ok' })
    s.h.clock.advance(24 * 3_600_000 + 1000)
    expect((await s.putRow('one-too-many', rideRow(null))).status).toBe(200)
  })

  it('counts a ride deleted the same day, and a tombstone for a ride never received', async () => {
    const s = await setup()
    await fill(s, MAXIMUM_NEW_RIDES_PER_DAY - 1)
    expect((await s.h.as('DELETE', `${s.base}/ride-0`)).status).toBe(200)
    // Deleting a ride it has frees no place...
    expect((await s.putRow('new-1', rideRow(null))).status).toBe(200)
    expect((await s.putRow('new-2', rideRow(null))).body).toEqual({ error: { code: 'daily_ride_limit' } })
    // ...a stored ride can still be deleted at the limit, but a ride never received can't get a tombstone.
    expect((await s.h.as('DELETE', `${s.base}/ride-1`)).status).toBe(200)
    expect((await s.h.as('DELETE', `${s.base}/never-seen`)).body).toEqual({ error: { code: 'daily_ride_limit' } })
  })

  it(`takes ${MAXIMUM_NEW_SAMPLES_PER_DAY} new samples objects in 24 hours and refuses the next`, async () => {
    const s = await setup()
    for (let index = 0; index < MAXIMUM_NEW_SAMPLES_PER_DAY; index += 1) expect((await s.uploadSamples(`ride-${index}`, samplesObject(3, index))).status).toBe(200)
    const refused = await s.uploadSamples('one-too-many', samplesObject(3, 999))
    expect(refused.status).toBe(400)
    expect(refused.body).toEqual({ error: { code: 'daily_samples_limit' } })
    // The same object again is not a new one; deleting objects frees no place.
    expect((await s.uploadSamples('ride-0', samplesObject(3, 0))).status).toBe(200)
    for (let index = 0; index < 5; index += 1) await s.h.as('DELETE', `${s.base}/ride-${index}`)
    expect((await s.uploadSamples('one-too-many', samplesObject(3, 999))).body).toEqual({ error: { code: 'daily_samples_limit' } })
    // A deleted ride's samples are not taken again, and they cost nothing.
    expect((await s.uploadSamples('ride-0', samplesObject(3, 0))).body).toEqual({ status: 'deleted', sha256: sha(samplesObject(3, 0)) })
    s.h.clock.advance(24 * 3_600_000 + 1000)
    expect((await s.uploadSamples('one-too-many', samplesObject(3, 999))).status).toBe(200)
  })

  // Cleanup on upload must keep the same samples even when two riders chose the same ride id.
  it('expires only unmatched samples strictly older than a day, not on retries or tombstones', async () => {
    const { h, rider, base, upload, uploadSamples, stored } = await setup()
    const tom = await h.rider('Tom')
    const bytes = await upload(RIDE)
    const send = async (id: string, profile = rider) => (await uploadSamples(id, bytes, sha(bytes), profile)).body.status
    const remaining = () => h.db.prepare('SELECT profile_id, ride_id FROM ride_samples ORDER BY ride_id').raw().all()
    expect(await send(RIDE, tom)).toBe('ok')
    expect(await send('abandoned')).toBe('ok')
    expect(await send(OTHER, tom)).toBe('ok')
    expect(await send(OTHER)).toBe('ok')
    expect((await h.as('DELETE', `${base}/${OTHER}`)).status).toBe(200)
    h.clock.advance(1)
    expect(await send('cutoff')).toBe('ok')
    h.clock.advance(1)
    expect(await send('recent', tom)).toBe('ok')
    h.clock.advance(24 * 3_600_000 - 1)

    expect(await send(RIDE, tom)).toBe('ok')
    expect(await send(OTHER)).toBe('deleted')
    expect(stored('ride_samples').n).toBe(6)
    expect(await send('new')).toBe('ok')
    expect(remaining()).toEqual([[rider, RIDE], [rider, 'cutoff'], [rider, 'new'], [tom, 'recent']])
    // Retrying an expired object restores the bytes without spending another upload slot.
    const uploads = stored('ride_sample_uploads').n
    expect(await send(RIDE, tom)).toBe('ok')
    expect(stored('ride_sample_uploads').n).toBe(uploads)
    expect(stored('ride_samples').n).toBe(5)
  })

  it('trims the upload ledger after two days and forgets samples whose row never came', async () => {
    const s = await setup()
    await s.uploadSamples('orphan', samplesObject(3, 1))
    s.h.clock.advance(3 * 24 * 3_600_000)
    await s.uploadSamples('later', samplesObject(3, 2))
    expect(s.stored('ride_sample_uploads').n).toBe(1)
    expect(s.h.db.prepare('SELECT ride_id FROM ride_samples').all()).toEqual([{ ride_id: 'later' }])
  })
})
