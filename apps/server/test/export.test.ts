import { createHash } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname } from 'node:path'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { StreamingZip, crc32, crc32Update } from '../src/system/zip'
import { signedInHarness, workoutDocument } from './helpers'
import { readZip } from './zipReader'

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const RIDE = '8f3c2b1a-6d5e-4f70-9a1b-2c3d4e5f6a7b'
const OTHER_RIDE = '1b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8'

/** A samples object the way the browser writes one: gzip of columnar JSON, with a heart rate column. */
function samplesObject(): Uint8Array {
  const count = 5
  const document = {
    version: 1,
    count,
    t: Array.from({ length: count }, (_, index) => 800_000_000 + index),
    power: Array.from({ length: count }, (_, index) => 200 + index),
    cadence: Array.from({ length: count }, () => 90),
    elapsed: Array.from({ length: count }, (_, index) => index),
    heartRate: Array.from({ length: count }, (_, index) => 140 + index),
  }
  return new Uint8Array(gzipSync(Buffer.from(JSON.stringify(document))))
}

function rideRow(samples: Uint8Array | null, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    started_at: '2026-11-08T10:30:00.000000Z',
    ftp_watts: 250,
    workout_id: 'endurance-60',
    workout_name: 'Endurance 60',
    source: 'trainer',
    planned_seconds: 3600,
    tolerance: 0.05,
    ending: 'completed',
    duration_seconds: 5,
    summary: { duration: 5, averagePower: 202, averageHeartRate: 142, maximumHeartRate: 144 },
    step_results: { tolerance: 0.05, controlledResistance: true, steps: [], spans: [] },
    events: [{ t: 800_000_004, kind: 'ended', elapsed: 4 }],
    sample_count: samples === null ? 0 : 5,
    ...(samples === null ? {} : { samples_sha256: sha(samples), samples_bytes: samples.length }),
    schema_version: 1,
    calc_version: 1,
    ...overrides,
  }
}

const details = (overrides: Record<string, unknown> = {}) => ({
  base_revision: 0,
  unit: 'metric',
  age: 41,
  goals: ['endurance'],
  weights: [],
  onboarding_step: null,
  onboarded_at: null,
  heart_rate_consent: null,
  heart_rate_consent_at: null,
  heart_rate_erased_through: null,
  ...overrides,
})

/** Does any FIT record message carry a heart rate field (field 3 of message 20)? */
function fitHasHeartRate(bytes: Uint8Array): boolean {
  const definitions = new Map<number, { global: number; fields: { number: number; size: number }[] }>()
  let found = false
  let at = bytes[0]!
  const end = bytes.length - 2
  while (at < end) {
    const header = bytes[at]!
    at += 1
    const local = header & 0x0f
    if ((header & 0x40) !== 0) {
      at += 2
      const global = bytes[at]! | (bytes[at + 1]! << 8)
      at += 2
      const count = bytes[at]!
      at += 1
      const fields = Array.from({ length: count }, (_, index) => ({ number: bytes[at + index * 3]!, size: bytes[at + index * 3 + 1]! }))
      at += count * 3
      definitions.set(local, { global, fields })
      if (global === 20 && fields.some((field) => field.number === 3)) found = true
    } else {
      const definition = definitions.get(local)
      if (definition === undefined) throw new Error('data before its definition')
      at += definition.fields.reduce((total, field) => total + field.size, 0)
    }
  }
  return found
}

async function setup() {
  const h = await signedInHarness()
  const anna = await h.rider('Anna')
  const ben = await h.rider('Ben')
  const uploadRide = async (rider: string, id: string, overrides: Record<string, unknown> = {}) => {
    const samples = samplesObject()
    expect((await h.call('PUT', `/api/profiles/${rider}/rides/${id}/samples`, { cookie: h.cookie, bytes: samples, headers: { 'x-content-sha256': sha(samples) } })).status).toBe(200)
    expect((await h.as('PUT', `/api/profiles/${rider}/rides/${id}`, rideRow(samples, overrides))).status).toBe(200)
  }
  const download = async () => {
    const reply = await h.as('GET', '/api/export')
    expect(reply.status).toBe(200)
    const entries = readZip(reply.bytes)
    const file = (name: string) => entries.find((entry) => entry.name === name)
    const json = JSON.parse(file('openhammy-export.json')!.data.toString('utf8')) as { riders: Record<string, any>[] } & Record<string, any>
    return { reply, entries, names: entries.map((entry) => entry.name), file, json }
  }
  return { h, anna, ben, uploadRide, download }
}

describe('GET /api/export', () => {
  it('needs the household’s sign-in', async () => {
    const h = await signedInHarness()
    const reply = await h.call('GET', '/api/export')
    expect(reply.status).toBe(401)
  })

  it('is a zip named for the day, never cached', async () => {
    const { download } = await setup()
    const { reply } = await download()
    expect(reply.headers.get('content-type')).toBe('application/zip')
    expect(reply.headers.get('content-disposition')).toBe('attachment; filename="openhammy-export-2026-11-08.zip"')
    expect(reply.headers.get('cache-control')).toBe('no-store')
    expect(Number(reply.headers.get('content-length'))).toBe(reply.bytes.length)
  })

  it('holds the JSON in the shape the browser-built export had, one entry per rider', async () => {
    const { h, anna, download } = await setup()
    await h.as('PUT', `/api/profiles/${anna}/details`, details({ heart_rate_consent: true, heart_rate_consent_at: '2026-09-01T00:00:00.000000Z' }))
    await h.as('POST', `/api/profiles/${anna}/ftp-entries`, { id: 'f2', entry_date: '2026-06-01T00:00:00.000000Z', watts: 260 })
    await h.as('POST', `/api/profiles/${anna}/ftp-entries`, { id: 'f1', entry_date: '2026-01-01T00:00:00.000000Z', watts: 240 })
    await h.as('PUT', `/api/profiles/${anna}/workouts/w1`, { base_revision: 0, name: 'Sweet spot', focus: 'Custom', detail: 'Mine', document: workoutDocument() })
    await h.as('PUT', `/api/profiles/${anna}/plan-entries/p1`, {
      base_revision: 0, day: '2026-11-10', workout_source: 'mine', workout_id: 'w1', name: 'Sweet spot', focus: 'Custom', detail: '', document: workoutDocument(), ride_id: null, deleted: false,
    })
    await h.as('PUT', `/api/profiles/${anna}/collections/c1`, { base_revision: 0, name: 'My block', goal: null, document: { description: 'Four weeks', items: [] } })

    const { json } = await download()
    expect(json).toMatchObject({ format: 'openhammy-export', version: 1, exportedAt: '2026-11-08T10:00:00.000Z' })
    expect(typeof json['account'].id).toBe('string')
    expect(json.riders.map((rider) => [rider['slot'], rider['name']])).toEqual([[1, 'Anna'], [2, 'Ben']])
    const [first, second] = json.riders
    expect(first!['details']).toMatchObject({ unit: 'metric', age: 41, goals: ['endurance'], heartRateConsent: { isGranted: true } })
    expect(first!['ftpEntries']).toEqual([
      { id: 'f1', date: '2026-01-01T00:00:00.000000Z', watts: 240 },
      { id: 'f2', date: '2026-06-01T00:00:00.000000Z', watts: 260 },
    ])
    expect(first!['workouts']).toMatchObject([{ id: 'w1', name: 'Sweet spot', focus: 'Custom', deleted_at: null }])
    expect(first!['planEntries']).toMatchObject([{ id: 'p1', day: '2026-11-10', workout_id: 'w1' }])
    expect(first!['collections']).toMatchObject([{ id: 'c1', name: 'My block' }])
    expect(second).toMatchObject({ name: 'Ben', details: null, ftpEntries: [], workouts: [], planEntries: [], collections: [], rides: [] })
    // The server's own bookkeeping is not the household's data.
    expect(JSON.stringify(json)).not.toMatch(/"seq"|"profile_id"|sync_tx/u)
  })

  it('holds every ride with its samples, and as a FIT activity file', async () => {
    const { h, anna, uploadRide, download } = await setup()
    await h.as('PUT', `/api/profiles/${anna}/details`, details({ heart_rate_consent: true, heart_rate_consent_at: '2026-09-01T00:00:00.000000Z' }))
    await uploadRide(anna, RIDE)
    await uploadRide(anna, OTHER_RIDE, { started_at: '2026-11-01T09:00:00.000000Z' })
    const { json, names, file } = await download()
    const rides = json.riders[0]!['rides'] as Record<string, any>[]
    expect(rides.map((ride) => ride['id'])).toEqual([OTHER_RIDE, RIDE])
    expect(rides[1]).toMatchObject({ workout_name: 'Endurance 60', ending: 'completed', duration_seconds: 5, deleted_at: null })
    expect(rides[1]).not.toHaveProperty('samples_path')
    expect(rides[1]!['samples']).toMatchObject({ version: 1, count: 5, t: [800_000_000, 800_000_001, 800_000_002, 800_000_003, 800_000_004], power: [200, 201, 202, 203, 204] })
    expect(rides[1]!['summary']).toMatchObject({ averageHeartRate: 142 })
    const fits = names.filter((name) => name.startsWith('rides/Anna/'))
    expect(fits).toEqual([`rides/Anna/2026-11-01-Endurance-60-${OTHER_RIDE.slice(0, 8)}.fit`, `rides/Anna/2026-11-08-Endurance-60-${RIDE.slice(0, 8)}.fit`])
    const fit = file(fits[1]!)!.data
    expect(fit.subarray(8, 12).toString('latin1')).toBe('.FIT')
    expect(fitHasHeartRate(fit)).toBe(true)
  })

  it('leaves the heart rate out for a rider who never said yes, in the JSON and in the FIT file', async () => {
    const { h, anna, ben, uploadRide, download } = await setup()
    await h.as('PUT', `/api/profiles/${ben}/details`, details({ heart_rate_consent: false, heart_rate_consent_at: '2026-09-01T00:00:00.000000Z' }))
    await uploadRide(anna, RIDE)
    await uploadRide(ben, OTHER_RIDE)
    const { json, file, names } = await download()
    for (const rider of json.riders) {
      const ride = (rider['rides'] as Record<string, any>[])[0]!
      expect(ride['samples']).not.toHaveProperty('heartRate')
      expect(ride['samples']).toHaveProperty('power')
      expect(ride['summary']).not.toHaveProperty('averageHeartRate')
      expect(ride['summary']).not.toHaveProperty('maximumHeartRate')
      expect(ride['summary']).toHaveProperty('averagePower', 202)
    }
    for (const name of names.filter((entry) => entry.startsWith('rides/'))) expect(fitHasHeartRate(file(name)!.data)).toBe(false)
  })

  it('leaves out a ride’s heart rate when the rider deleted it up to that ride', async () => {
    const { h, anna, uploadRide, download } = await setup()
    await h.as('PUT', `/api/profiles/${anna}/details`, details({ heart_rate_consent: true, heart_rate_consent_at: '2026-09-01T00:00:00.000000Z', heart_rate_erased_through: '2026-11-05T00:00:00.000000Z' }))
    await uploadRide(anna, OTHER_RIDE, { started_at: '2026-11-01T09:00:00.000000Z' })
    await uploadRide(anna, RIDE)
    const { json, file, names } = await download()
    const [erased, kept] = json.riders[0]!['rides'] as Record<string, any>[]
    expect(erased!['samples']).not.toHaveProperty('heartRate')
    expect(kept!['samples']).toHaveProperty('heartRate')
    const fits = names.filter((name) => name.startsWith('rides/'))
    expect(fits.map((name) => fitHasHeartRate(file(name)!.data))).toEqual([false, true])
  })

  it('holds each of the rider’s own workouts as a FIT workout file, and leaves out what was deleted', async () => {
    const { h, anna, ben, download } = await setup()
    const put = (rider: string, id: string, name: string, extra: Record<string, unknown> = {}) =>
      h.as('PUT', `/api/profiles/${rider}/workouts/${id}`, { base_revision: 0, name, focus: 'Custom', detail: '', document: workoutDocument(), ...extra })
    await put(anna, 'w1', 'Sweet spot')
    await put(anna, 'w2', 'Sweet spot!')
    await put(anna, 'w3', 'Gone')
    await put(ben, 'w4', 'Ben’s climb')
    expect((await h.as('PUT', `/api/profiles/${anna}/workouts/w3`, { base_revision: 1, deleted: true })).status).toBe(200)
    const { json, names, file } = await download()
    // Two names that read alike get two files.
    expect(names.filter((name) => name.startsWith('workouts/'))).toEqual(['workouts/Anna/Sweet-spot.fit', 'workouts/Anna/Sweet-spot-2.fit', 'workouts/Ben/Ben-s-climb.fit'])
    expect(file('workouts/Anna/Sweet-spot.fit')!.data.subarray(8, 12).toString('latin1')).toBe('.FIT')
    expect((json.riders[0]!['workouts'] as { id: string }[]).map((workout) => workout.id)).toEqual(['w1', 'w2'])
  })

  it('leaves out a deleted ride', async () => {
    const { h, anna, uploadRide, download } = await setup()
    await uploadRide(anna, RIDE)
    expect((await h.as('DELETE', `/api/profiles/${anna}/rides/${RIDE}`)).status).toBe(200)
    const { json, names } = await download()
    expect(json.riders[0]!['rides']).toEqual([])
    expect(names.some((name) => name.startsWith('rides/'))).toBe(false)
  })

  it('keeps a ride with no samples in the JSON only', async () => {
    const { h, anna, download } = await setup()
    expect((await h.as('PUT', `/api/profiles/${anna}/rides/${RIDE}`, rideRow(null))).status).toBe(200)
    const { json, names } = await download()
    expect((json.riders[0]!['rides'] as Record<string, any>[])[0]).toMatchObject({ id: RIDE, samples: null })
    expect(names.some((name) => name.startsWith('rides/'))).toBe(false)
  })

  it('says so, and goes on, when a ride’s samples can’t be read', async () => {
    const { h, anna, uploadRide, download } = await setup()
    await uploadRide(anna, RIDE)
    h.db.prepare('UPDATE ride_samples SET data = ?').run(Buffer.from('not gzip'))
    const { json, names } = await download()
    expect((json.riders[0]!['rides'] as Record<string, any>[])[0]).toMatchObject({ id: RIDE, samples: null, samplesUnreadable: true })
    expect(names).toEqual(['openhammy-export.json'])
  })

  it('works for a household with no riders', async () => {
    const h = await signedInHarness()
    const reply = await h.as('GET', '/api/export')
    expect(reply.status).toBe(200)
    expect(readZip(reply.bytes).map((entry) => entry.name)).toEqual(['openhammy-export.json'])
  })

  it('keeps openhammy-export.json as the first entry and escapes rider names with quotes', async () => {
    const h = await signedInHarness()
    const rider = await h.rider('A "Quoted" \\ Rider')
    await h.as('PUT', `/api/profiles/${rider}/workouts/w1`, { base_revision: 0, name: 'Climb "A"', focus: 'Custom', detail: '', document: workoutDocument() })
    const reply = await h.as('GET', '/api/export')
    expect(reply.status).toBe(200)
    const entries = readZip(reply.bytes)
    expect(entries[0]!.name).toBe('openhammy-export.json')
    const json = JSON.parse(entries[0]!.data.toString('utf8')) as { riders: { name: string }[] }
    expect(json.riders[0]!.name).toBe('A "Quoted" \\ Rider')
  })

  it('computes chunked CRC32 identically to single-buffer CRC32', () => {
    const whole = Buffer.from('openhammy-streaming-export-crc-check')
    let crc = 0
    for (let i = 0; i < whole.length; i += 5) {
      crc = crc32Update(whole.subarray(i, i + 5), crc)
    }
    expect(crc).toBe(crc32(whole))
  })

  it('removes temporary export directories after finishing or disposing mid-stream', async () => {
    const before = new Set(readdirSync(tmpdir()).filter((name) => name.startsWith('openhammy-export-')))
    const { anna, uploadRide, download } = await setup()
    await uploadRide(anna, RIDE)
    await download()
    const afterDownload = readdirSync(tmpdir()).filter((name) => name.startsWith('openhammy-export-') && !before.has(name))
    expect(afterDownload).toEqual([])

    const zip = await StreamingZip.create(new Date('2026-11-08T10:00:00.000Z'))
    const stream = zip.openFirstStream('openhammy-export.json')
    await stream.write('{"partial":true')
    await zip.dispose()
    const afterDispose = readdirSync(tmpdir()).filter((name) => name.startsWith('openhammy-export-') && !before.has(name))
    expect(afterDispose).toEqual([])

    const built = await (async () => {
      const archive = await StreamingZip.create(new Date('2026-11-08T10:00:00.000Z'))
      const s = archive.openFirstStream('openhammy-export.json')
      await s.write('{"ok":true}')
      await s.end()
      return archive.finalize()
    })()
    expect(existsSync(built.path)).toBe(true)
    await built.dispose()
    expect(existsSync(dirname(built.path))).toBe(false)
  })
})
