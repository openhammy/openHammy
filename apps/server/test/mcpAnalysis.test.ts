import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { type SignedIn } from './helpers'
import { client, details, makeToken, rideBody, setup } from './mcpHelpers'

// The tools that look into a finished ride: samples over time, best powers, time in zones.

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

const LONG = '00000000-0000-4000-8000-0000000000a1'
const SHORT = '00000000-0000-4000-8000-0000000000a2'
const BENS = '00000000-0000-4000-8000-0000000000a3'

type Columns = { power: (second: number) => number | null; cadence?: (second: number) => number | null; heartRate?: (second: number) => number | null }

/**
 * Stores a ride with 1 Hz samples the way the browser does: the samples object, then the row. Second `s` of the ride
 * (the span from s to s+1) carries the reading of sample `s + 1`, since sample 0 covers nothing.
 */
async function ride(h: SignedIn, profile: string, id: string, seconds: number, columns: Columns, row: Record<string, unknown> = {}): Promise<void> {
  const count = seconds + 1
  const reading = (read: ((second: number) => number | null) | undefined) => Array.from({ length: count }, (_, index) => (read === undefined ? null : read(Math.max(0, index - 1))))
  const document = {
    version: 1,
    count,
    t: Array.from({ length: count }, (_, index) => 800_000_000 + index),
    power: reading(columns.power),
    cadence: reading(columns.cadence),
    heartRate: reading(columns.heartRate),
    elapsed: Array.from({ length: count }, (_, index) => index),
  }
  const bytes = new Uint8Array(gzipSync(Buffer.from(JSON.stringify(document))))
  const stored = await h.call('PUT', `/api/profiles/${profile}/rides/${id}/samples`, { cookie: h.cookie, bytes, headers: { 'x-content-sha256': sha(bytes) } })
  expect(stored.status, JSON.stringify(stored.body)).toBe(200)
  const saved = await h.as('PUT', `/api/profiles/${profile}/rides/${id}`, rideBody({ duration_seconds: seconds, sample_count: count, samples_sha256: sha(bytes), samples_bytes: bytes.length, ...row }))
  expect(saved.status, JSON.stringify(saved.body)).toBe(200)
}

/** 3,700 s at 200 W with a 5 s burst at 800 W (seconds 1000 to 1004) and 5 minutes at 400 W (seconds 2000 to 2299). */
const shaped = (second: number): number => (second >= 1000 && second < 1005 ? 800 : second >= 2000 && second < 2300 ? 400 : 200)

describe('get_ride_samples', () => {
  it('cuts a ride into bins, with heart rate for a rider who shares it and a cadence of its own', async () => {
    const s = await setup()
    await ride(s.h, s.anna, LONG, 600, { power: (second) => (second < 300 ? 100 : 200), cadence: () => 90, heartRate: (second) => 120 + Math.floor(second / 100) })
    const { secret } = await makeToken(s.h)
    const ai = client(s.h, secret)
    const answer = (await ai.tool('get_ride_samples', { rider: 'Anna', ride_id: LONG, bin_seconds: 30 })).structuredContent
    expect(answer).toMatchObject({ bin_seconds: 30, heart_rate_included: true, workout_seconds: 600, next_start_seconds: null })
    expect(answer.columns).toEqual(['time_seconds', 'power_watts', 'target_watts', 'cadence_rpm', 'heart_rate_bpm'])
    expect(answer.bins).toHaveLength(20)
    expect(answer.bins[0]).toEqual([0, 100, null, 90, 120])
    expect(answer.bins[9]).toEqual([270, 100, null, 90, 122])
    expect(answer.bins[10]).toEqual([300, 200, null, 90, 123])
    // The default bin is 15 seconds.
    expect((await ai.tool('get_ride_samples', { rider: 'Anna', ride_id: LONG })).structuredContent.bins).toHaveLength(40)
  })

  it('leaves heart rate out for a rider who does not share it, in the columns as well as the values', async () => {
    const s = await setup()
    await ride(s.h, s.ben, BENS, 120, { power: () => 150, cadence: () => 85, heartRate: () => 150 })
    const { secret } = await makeToken(s.h)
    const ai = client(s.h, secret)
    const answer = (await ai.tool('get_ride_samples', { rider: 'Ben', ride_id: BENS, bin_seconds: 30 })).structuredContent
    expect(answer.heart_rate_included).toBe(false)
    expect(answer.columns).toEqual(['time_seconds', 'power_watts', 'target_watts', 'cadence_rpm'])
    expect(answer.bins).toEqual([
      [0, 150, null, 85],
      [30, 150, null, 85],
      [60, 150, null, 85],
      [90, 150, null, 85],
    ])
    expect(JSON.stringify(answer)).not.toMatch(/heart_rate_bpm"?:\s*\d/u)
  })

  it('leaves heart rate out of rides from before the rider had it erased', async () => {
    const s = await setup()
    await ride(s.h, s.anna, LONG, 60, { power: () => 150, heartRate: () => 150 }, { started_at: '2026-10-20T09:00:00.000000Z' })
    const profile = await s.h.as('GET', `/api/profiles/${s.anna}/changes?after=0&limit=500`)
    const revision = profile.body.changes.find((change: { kind: string }) => change.kind === 'profile_details').revision
    await s.h.as('PUT', `/api/profiles/${s.anna}/details`, details({ base_revision: revision, heart_rate_erased_through: '2026-10-31T00:00:00.000000Z' }))
    const { secret } = await makeToken(s.h)
    const answer = (await client(s.h, secret).tool('get_ride_samples', { rider: 'Anna', ride_id: LONG, bin_seconds: 30 })).structuredContent
    expect(answer.heart_rate_included).toBe(false)
    expect(answer.columns).not.toContain('heart_rate_bpm')
  })

  it('pages through a long ride and never returns more than 2,000 bins', async () => {
    const s = await setup()
    await ride(s.h, s.anna, LONG, 3 * 3600 + 600, { power: () => 150 })
    const { secret } = await makeToken(s.h)
    const ai = client(s.h, secret)
    const first = (await ai.tool('get_ride_samples', { rider: 'Anna', ride_id: LONG, bin_seconds: 5, limit: 2000 })).structuredContent
    expect(first.bins).toHaveLength(2000)
    expect(first.next_start_seconds).toBe(10_000)
    const rest = (await ai.tool('get_ride_samples', { rider: 'Anna', ride_id: LONG, bin_seconds: 5, limit: 2000, start_seconds: first.next_start_seconds })).structuredContent
    expect(rest.bins[0][0]).toBe(10_000)
    expect(rest.bins).toHaveLength(Math.ceil((11_400 - 10_000) / 5))
    expect(rest.next_start_seconds).toBeNull()
    const refused = await ai.tool('get_ride_samples', { rider: 'Anna', ride_id: LONG, limit: 5000 })
    expect(refused.isError).toBe(true)
  })

  it('refuses a bin length that is not 5, 15 or 30, a ride without samples, a deleted ride and another rider’s ride', async () => {
    const s = await setup()
    await ride(s.h, s.anna, LONG, 60, { power: () => 150 })
    await ride(s.h, s.ben, BENS, 60, { power: () => 150 })
    const { secret } = await makeToken(s.h)
    const ai = client(s.h, secret)
    expect((await ai.tool('get_ride_samples', { rider: 'Anna', ride_id: LONG, bin_seconds: 10 })).isError).toBe(true)
    // The ride from the household's set-up has no samples.
    const none = await ai.tool('get_ride_samples', { rider: 'Anna', ride_id: '00000000-0000-4000-8000-000000000001' })
    expect(none.isError).toBe(true)
    expect(none.content[0]!.text).toContain('no samples')
    expect((await ai.tool('get_ride_samples', { rider: 'Anna', ride_id: BENS })).isError).toBe(true)
    await s.h.as('DELETE', `/api/profiles/${s.anna}/rides/${LONG}`)
    expect((await ai.tool('get_ride_samples', { rider: 'Anna', ride_id: LONG })).isError).toBe(true)
  })

  it('is read-only: it writes nothing', async () => {
    const s = await setup()
    await ride(s.h, s.anna, LONG, 60, { power: () => 150 })
    const { secret } = await makeToken(s.h)
    const before = (s.h.db.prepare("SELECT value FROM counters WHERE name = 'seq'").get() as { value: number }).value
    await client(s.h, secret).tool('get_ride_samples', { rider: 'Anna', ride_id: LONG })
    expect((s.h.db.prepare("SELECT value FROM counters WHERE name = 'seq'").get() as { value: number }).value).toBe(before)
  })
})

describe('get_power_curve', () => {
  it('gives the best 5 s, 1, 5, 20 and 60 minutes of a ride', async () => {
    const s = await setup()
    await ride(s.h, s.anna, LONG, 3700, { power: shaped })
    const { secret } = await makeToken(s.h)
    const answer = (await client(s.h, secret).tool('get_power_curve', { rider: 'Anna', ride_id: LONG })).structuredContent
    expect(answer).toMatchObject({ ride_id: LONG, rides_read: 1, current_ftp_watts: 250 })
    expect(answer.best.map((best: { duration_seconds: number; watts: number }) => [best.duration_seconds, best.watts])).toEqual([
      [5, 800],
      [60, 400],
      [300, 400],
      // 5 minutes at 400 W and 15 at 200 W; the 60 minutes hold the burst, the 5 minutes and the rest at 200 W.
      [1200, 250],
      [3600, 218],
    ])
    expect(answer.best[0]).toMatchObject({ label: '5 s', window_start_seconds: 1000, ride_id: LONG, percent_of_current_ftp: 320 })
    expect(answer.best[2]).toMatchObject({ label: '5 min', window_start_seconds: 2000 })
  })

  it('gives null for a length longer than the ride', async () => {
    const s = await setup()
    await ride(s.h, s.anna, SHORT, 400, { power: () => 180 })
    const { secret } = await makeToken(s.h)
    const answer = (await client(s.h, secret).tool('get_power_curve', { rider: 'Anna', ride_id: SHORT })).structuredContent
    expect(answer.best.map((best: { watts: number | null }) => best.watts)).toEqual([180, 180, 180, null, null])
    expect(answer.best[4]).toMatchObject({ ride_id: null, ride_started_at: null, window_start_seconds: null })
  })

  it('takes the best across the rides in a range, names the ride each came from, and counts rides without samples', async () => {
    const s = await setup()
    await ride(s.h, s.anna, LONG, 3700, { power: shaped }, { started_at: '2026-11-05T09:00:00.000000Z' })
    await ride(s.h, s.anna, SHORT, 400, { power: () => 450 }, { started_at: '2026-11-06T09:00:00.000000Z' })
    const { secret } = await makeToken(s.h)
    const ai = client(s.h, secret)
    const all = (await ai.tool('get_power_curve', { rider: 'Anna', from: '2026-11-01', to: '2026-11-08' })).structuredContent
    // The two rides here and the household's own (one without samples, on 2026-11-07).
    expect(all).toMatchObject({ from: '2026-11-01', to: '2026-11-08', rides_read: 2, rides_without_samples: 1, more_rides_exist: false })
    const byLength = Object.fromEntries(all.best.map((best: { duration_seconds: number }) => [best.duration_seconds, best]))
    expect(byLength[5]).toMatchObject({ watts: 800, ride_id: LONG })
    expect(byLength[300]).toMatchObject({ watts: 450, ride_id: SHORT })
    expect(byLength[3600]).toMatchObject({ watts: 218, ride_id: LONG })
    // Only the days asked for.
    const later = (await ai.tool('get_power_curve', { rider: 'Anna', from: '2026-11-06', to: '2026-11-06' })).structuredContent
    expect(later.rides_read).toBe(1)
    expect(later.best[0]).toMatchObject({ watts: 450, ride_id: SHORT })
  })

  it('defaults to the last 90 days, and refuses a ride_id with days, backwards days and a span over a year', async () => {
    const s = await setup()
    await ride(s.h, s.anna, SHORT, 60, { power: () => 300 }, { started_at: '2026-11-06T09:00:00.000000Z' })
    await ride(s.h, s.anna, LONG, 60, { power: () => 900 }, { started_at: '2026-06-01T09:00:00.000000Z' })
    const { secret } = await makeToken(s.h)
    const ai = client(s.h, secret)
    const recent = (await ai.tool('get_power_curve', { rider: 'Anna' })).structuredContent
    expect(recent.best[0].watts).toBe(300)
    expect((await ai.tool('get_power_curve', { rider: 'Anna', ride_id: SHORT, from: '2026-11-01' })).isError).toBe(true)
    expect((await ai.tool('get_power_curve', { rider: 'Anna', from: '2026-11-08', to: '2026-11-01' })).isError).toBe(true)
    expect((await ai.tool('get_power_curve', { rider: 'Anna', from: '2024-01-01', to: '2026-11-01' })).isError).toBe(true)
    expect((await ai.tool('get_power_curve', { rider: 'Anna', ride_id: BENS })).isError).toBe(true)
  })

  it('never reaches another rider’s rides', async () => {
    const s = await setup()
    await ride(s.h, s.ben, BENS, 60, { power: () => 700 })
    const { secret } = await makeToken(s.h)
    const ai = client(s.h, secret)
    const annas = (await ai.tool('get_power_curve', { rider: 'Anna', from: '2026-11-01', to: '2026-11-08' })).structuredContent
    expect(annas.best[0].watts).toBeNull()
    expect((await ai.tool('get_power_curve', { rider: 'Ben', from: '2026-11-01', to: '2026-11-08' })).structuredContent.best[0].watts).toBe(700)
  })
})

describe('get_time_in_zones', () => {
  it('counts the seconds with power in each zone at the FTP stored on the ride', async () => {
    const s = await setup()
    // FTP 250: 200 W is 80% (Z3), 400 W is 160% and 800 W 320% (both Z7).
    await ride(s.h, s.anna, LONG, 3700, { power: shaped })
    const { secret } = await makeToken(s.h)
    const answer = (await client(s.h, secret).tool('get_time_in_zones', { rider: 'Anna', ride_id: LONG })).structuredContent
    expect(answer).toMatchObject({ ride_id: LONG, rides_counted: 1, rides_without_ftp: 0, seconds_with_power: 3700 })
    expect(answer.zones.map((zone: { seconds: number }) => zone.seconds)).toEqual([0, 0, 3395, 0, 0, 0, 305])
    expect(answer.zones[2]).toMatchObject({ zone: 3, name: 'Tempo', share_of_ftp: '76–90%', share: 0.918 })
    expect(answer.zones[6]).toMatchObject({ zone: 7, name: 'Neuromuscular', share: 0.082 })
    // One ride: no per-ride list.
    expect(answer.rides).toBeUndefined()
  })

  it('places each ride at its own FTP, not the current one, and sums a range with a line for each ride', async () => {
    const s = await setup()
    // The same 200 W is Z3 at FTP 250 and Z4 at FTP 195 (103%): a later FTP never moves it.
    await ride(s.h, s.anna, LONG, 100, { power: () => 200 }, { started_at: '2026-11-05T09:00:00.000000Z', ftp_watts: 250 })
    await ride(s.h, s.anna, SHORT, 60, { power: () => 200 }, { started_at: '2026-11-06T09:00:00.000000Z', ftp_watts: 195 })
    const { secret } = await makeToken(s.h)
    const answer = (await client(s.h, secret).tool('get_time_in_zones', { rider: 'Anna', from: '2026-11-05', to: '2026-11-06' })).structuredContent
    expect(answer.zones.map((zone: { seconds: number }) => zone.seconds)).toEqual([0, 0, 100, 60, 0, 0, 0])
    expect(answer.rides).toEqual([
      { ride_id: SHORT, started_at: '2026-11-06T09:00:00.000000Z', ftp_watts: 195, seconds: [0, 0, 0, 60, 0, 0, 0] },
      { ride_id: LONG, started_at: '2026-11-05T09:00:00.000000Z', ftp_watts: 250, seconds: [0, 0, 100, 0, 0, 0, 0] },
    ])
  })

  it('leaves out rides without samples and says so, and has no shares for a range with no power', async () => {
    const s = await setup()
    const { secret } = await makeToken(s.h)
    const answer = (await client(s.h, secret).tool('get_time_in_zones', { rider: 'Anna', from: '2026-11-01', to: '2026-11-08' })).structuredContent
    expect(answer).toMatchObject({ rides_counted: 0, rides_without_samples: 1, seconds_with_power: 0 })
    expect(answer.zones.every((zone: { share: number | null }) => zone.share === null)).toBe(true)
  })
})
