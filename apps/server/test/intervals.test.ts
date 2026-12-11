import { describe, expect, it, vi } from 'vitest'
import { signedInHarness } from './helpers'
import { OTHER_RIDE, RIDE, rideRow, samplesObject, sha } from './rideFixtures'

const KEY = 'abc12345key'
const WEIGHT = { id: '3f2a6c1e-8b4d-4c7a-9e51-0d2f6b7a8c91', date: '2026-10-01T07:00:00.000000Z', kilograms: 72.5 }

async function setup(options: { riders?: number } = {}) {
  const h = await signedInHarness()
  const rider = await h.rider('Anna')
  const second = options.riders === 2 ? await h.rider('Ben') : null
  const connect = (profile = rider, key = KEY) => h.as('PUT', `/api/intervals/profiles/${profile}/connection`, { api_key: key, time_zone: 'Europe/Berlin' })
  /** Stores a ride the way the browser does: samples first, then the row. */
  const ride = async (id = RIDE, overrides: Record<string, unknown> = {}, samples: Uint8Array | null = samplesObject(), profile = rider) => {
    if (samples !== null) {
      const stored = await h.call('PUT', `/api/profiles/${profile}/rides/${id}/samples`, { cookie: h.cookie, bytes: samples, headers: { 'x-content-sha256': sha(samples) } })
      expect(stored.status).toBe(200)
    }
    expect((await h.as('PUT', `/api/profiles/${profile}/rides/${id}`, rideRow(samples, overrides))).status).toBe(200)
  }
  const uploads = async (profile = rider) => (await h.as('GET', `/api/intervals/profiles/${profile}/uploads`)).body.uploads as { ride_id: string; state: string; activity_id: string | null; attempts: number; detail: string | null }[]
  const status = async (profile = rider) => (await h.as('GET', `/api/intervals/profiles/${profile}`)).body
  const wait = async (seconds: number) => {
    h.clock.advance(seconds * 1000)
    await h.intervalsService.tick()
  }
  const addFtp = (id: string, date: string, watts: number) => h.as('POST', `/api/profiles/${rider}/ftp-entries`, { id, entry_date: date, watts })
  const pushWeights = (weights: unknown[], base = 0) => h.as('PUT', `/api/profiles/${rider}/details`, { base_revision: base, weights })
  return { h, rider, second, connect, ride, uploads, status, wait, addFtp, pushWeights }
}

/** A rider connected at 10:00 with the clock then moved to 11:00, after the ride in the fixtures started. */
async function connected(options: { riders?: number } = {}) {
  const s = await setup(options)
  s.h.clock.now = new Date('2026-11-08T10:00:00.000Z')
  expect((await s.connect()).status).toBe(200)
  s.h.clock.now = new Date('2026-11-08T11:00:00.000Z')
  return s
}

describe('connecting with a rider’s own key', () => {
  it('starts out not connected', async () => {
    const { status } = await setup()
    expect(await status()).toEqual({ connected: false, athlete_name: null, connected_at: null, reconnect_needed: false })
  })

  it('checks the key at intervals.icu, shows the athlete’s name and never gives the key back', async () => {
    const { h, rider, connect, status } = await setup()
    const reply = await connect()
    expect(reply.status).toBe(200)
    expect(reply.body).toMatchObject({ connected: true, athlete_name: 'Ada Rider', reconnect_needed: false })
    const [asked] = h.intervals.requests
    expect(asked).toMatchObject({ method: 'GET', path: '/api/v1/athlete/0' })
    expect(asked!.headers.get('authorization')).toBe(`Basic ${Buffer.from(`API_KEY:${KEY}`).toString('base64')}`)
    expect(h.db.prepare('SELECT api_key FROM intervals_connection WHERE profile_id = ?').get(rider)).toEqual({ api_key: KEY })
    for (const answer of [reply, await h.as('GET', `/api/intervals/profiles/${rider}`), await h.as('GET', `/api/intervals/profiles/${rider}/uploads`), await h.as('GET', '/api/system'), await h.as('GET', '/api/profiles')]) {
      expect(JSON.stringify(answer.body)).not.toContain(KEY)
    }
    expect((await status()).connected).toBe(true)
  })

  it('stores nothing for a key intervals.icu does not accept', async () => {
    const { h, connect } = await setup()
    const reply = await connect(undefined, 'wrongkey123')
    expect(reply.status).toBe(400)
    expect(reply.body).toEqual({ error: { code: 'api_key_rejected' } })
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM intervals_connection').get()).toEqual({ n: 0 })
  })

  it.each([[''], ['has space in it'], ['short'], ['x'.repeat(65)]])('refuses %j before asking intervals.icu', async (key) => {
    const { h, connect } = await setup()
    const reply = await connect(undefined, key)
    expect(reply.body).toEqual({ error: { code: 'invalid_api_key' } })
    expect(h.intervals.requests).toHaveLength(0)
  })

  it('takes the key with a stray space around it', async () => {
    const { connect } = await setup()
    expect((await connect(undefined, ` ${KEY}\n`)).status).toBe(200)
  })

  it('says so, and stores nothing, when intervals.icu cannot be reached', async () => {
    const { h, connect } = await setup()
    h.intervals.unreachable = true
    const reply = await connect()
    expect(reply.status).toBe(503)
    expect(reply.body).toEqual({ error: { code: 'intervals_unavailable' } })
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM intervals_connection').get()).toEqual({ n: 0 })
  })

  it('keeps one athlete to one rider', async () => {
    const { h, second, connect } = await setup({ riders: 2 })
    expect((await connect()).status).toBe(200)
    const taken = await connect(second!)
    expect(taken.status).toBe(409)
    expect(taken.body).toEqual({ error: { code: 'athlete_taken' } })
    h.intervals.keys.set('another9876', { id: 'i1002', name: 'Ben Rider' })
    expect((await connect(second!, 'another9876')).body).toMatchObject({ athlete_name: 'Ben Rider' })
  })

  it('asks a connected rider to disconnect before connecting again', async () => {
    const { connect } = await setup()
    await connect()
    expect((await connect()).body).toEqual({ error: { code: 'disconnect_first' } })
  })

  it('deletes the key and the receipts on disconnect, and leaves the activity on intervals.icu', async () => {
    const s = await connected()
    await s.ride()
    await s.h.intervalsService.tick()
    expect((await s.uploads())[0]!.state).toBe('uploaded')
    const reply = await s.h.as('DELETE', `/api/intervals/profiles/${s.rider}/connection`)
    expect(reply.body).toMatchObject({ connected: false, reconnect_needed: false })
    expect(s.h.db.prepare('SELECT COUNT(*) AS n FROM intervals_connection').get()).toEqual({ n: 0 })
    expect(await s.uploads()).toEqual([])
    expect(s.h.intervals.activities.size).toBe(1)
  })
})

describe('uploading rides', () => {
  it('sends a ride finished after connecting once, as a FIT file named for it', async () => {
    const s = await connected()
    await s.ride()
    expect(await s.uploads()).toMatchObject([{ ride_id: RIDE, state: 'queued' }])
    await s.h.intervalsService.tick()
    const [sent] = s.h.intervals.to('POST', '/athlete/0/activities')
    expect(sent!.query.get('external_id')).toBe(`openhammy-${RIDE}`)
    expect(sent!.query.get('name')).toBe('Endurance 60')
    expect(sent!.query.get('device_name')).toBe('openHammy')
    expect(sent!.file!.length).toBeGreaterThan(100)
    expect(Buffer.from(sent!.file!.slice(8, 12)).toString()).toBe('.FIT')
    expect(await s.uploads()).toMatchObject([{ ride_id: RIDE, state: 'uploaded', activity_id: 'i5000', attempts: 0 }])
    await s.h.intervalsService.tick()
    expect(s.h.intervals.to('POST', '/athlete/0/activities')).toHaveLength(1)
  })

  it('leaves out a ride from before the connection, a simulated one, one with no samples and a deleted one', async () => {
    const s = await connected()
    await s.ride('11111111-1111-4111-8111-111111111111', { started_at: '2026-11-08T09:00:00.000000Z' })
    await s.ride('22222222-2222-4222-8222-222222222222', { source: 'simulated' })
    await s.ride('33333333-3333-4333-8333-333333333333', {}, null)
    expect(await s.uploads()).toEqual([])
    await s.ride()
    expect((await s.h.as('DELETE', `/api/profiles/${s.rider}/rides/${RIDE}`)).status).toBe(200)
    expect(await s.uploads()).toEqual([])
    await s.h.intervalsService.tick()
    expect(s.h.intervals.to('POST', '/athlete/0/activities')).toHaveLength(0)
  })

  it('uploads an older ride when the rider asks, and takes a second ask for a ride already there as it is', async () => {
    const s = await connected()
    await s.ride(OTHER_RIDE, { started_at: '2026-11-08T09:00:00.000000Z' })
    const asked = await s.h.as('POST', `/api/intervals/profiles/${s.rider}/rides/${OTHER_RIDE}/upload`, { time_zone: 'Europe/Berlin' })
    expect(asked.body.upload).toMatchObject({ ride_id: OTHER_RIDE, state: 'queued' })
    await s.h.intervalsService.tick()
    const again = await s.h.as('POST', `/api/intervals/profiles/${s.rider}/rides/${OTHER_RIDE}/upload`, {})
    expect(again.body.upload).toMatchObject({ state: 'uploaded', activity_id: 'i5000' })
    await s.h.intervalsService.tick()
    expect(s.h.intervals.to('POST', '/athlete/0/activities')).toHaveLength(1)
  })

  it('counts a file intervals.icu already has as uploaded, with the activity it answers with', async () => {
    const s = await connected()
    await s.ride()
    await s.h.intervalsService.tick()
    const first = (await s.uploads())[0]?.activity_id
    expect(first).toEqual(expect.any(String))
    s.h.db.prepare("DELETE FROM intervals_uploads").run()
    await s.h.as('POST', `/api/intervals/profiles/${s.rider}/rides/${RIDE}/upload`, {})
    await s.h.intervalsService.tick()
    expect(s.h.intervals.to('POST', '/athlete/0/activities')).toHaveLength(2)
    expect(await s.uploads()).toMatchObject([{ state: 'uploaded', activity_id: first }])
  })

  it('tries again after 15 seconds when intervals.icu fails, then 30', async () => {
    const s = await connected()
    s.h.intervals.failWith = 503
    await s.ride()
    await s.h.intervalsService.tick()
    expect(await s.uploads()).toMatchObject([{ state: 'queued', attempts: 1 }])
    await s.wait(14)
    expect(s.h.intervals.to('POST', '/athlete/0/activities')).toHaveLength(1)
    await s.wait(1)
    expect(await s.uploads()).toMatchObject([{ state: 'queued', attempts: 2 }])
    await s.wait(29)
    expect(s.h.intervals.to('POST', '/athlete/0/activities')).toHaveLength(2)
    s.h.intervals.failWith = null
    await s.wait(1)
    expect(await s.uploads()).toMatchObject([{ state: 'uploaded', activity_id: 'i5000', attempts: 0 }])
  })

  it('names itself to intervals.icu with a User-Agent, as every call must', async () => {
    const s = await connected()
    await s.ride()
    await s.h.intervalsService.tick()
    expect(s.h.intervals.requests.length).toBeGreaterThan(1)
    for (const request of s.h.intervals.requests) expect(request.headers.get('user-agent')).toMatch(/^openHammy\/\d+\.\d+\.\d+/u)
  })

  it('waits out a Retry-After longer than its own wait when intervals.icu says 429, and its own wait when that is longer', async () => {
    const s = await connected()
    s.h.intervals.failWith = 429
    s.h.intervals.retryAfter = 120
    await s.ride()
    await s.h.intervalsService.tick()
    expect(await s.uploads()).toMatchObject([{ state: 'queued', attempts: 1 }])
    await s.wait(119)
    expect(s.h.intervals.to('POST', '/athlete/0/activities')).toHaveLength(1)
    s.h.intervals.retryAfter = 5
    await s.wait(1)
    expect(s.h.intervals.to('POST', '/athlete/0/activities')).toHaveLength(2)
    await s.wait(29)
    expect(s.h.intervals.to('POST', '/athlete/0/activities')).toHaveLength(2)
    await s.wait(1)
    expect(s.h.intervals.to('POST', '/athlete/0/activities')).toHaveLength(3)
  })

  it('keeps the ride when the network is down', async () => {
    const s = await connected()
    s.h.intervals.unreachable = true
    await s.ride()
    await s.h.intervalsService.tick()
    expect(await s.uploads()).toMatchObject([{ state: 'queued', attempts: 1 }])
  })

  it('shows intervals.icu’s words when it refuses the file, and sends it afresh on Retry', async () => {
    const s = await connected()
    s.h.intervals.rejectNextUpload = { status: 422, message: 'Unsupported file' }
    await s.ride()
    await s.h.intervalsService.tick()
    expect(await s.uploads()).toMatchObject([{ state: 'failed', detail: 'Unsupported file' }])
    await s.wait(3600)
    expect(s.h.intervals.to('POST', '/athlete/0/activities')).toHaveLength(1)
    const retried = await s.h.as('POST', `/api/intervals/profiles/${s.rider}/rides/${RIDE}/upload`, {})
    expect(retried.body.upload).toMatchObject({ state: 'queued', attempts: 0, detail: null })
    await s.h.intervalsService.tick()
    expect(await s.uploads()).toMatchObject([{ state: 'uploaded' }])
  })

  it('holds waiting rides when intervals.icu stops accepting the key, and sends them after a new connection', async () => {
    const s = await connected()
    await s.ride()
    s.h.intervals.revoke(KEY)
    await s.h.intervalsService.tick()
    expect(await s.status()).toMatchObject({ connected: false, reconnect_needed: true })
    expect(await s.uploads()).toMatchObject([{ ride_id: RIDE, state: 'reconnect' }])
    expect((await s.h.as('POST', `/api/intervals/profiles/${s.rider}/rides/${RIDE}/upload`, {})).body).toEqual({ error: { code: 'reconnect_required' } })
    s.h.intervals.keys.set('freshkey1234', { id: 'i1001', name: 'Ada Rider' })
    expect((await s.connect(s.rider, 'freshkey1234')).body).toMatchObject({ connected: true, reconnect_needed: false })
    await s.h.intervalsService.tick()
    expect(await s.uploads()).toMatchObject([{ ride_id: RIDE, state: 'uploaded' }])
  })

  it('treats a 403 as a refused key too, and keeps asking for a reconnect', async () => {
    const s = await connected()
    await s.ride()
    s.h.intervals.failWith = 403
    await s.h.intervalsService.tick()
    expect(await s.status()).toMatchObject({ connected: false, reconnect_needed: true })
    expect(await s.uploads()).toMatchObject([{ state: 'reconnect' }])
  })

  it('says not_connected to a rider who never connected', async () => {
    const s = await setup()
    await s.ride()
    const reply = await s.h.as('POST', `/api/intervals/profiles/${s.rider}/rides/${RIDE}/upload`, {})
    expect(reply.status).toBe(409)
    expect(reply.body).toEqual({ error: { code: 'not_connected' } })
  })

  it('refuses a ride with no samples and a ride that is not there', async () => {
    const s = await connected()
    await s.ride('33333333-3333-4333-8333-333333333333', {}, null)
    expect((await s.h.as('POST', `/api/intervals/profiles/${s.rider}/rides/33333333-3333-4333-8333-333333333333/upload`, {})).body).toEqual({ error: { code: 'ride_has_no_samples' } })
    expect((await s.h.as('POST', `/api/intervals/profiles/${s.rider}/rides/${OTHER_RIDE}/upload`, {})).status).toBe(404)
  })

  it('does not let one rider read or upload another rider’s rides', async () => {
    const s = await connected({ riders: 2 })
    await s.ride()
    s.h.intervals.keys.set('another9876', { id: 'i1002', name: 'Ben Rider' })
    await s.connect(s.second!, 'another9876')
    expect(await s.uploads(s.second!)).toEqual([])
    expect((await s.h.as('POST', `/api/intervals/profiles/${s.second}/rides/${RIDE}/upload`, {})).status).toBe(404)
  })
})

describe('sending FTP and weight', () => {
  const sportSettings = (s: Awaited<ReturnType<typeof setup>>) => s.h.intervals.to('PUT', '/athlete/0/sport-settings/Ride')
  const wellness = (s: Awaited<ReturnType<typeof setup>>) => s.h.intervals.requests.filter((request) => request.method === 'PUT' && request.path.includes('/wellness/'))

  it('sends the indoor FTP and the weight in effect when a rider connects', async () => {
    const s = await setup()
    s.h.clock.now = new Date('2026-11-08T10:00:00.000Z')
    await s.addFtp('e1', '2026-10-01T07:00:00Z', 250)
    await s.addFtp('e2', '2026-09-01T07:00:00Z', 230)
    await s.pushWeights([WEIGHT])
    await s.connect()
    await s.h.intervalsService.tick()
    expect(sportSettings(s)).toHaveLength(1)
    expect(sportSettings(s)[0]!.json).toEqual({ indoor_ftp: 250 })
    expect(sportSettings(s)[0]!.query.get('recalcHrZones')).toBe('false')
    expect(wellness(s)).toHaveLength(1)
    expect(wellness(s)[0]!.path).toBe('/api/v1/athlete/0/wellness/2026-10-01')
    expect(wellness(s)[0]!.json).toEqual({ weight: 72.5 })
  })

  it('sends again only what changed, and nothing when nothing did', async () => {
    const s = await setup()
    s.h.clock.now = new Date('2026-11-08T10:00:00.000Z')
    await s.addFtp('e1', '2026-10-01T07:00:00Z', 250)
    await s.pushWeights([WEIGHT])
    await s.connect()
    await s.h.intervalsService.tick()
    s.h.clock.advance(60_000)
    await s.h.intervalsService.tick()
    expect(sportSettings(s)).toHaveLength(1)
    await s.addFtp('e3', '2026-11-08T10:00:30Z', 262)
    await s.h.intervalsService.tick()
    expect(sportSettings(s).map((request) => request.json)).toEqual([{ indoor_ftp: 250 }, { indoor_ftp: 262 }])
    expect(wellness(s)).toHaveLength(1)
    await s.pushWeights([WEIGHT, { id: '4a3b7d2f-9c5e-4d8b-8f62-1e3a7c8b9da2', date: '2026-11-08T08:00:00.000000Z', kilograms: 71.9 }], 1)
    await s.h.intervalsService.tick()
    expect(sportSettings(s)).toHaveLength(2)
    expect(wellness(s).map((request) => [request.path.slice(-10), request.json])).toEqual([
      ['2026-10-01', { weight: 72.5 }],
      ['2026-11-08', { weight: 71.9 }],
    ])
  })

  it('sends nothing for an FTP or weight the rider has not entered, and not an FTP dated in the future', async () => {
    const s = await setup()
    s.h.clock.now = new Date('2026-11-08T10:00:00.000Z')
    await s.addFtp('e1', '2026-12-01T07:00:00Z', 300)
    await s.connect()
    await s.h.intervalsService.tick()
    expect(sportSettings(s)).toHaveLength(0)
    expect(wellness(s)).toHaveLength(0)
  })

  it('tries again later when intervals.icu fails, and does not lose the value', async () => {
    const s = await setup()
    s.h.clock.now = new Date('2026-11-08T10:00:00.000Z')
    await s.addFtp('e1', '2026-10-01T07:00:00Z', 250)
    await s.connect()
    s.h.intervals.failWith = 500
    await s.h.intervalsService.tick()
    expect(sportSettings(s)).toHaveLength(1)
    s.h.intervals.failWith = null
    await s.wait(15)
    expect(sportSettings(s)).toHaveLength(2)
    await s.wait(3600)
    expect(sportSettings(s)).toHaveLength(2)
  })

  it('drops the connection and asks for a reconnect when the key is refused with no ride waiting, until the rider connects or disconnects', async () => {
    const s = await setup()
    s.h.clock.now = new Date('2026-11-08T10:00:00.000Z')
    await s.connect()
    await s.h.intervalsService.tick()
    s.h.intervals.revoke(KEY)
    await s.addFtp('e1', '2026-10-01T07:00:00Z', 250)
    await s.h.intervalsService.tick()
    expect(await s.status()).toEqual({ connected: false, athlete_name: null, connected_at: null, reconnect_needed: true })
    s.h.intervals.keys.set('freshkey1234', { id: 'i1001', name: 'Ada Rider' })
    expect((await s.connect(s.rider, 'freshkey1234')).body).toMatchObject({ connected: true, reconnect_needed: false })
    s.h.intervals.revoke('freshkey1234')
    await s.addFtp('e2', '2026-10-02T07:00:00Z', 255)
    await s.h.intervalsService.tick()
    expect((await s.status()).reconnect_needed).toBe(true)
    expect((await s.h.as('DELETE', `/api/intervals/profiles/${s.rider}/connection`)).status).toBeLessThan(300)
    expect((await s.status()).reconnect_needed).toBe(false)
  })

  it('holds a ride saved after the key was refused, and sends it once when the rider connects again', async () => {
    const s = await connected()
    await s.h.intervalsService.tick()
    s.h.intervals.revoke(KEY)
    await s.addFtp('e1', '2026-10-01T07:00:00Z', 250)
    await s.h.intervalsService.tick()
    expect((await s.status()).reconnect_needed).toBe(true)
    await s.ride()
    expect(await s.uploads()).toMatchObject([{ ride_id: RIDE, state: 'reconnect' }])
    s.h.intervals.keys.set('freshkey1234', { id: 'i1001', name: 'Ada Rider' })
    expect((await s.connect(s.rider, 'freshkey1234')).status).toBe(200)
    await s.h.intervalsService.tick()
    expect(await s.uploads()).toMatchObject([{ ride_id: RIDE, state: 'uploaded' }])
    expect(s.h.intervals.to('POST', '/athlete/0/activities')).toHaveLength(1)
  })

  it('waits out a Retry-After on a 429 before sending the FTP again', async () => {
    const s = await setup()
    s.h.clock.now = new Date('2026-11-08T10:00:00.000Z')
    await s.addFtp('e1', '2026-10-01T07:00:00Z', 250)
    await s.connect()
    s.h.intervals.failWith = 429
    s.h.intervals.retryAfter = 600
    await s.h.intervalsService.tick()
    s.h.intervals.failWith = null
    await s.wait(599)
    expect(sportSettings(s)).toHaveLength(1)
    await s.wait(1)
    expect(sportSettings(s)).toHaveLength(2)
  })

  it('sends an FTP entered while an earlier send was in flight, not only the one it was sending', async () => {
    const s = await setup()
    s.h.clock.now = new Date('2026-11-08T10:00:00.000Z')
    await s.addFtp('e1', '2026-10-01T07:00:00Z', 250)
    s.h.intervals.duringFtpWrite = async () => {
      s.h.intervals.duringFtpWrite = null
      await s.addFtp('e2', '2026-11-08T09:59:00Z', 262)
    }
    await s.connect()
    await s.h.intervalsService.tick()
    expect(sportSettings(s).map((request) => request.json)).toEqual([{ indoor_ftp: 250 }])
    await s.h.intervalsService.tick()
    expect(sportSettings(s).map((request) => request.json)).toEqual([{ indoor_ftp: 250 }, { indoor_ftp: 262 }])
    await s.wait(3600)
    expect(sportSettings(s)).toHaveLength(2)
  })

  it('puts the weight on the day it was entered where the rider is, not on its UTC day', async () => {
    const s = await setup()
    s.h.clock.now = new Date('2026-11-08T10:00:00.000Z')
    // 23:30 UTC on 7 November is 00:30 on 8 November in Berlin, the time zone the rider connected with.
    await s.pushWeights([{ ...WEIGHT, date: '2026-11-07T23:30:00.000000Z' }])
    await s.connect()
    await s.h.intervalsService.tick()
    expect(wellness(s).map((request) => request.path.slice(-10))).toEqual(['2026-11-08'])
  })

  it('logs which value intervals.icu refused and does not send it again until it changes', async () => {
    const s = await setup()
    s.h.clock.now = new Date('2026-11-08T10:00:00.000Z')
    await s.addFtp('e1', '2026-10-01T07:00:00Z', 250)
    s.h.intervals.refuseBodyWith = 422
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      await s.connect()
      await s.h.intervalsService.tick()
      await s.wait(3600)
      expect(sportSettings(s)).toHaveLength(1)
      expect(logged.mock.calls).toEqual([['openHammy: intervals.icu refused the indoor FTP with status 422']])
    } finally {
      logged.mockRestore()
    }
  })
})
