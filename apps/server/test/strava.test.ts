import { describe, expect, it } from 'vitest'
import { signedInHarness } from './helpers'
import { OTHER_RIDE, RIDE, rideRow, samplesObject, sha } from './rideFixtures'

/** A walk through a FIT file: does any record message have a heart rate field (field 3)? */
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
      at += 2 // reserved, architecture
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

/** The global message numbers of a FIT file in order, and the software version its file_creator message (49) carries. */
function fitMessages(bytes: Uint8Array): { globals: number[]; creator: number | undefined } {
  const definitions = new Map<number, { global: number; fields: { number: number; size: number }[] }>()
  const globals: number[] = []
  let creator: number | undefined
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
      definitions.set(local, { global, fields: Array.from({ length: count }, (_, index) => ({ number: bytes[at + index * 3]!, size: bytes[at + index * 3 + 1]! })) })
      at += count * 3
    } else {
      const definition = definitions.get(local)!
      globals.push(definition.global)
      if (definition.global === 49) creator = bytes[at]! | (bytes[at + 1]! << 8)
      at += definition.fields.reduce((total, field) => total + field.size, 0)
    }
  }
  return { globals, creator }
}

async function setup(options: { riders?: number } = {}) {
  const h = await signedInHarness()
  const rider = await h.rider('Anna')
  const second = options.riders === 2 ? await h.rider('Ben') : null
  const app = { client_id: h.strava.clientId, client_secret: h.strava.clientSecret }
  const saveApp = () => h.as('PUT', '/api/strava/app', app)
  /** Signs the rider in at the stand-in Strava and follows the browser back to the server. */
  const connect = async (profile = rider, cookie = h.cookie) => {
    const started = await h.as('POST', `/api/strava/profiles/${profile}/authorize`, { time_zone: 'Europe/Berlin' })
    expect(started.status).toBe(200)
    const sent = await h.strava.handle(new Request(started.body.url))
    const back = new URL(sent.headers.get('location')!)
    return h.call('GET', back.pathname + back.search, { cookie })
  }
  /** Stores a ride the way the browser does: samples first, then the row. */
  const ride = async (id = RIDE, overrides: Record<string, unknown> = {}, samples: Uint8Array | null = samplesObject(), profile = rider) => {
    if (samples !== null) {
      const stored = await h.call('PUT', `/api/profiles/${profile}/rides/${id}/samples`, { cookie: h.cookie, bytes: samples, headers: { 'x-content-sha256': sha(samples) } })
      expect(stored.status).toBe(200)
    }
    const row = await h.as('PUT', `/api/profiles/${profile}/rides/${id}`, rideRow(samples, overrides))
    expect(row.status).toBe(200)
    return samples
  }
  const uploads = async (profile = rider) => (await h.as('GET', `/api/strava/profiles/${profile}/uploads`)).body.uploads as { ride_id: string; state: string; activity_id: number | null; attempts: number; detail: string | null; next_attempt_at: string | null }[]
  const status = async (profile = rider) => (await h.as('GET', `/api/strava/profiles/${profile}`)).body
  /** Advances the clock and lets the queue work. */
  const wait = async (seconds: number) => {
    h.clock.advance(seconds * 1000)
    await h.stravaService.tick()
  }
  return { h, rider, second, app, saveApp, connect, ride, uploads, status, wait }
}

type Setup = Awaited<ReturnType<typeof setup>>

/** A household with the app saved and the rider connected, the clock a little before a ride starts. */
async function connected(options: { riders?: number } = {}): Promise<Setup> {
  const s = await setup(options)
  s.h.clock.now = new Date('2026-11-08T10:00:00.000Z')
  await s.saveApp()
  expect((await s.connect()).status).toBe(303)
  s.h.clock.now = new Date('2026-11-08T11:00:00.000Z')
  return s
}

describe('the household’s Strava app', () => {
  it('starts out not set up, and says which domain Strava has to be told', async () => {
    const { h } = await setup()
    const reply = await h.as('GET', '/api/strava/app')
    expect(reply.body).toEqual({ configured: false, client_id: null, callback_domain: 'openhammy.test', redirect_uri: 'http://openhammy.test/strava/callback' })
  })

  it('saves the client id and secret and never gives the secret back', async () => {
    const { h, app, saveApp } = await setup()
    const saved = await saveApp()
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({ configured: true, client_id: app.client_id })
    for (const reply of [saved, await h.as('GET', '/api/strava/app'), await h.as('GET', '/api/system')]) expect(JSON.stringify(reply.body)).not.toContain(app.client_secret)
    expect(JSON.stringify((await h.as('GET', '/api/profiles')).body)).not.toContain(app.client_secret)
  })

  it('takes the client id and secret with a stray space around them', async () => {
    const { h } = await setup()
    const saved = await h.as('PUT', '/api/strava/app', { client_id: ' 123456 ', client_secret: ` ${'a'.repeat(40)}\n` })
    expect(saved.status).toBe(200)
    expect(saved.body.client_id).toBe('123456')
  })

  it.each([
    [{ client_id: 'abc', client_secret: 'a'.repeat(40) }, 'invalid_client_id'],
    [{ client_id: '', client_secret: 'a'.repeat(40) }, 'invalid_client_id'],
    [{ client_id: '123456', client_secret: 'too short' }, 'invalid_client_secret'],
    [{ client_id: '123456' }, 'invalid_client_secret'],
  ])('refuses %j', async (body, code) => {
    const { h } = await setup()
    const reply = await h.as('PUT', '/api/strava/app', body)
    expect(reply.status).toBe(400)
    expect(reply.body).toEqual({ error: { code } })
  })

  it('names the public address when OPENHAMMY_ORIGIN says what it is behind a proxy', async () => {
    const h = await signedInHarness({ config: { allowedOrigins: ['https://openhammy.tail1234.ts.net'] } })
    expect((await h.as('GET', '/api/strava/app')).body).toMatchObject({ callback_domain: 'openhammy.tail1234.ts.net', redirect_uri: 'https://openhammy.tail1234.ts.net/strava/callback' })
  })

  it('removes the id and secret again when no rider is connected', async () => {
    const { h, saveApp } = await setup()
    await saveApp()
    const removed = await h.as('DELETE', '/api/strava/app')
    expect(removed.body).toMatchObject({ configured: false, client_id: null })
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key LIKE 'strava%'").get()).toEqual({ n: 0 })
  })

  it('keeps the app while a rider is connected: only the secret may change, and removing it waits for the disconnect', async () => {
    const s = await connected()
    expect((await s.h.as('PUT', '/api/strava/app', { client_id: '654321', client_secret: s.app.client_secret })).body).toEqual({ error: { code: 'riders_connected' } })
    expect((await s.h.as('DELETE', '/api/strava/app')).body).toEqual({ error: { code: 'riders_connected' } })
    expect((await s.h.as('PUT', '/api/strava/app', { client_id: s.app.client_id, client_secret: 'b'.repeat(40) })).status).toBe(200)
  })

  it('is for a signed-in household only, and writes need the household’s own page', async () => {
    const { h } = await setup()
    expect((await h.call('GET', '/api/strava/app')).status).toBe(401)
    expect((await h.call('PUT', '/api/strava/app', { cookie: h.cookie, bare: true, body: { client_id: '123456', client_secret: 'a'.repeat(40) } })).status).toBe(403)
  })
})

describe('connecting a rider', () => {
  it('asks for the app to be set up first', async () => {
    const { h, rider } = await setup()
    const reply = await h.as('POST', `/api/strava/profiles/${rider}/authorize`, {})
    expect(reply.status).toBe(409)
    expect(reply.body).toEqual({ error: { code: 'strava_not_set_up' } })
  })

  it('sends the browser to Strava for the upload permission only, with a random state, and back to this server', async () => {
    const { h, rider, app, saveApp } = await setup()
    await saveApp()
    const first = new URL((await h.as('POST', `/api/strava/profiles/${rider}/authorize`, {})).body.url)
    const second = new URL((await h.as('POST', `/api/strava/profiles/${rider}/authorize`, {})).body.url)
    expect(`${first.origin}${first.pathname}`).toBe('https://strava.test/oauth/authorize')
    expect(Object.fromEntries(first.searchParams)).toMatchObject({ client_id: app.client_id, redirect_uri: 'http://openhammy.test/strava/callback', response_type: 'code', scope: 'activity:write' })
    expect(first.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{32}$/u)
    expect(first.searchParams.get('state')).not.toBe(second.searchParams.get('state'))
    // The client secret never goes to the browser; the state is kept only as a hash.
    expect(first.toString()).not.toContain(app.client_secret)
    expect(JSON.stringify(h.db.prepare('SELECT * FROM strava_oauth_states').all())).not.toContain(first.searchParams.get('state')!)
  })

  it('connects the rider: the code is traded for tokens by the server, and the browser is sent on to the app', async () => {
    const { h, rider, saveApp, connect, status } = await setup()
    await saveApp()
    const back = await connect()
    expect(back.status).toBe(303)
    expect(back.headers.get('location')).toBe('/profile/strava?strava=connected')
    expect(back.headers.get('cache-control')).toBe('no-store')
    expect(await status()).toEqual({ configured: true, connected: true, athlete_name: 'Ada Rider', connected_at: '2026-11-08T10:00:00.000000Z', reconnect_needed: false, others_connected: 0 })
    const token = h.strava.to('/oauth/token')
    expect(token).toHaveLength(1)
    expect(token[0]!.fields).toMatchObject({ grant_type: 'authorization_code', client_id: h.strava.clientId, client_secret: h.strava.clientSecret })
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM strava_connection WHERE profile_id = ?').get(rider)).toEqual({ n: 1 })
  })

  it('never lets a token or the secret out to the browser', async () => {
    const { h, rider, saveApp, connect } = await setup()
    await saveApp()
    await connect()
    const { access_token: access, refresh_token: refresh } = h.db.prepare('SELECT access_token, refresh_token FROM strava_connection').get() as { access_token: string; refresh_token: string }
    const everything = [
      ...(await Promise.all(
        [`/api/strava/app`, `/api/strava/profiles/${rider}`, `/api/strava/profiles/${rider}/uploads`, '/api/profiles', `/api/profiles/${rider}/changes?after=0`, '/api/system'].map((path) => h.as('GET', path)),
      )),
    ]
    for (const reply of everything) {
      const text = JSON.stringify(reply.body) + JSON.stringify([...reply.headers])
      for (const secret of [access, refresh, h.strava.clientSecret]) expect(text).not.toContain(secret)
    }
  })

  it('takes a state once, and only from the browser session that started it', async () => {
    const { h, rider, saveApp } = await setup()
    await saveApp()
    const url = new URL((await h.as('POST', `/api/strava/profiles/${rider}/authorize`, {})).body.url)
    const code = (await h.strava.handle(new Request(url))).headers.get('location')!
    const callback = new URL(code)
    const elsewhere = await h.signIn('198.51.100.8')
    const stolen = await h.call('GET', callback.pathname + callback.search, { cookie: elsewhere })
    expect(stolen.headers.get('location')).toBe('/profile/strava?strava=expired')
    // The state was spent by that try, so even the right browser can't use it now.
    const late = await h.call('GET', callback.pathname + callback.search, { cookie: h.cookie })
    expect(late.headers.get('location')).toBe('/profile/strava?strava=expired')
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM strava_connection').get()).toEqual({ n: 0 })
    expect(h.strava.to('/oauth/token')).toHaveLength(0)
  })

  it('refuses a state that took longer than ten minutes, and one that was never made', async () => {
    const { h, rider, saveApp } = await setup()
    await saveApp()
    const url = new URL((await h.as('POST', `/api/strava/profiles/${rider}/authorize`, {})).body.url)
    const callback = new URL((await h.strava.handle(new Request(url))).headers.get('location')!)
    h.clock.advance(11 * 60_000)
    expect((await h.call('GET', callback.pathname + callback.search, { cookie: h.cookie })).headers.get('location')).toBe('/profile/strava?strava=expired')
    expect((await h.call('GET', '/strava/callback?state=made-up&code=x&scope=activity:write', { cookie: h.cookie })).headers.get('location')).toBe('/profile/strava?strava=expired')
    expect((await h.call('GET', '/strava/callback', { cookie: h.cookie })).headers.get('location')).toBe('/profile/strava?strava=expired')
  })

  it('sends a browser that is not signed in to the start of the app', async () => {
    const { h } = await setup()
    const reply = await h.call('GET', '/strava/callback?state=x&code=y&scope=activity:write')
    expect(reply.status).toBe(303)
    expect(reply.headers.get('location')).toBe('/')
  })

  it('leaves nothing connected when the athlete says no', async () => {
    const { h, saveApp, connect, status } = await setup()
    await saveApp()
    h.strava.approve = false
    expect((await connect()).headers.get('location')).toBe('/profile/strava?strava=denied')
    expect((await status()).connected).toBe(false)
    expect(h.strava.to('/oauth/token')).toHaveLength(0)
  })

  it('takes the authorization back at once when the athlete left the upload permission off', async () => {
    const { h, saveApp, connect, status } = await setup()
    await saveApp()
    h.strava.grantedScope = 'read'
    expect((await connect()).headers.get('location')).toBe('/profile/strava?strava=scope')
    expect((await status()).connected).toBe(false)
    expect(h.strava.to('/oauth/revoke')).toHaveLength(1)
  })

  it('reports a Strava that refuses the app’s credentials', async () => {
    const { h, connect, status } = await setup()
    await h.as('PUT', '/api/strava/app', { client_id: h.strava.clientId, client_secret: 'c'.repeat(40) })
    expect((await connect()).headers.get('location')).toBe('/profile/strava?strava=rejected')
    expect((await status()).connected).toBe(false)
  })

  it('reports a Strava that can’t be reached', async () => {
    const { h, rider, saveApp } = await setup()
    await saveApp()
    const started = await h.as('POST', `/api/strava/profiles/${rider}/authorize`, {})
    const callback = new URL((await h.strava.handle(new Request(started.body.url))).headers.get('location')!)
    h.strava.failWith = 503
    expect((await h.call('GET', callback.pathname + callback.search, { cookie: h.cookie })).headers.get('location')).toBe('/profile/strava?strava=unavailable')
  })

  it('does not connect a rider twice, and does not let one Strava athlete be two riders', async () => {
    const s = await connected({ riders: 2 })
    expect((await s.h.as('POST', `/api/strava/profiles/${s.rider}/authorize`, {})).body).toEqual({ error: { code: 'disconnect_first' } })
    const second = await s.connect(s.second!)
    expect(second.headers.get('location')).toBe('/profile/strava?strava=taken')
    // The first rider is untouched: nothing was revoked.
    expect(s.h.strava.to('/oauth/revoke')).toHaveLength(0)
    expect((await s.status()).connected).toBe(true)
    expect((await s.status(s.second!)).connected).toBe(false)
  })

  it('counts the riders already connected, which is when the app’s capacity matters', async () => {
    const s = await connected({ riders: 2 })
    expect((await s.status(s.second!)).others_connected).toBe(1)
    expect((await s.status()).others_connected).toBe(0)
  })

  it('answers for a rider this household doesn’t have with a 404', async () => {
    const { h } = await setup()
    expect((await h.as('GET', '/api/strava/profiles/nobody')).status).toBe(404)
  })
})

describe('uploading a ride', () => {
  it('sends a ride ridden after connecting by itself, as a trainer ride from a FIT file, and then asks Strava whether it is done', async () => {
    const s = await connected()
    await s.ride()
    expect(await s.uploads()).toMatchObject([{ ride_id: RIDE, state: 'queued', attempts: 0 }])

    await s.h.stravaService.tick()
    const posts = s.h.strava.to('/api/v3/uploads')
    expect(posts).toHaveLength(1)
    expect(posts[0]!.fields).toMatchObject({ data_type: 'fit', trainer: '1', name: 'Endurance 60', external_id: `openhammy-${RIDE}.fit` })
    expect(posts[0]!.headers.get('authorization')).toBe(`Bearer ${(s.h.db.prepare('SELECT access_token FROM strava_connection').get() as { access_token: string }).access_token}`)
    const file = posts[0]!.file!
    expect(new TextDecoder().decode(file.slice(8, 12))).toBe('.FIT')
    // The file names openHammy as its source: the product name and this build's version as the file's creator (0.0.0 here, so 0).
    expect(new TextDecoder().decode(file)).toContain('openHammy')
    expect(fitMessages(file)).toMatchObject({ globals: expect.arrayContaining([0, 23, 49]), creator: 0 })
    expect(await s.uploads()).toMatchObject([{ state: 'processing', activity_id: null }])

    // Not due yet: nothing is asked.
    await s.wait(5)
    expect(s.h.strava.requests.filter((request) => request.method === 'GET' && request.path.startsWith('/api/v3/uploads/'))).toHaveLength(0)
    await s.wait(5)
    expect(await s.uploads()).toMatchObject([{ state: 'uploaded', activity_id: 5000, attempts: 0, next_attempt_at: null }])
    // Done is done: no further calls, however long it waits.
    const calls = s.h.strava.requests.length
    await s.wait(3600)
    expect(s.h.strava.requests).toHaveLength(calls)
  })

  it('puts the rider’s local time in the file, from the time zone their browser gave', async () => {
    const s = await connected()
    await s.ride()
    await s.h.stravaService.tick()
    const zone = (s.h.db.prepare('SELECT time_zone FROM strava_connection').get() as { time_zone: string }).time_zone
    expect(zone).toBe('Europe/Berlin')
    expect(s.h.strava.files).toHaveLength(1)
  })

  it('leaves a ride from before the rider connected for their own Upload to Strava', async () => {
    const s = await setup()
    await s.saveApp()
    s.h.clock.now = new Date('2026-11-08T10:00:00.000Z')
    await s.connect()
    await s.ride(RIDE, { started_at: '2026-11-08T09:59:59.000000Z' })
    expect(await s.uploads()).toEqual([])

    const asked = await s.h.as('POST', `/api/strava/profiles/${s.rider}/rides/${RIDE}/upload`, {})
    expect(asked.status).toBe(200)
    expect(asked.body.upload).toMatchObject({ ride_id: RIDE, state: 'queued' })
    await s.h.stravaService.tick()
    expect(s.h.strava.to('/api/v3/uploads')).toHaveLength(1)
  })

  it('does not send a simulated ride on its own', async () => {
    const s = await connected()
    await s.ride(RIDE, { source: 'simulated' })
    expect(await s.uploads()).toEqual([])
  })

  it('does not send anything while no rider is connected', async () => {
    const s = await setup()
    await s.saveApp()
    await s.ride()
    expect(await s.uploads()).toEqual([])
    expect((await s.h.as('POST', `/api/strava/profiles/${s.rider}/rides/${RIDE}/upload`, {})).body).toEqual({ error: { code: 'not_connected' } })
  })

  it('refuses to upload a ride that isn’t there, or has no samples', async () => {
    const s = await connected()
    expect((await s.h.as('POST', `/api/strava/profiles/${s.rider}/rides/${OTHER_RIDE}/upload`, {})).body).toEqual({ error: { code: 'ride_not_found' } })
    await s.ride(OTHER_RIDE, {}, null)
    expect(await s.uploads()).toEqual([])
    expect((await s.h.as('POST', `/api/strava/profiles/${s.rider}/rides/${OTHER_RIDE}/upload`, {})).body).toEqual({ error: { code: 'ride_has_no_samples' } })
  })

  it('does not send the same ride twice when it is stored again or asked for again', async () => {
    const s = await connected()
    await s.ride()
    await s.ride()
    await s.h.stravaService.tick()
    await s.wait(10)
    await s.h.as('POST', `/api/strava/profiles/${s.rider}/rides/${RIDE}/upload`, {})
    await s.h.stravaService.tick()
    expect(s.h.strava.to('/api/v3/uploads')).toHaveLength(1)
    expect(await s.uploads()).toMatchObject([{ state: 'uploaded' }])
  })

  it('counts Strava’s duplicate answer as done, and links the activity it names', async () => {
    const s = await connected()
    await s.ride()
    await s.h.stravaService.tick()
    // The upload went through, but this server lost its record of it (a restored backup, say).
    s.h.db.prepare('DELETE FROM strava_uploads').run()
    await s.h.as('POST', `/api/strava/profiles/${s.rider}/rides/${RIDE}/upload`, {})
    await s.h.stravaService.tick()
    expect(s.h.strava.to('/api/v3/uploads')).toHaveLength(2)
    expect(await s.uploads()).toMatchObject([{ state: 'uploaded', activity_id: 777, attempts: 0 }])
  })

  it('tries again after 15 seconds, then 30, 60, and so on up to an hour, when Strava can’t be reached', async () => {
    const s = await connected()
    await s.ride()
    s.h.strava.failWith = 503
    // Refresh isn't needed yet, so the first failing call is the upload itself.
    const waits: number[] = []
    for (let attempt = 1; attempt <= 11; attempt += 1) {
      await s.h.stravaService.tick()
      const [upload] = await s.uploads()
      expect(upload).toMatchObject({ state: 'queued', attempts: attempt })
      const delay = (Date.parse(upload!.next_attempt_at!) - s.h.clock.now.getTime()) / 1000
      waits.push(delay)
      // One second early: nothing happens.
      s.h.clock.advance(delay * 1000 - 1000)
      const calls = s.h.strava.requests.length
      await s.h.stravaService.tick()
      expect(s.h.strava.requests).toHaveLength(calls)
      s.h.clock.advance(1000)
    }
    expect(waits).toEqual([15, 30, 60, 120, 240, 480, 960, 1920, 3600, 3600, 3600])
    // Strava comes back: the same ride goes up, once.
    s.h.strava.failWith = null
    await s.h.stravaService.tick()
    expect(s.h.strava.to('/api/v3/uploads')).toHaveLength(12)
    expect(await s.uploads()).toMatchObject([{ state: 'processing', attempts: 0 }])
  })

  it('backs off the same way when Strava rate limits, or the network fails', async () => {
    const s = await connected()
    await s.ride()
    s.h.strava.failWith = 429
    await s.h.stravaService.tick()
    expect(await s.uploads()).toMatchObject([{ state: 'queued', attempts: 1 }])
    s.h.strava.failWith = null
    s.h.strava.unreachable = true
    await s.wait(15)
    expect(await s.uploads()).toMatchObject([{ state: 'queued', attempts: 2 }])
    s.h.strava.unreachable = false
    await s.wait(30)
    expect(await s.uploads()).toMatchObject([{ state: 'processing' }])
  })

  it('shows a file Strava refused with its reason, and Retry sends the file again', async () => {
    const s = await connected()
    await s.ride()
    s.h.strava.rejectNextUpload = 'The file is malformed'
    await s.h.stravaService.tick()
    expect(await s.uploads()).toMatchObject([{ state: 'failed', detail: 'The file is malformed', next_attempt_at: null }])
    // It stays failed until the rider asks.
    await s.wait(3600)
    expect(s.h.strava.to('/api/v3/uploads')).toHaveLength(1)

    const retry = await s.h.as('POST', `/api/strava/profiles/${s.rider}/rides/${RIDE}/upload`, {})
    expect(retry.body.upload).toMatchObject({ state: 'queued', attempts: 0, detail: null })
    await s.h.stravaService.tick()
    expect(s.h.strava.to('/api/v3/uploads')).toHaveLength(2)
    expect(await s.uploads()).toMatchObject([{ state: 'processing' }])
  })

  it('sends the file afresh when Strava reports a processing error, rather than asking about the spent upload again', async () => {
    const s = await connected()
    await s.ride()
    s.h.strava.failNextProcessing = 'Unrecognized file'
    await s.h.stravaService.tick()
    await s.wait(10)
    expect(await s.uploads()).toMatchObject([{ state: 'failed', detail: 'Unrecognized file' }])
    expect(s.h.db.prepare('SELECT upload_id FROM strava_uploads').get()).toEqual({ upload_id: null })
    await s.h.as('POST', `/api/strava/profiles/${s.rider}/rides/${RIDE}/upload`, {})
    await s.h.stravaService.tick()
    expect(s.h.strava.to('/api/v3/uploads')).toHaveLength(2)
  })

  it('stops trying for a ride the rider deleted, and keeps no receipt of it', async () => {
    const s = await connected()
    await s.ride()
    expect((await s.h.as('DELETE', `/api/profiles/${s.rider}/rides/${RIDE}`)).status).toBe(200)
    expect(await s.uploads()).toEqual([])
    await s.h.stravaService.tick()
    expect(s.h.strava.to('/api/v3/uploads')).toHaveLength(0)
  })

  it('drops a queued ride that was deleted behind the queue’s back, instead of trying for ever', async () => {
    const s = await connected()
    await s.ride()
    s.h.db.prepare('DELETE FROM rides').run()
    await s.h.stravaService.tick()
    expect(await s.uploads()).toEqual([])
  })

  it('works through the queue on its own once the worker is started', async () => {
    const s = await connected()
    s.h.stravaService.start()
    try {
      await s.ride()
      const deadline = Date.now() + 3000
      while (s.h.strava.to('/api/v3/uploads').length === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
      expect(s.h.strava.to('/api/v3/uploads')).toHaveLength(1)
    } finally {
      s.h.stravaService.stop()
    }
  })
})

describe('heart rate', () => {
  it('is in the file only when the rider said yes to saving it', async () => {
    const withHeartRate = async (consent: boolean | null) => {
      const s = await connected()
      if (consent !== null) {
        const pushed = await s.h.as('PUT', `/api/profiles/${s.rider}/details`, { base_revision: 0, heart_rate_consent: consent, heart_rate_consent_at: '2026-11-08T09:00:00.000000Z' })
        expect(pushed.status).toBe(200)
      }
      await s.ride(RIDE, {}, samplesObject({ heartRate: true }))
      await s.h.stravaService.tick()
      return s.h.strava.files[0]!.bytes
    }
    expect(fitHasHeartRate(await withHeartRate(true))).toBe(true)
    expect(fitHasHeartRate(await withHeartRate(false))).toBe(false)
    expect(fitHasHeartRate(await withHeartRate(null))).toBe(false)
  })

  it('is left out again if the rider has since stopped saving it, even for a ride still waiting', async () => {
    const s = await connected()
    const pushed = await s.h.as('PUT', `/api/profiles/${s.rider}/details`, { base_revision: 0, heart_rate_consent: true, heart_rate_consent_at: '2026-11-08T09:00:00.000000Z' })
    expect(pushed.status).toBe(200)
    s.h.strava.failWith = 503
    await s.ride(RIDE, {}, samplesObject({ heartRate: true }))
    await s.h.stravaService.tick()
    s.h.strava.failWith = null
    const revision = pushed.body.revision as number
    expect((await s.h.as('PUT', `/api/profiles/${s.rider}/details`, { base_revision: revision, heart_rate_consent: false, heart_rate_consent_at: '2026-11-08T11:00:00.000000Z' })).status).toBe(200)
    await s.wait(15)
    expect(fitHasHeartRate(s.h.strava.files[0]!.bytes)).toBe(false)
  })
})

describe('Strava’s tokens', () => {
  it('renews the access token before it runs out and keeps the new refresh token Strava hands out', async () => {
    const s = await connected()
    const before = s.h.db.prepare('SELECT access_token, refresh_token FROM strava_connection').get() as { access_token: string; refresh_token: string }
    await s.h.clock.advance(7 * 3600 * 1000)
    await s.ride(RIDE, { started_at: '2026-11-08T18:00:00.000000Z' })
    await s.h.stravaService.tick()
    const refreshes = s.h.strava.to('/oauth/token').filter((request) => request.fields['grant_type'] === 'refresh_token')
    expect(refreshes).toHaveLength(1)
    expect(refreshes[0]!.fields['refresh_token']).toBe(before.refresh_token)
    const after = s.h.db.prepare('SELECT access_token, refresh_token FROM strava_connection').get() as { access_token: string; refresh_token: string }
    expect(after.access_token).not.toBe(before.access_token)
    expect(after.refresh_token).not.toBe(before.refresh_token)
    expect(s.h.strava.to('/api/v3/uploads')[0]!.headers.get('authorization')).toBe(`Bearer ${after.access_token}`)
    expect(await s.uploads()).toMatchObject([{ state: 'processing' }])
    // The next renewal uses the rotated token, so it works again.
    await s.h.clock.advance(7 * 3600 * 1000)
    await s.wait(10)
    expect(await s.uploads()).toMatchObject([{ state: 'uploaded' }])
  })

  it('does not renew while the token has time left', async () => {
    const s = await connected()
    await s.ride()
    await s.h.stravaService.tick()
    expect(s.h.strava.to('/oauth/token').filter((request) => request.fields['grant_type'] === 'refresh_token')).toHaveLength(0)
  })

  it('asks the rider to reconnect when Strava no longer accepts the refresh token, and holds the ride', async () => {
    const s = await connected()
    await s.ride()
    s.h.strava.revokeOnStrava()
    s.h.clock.advance(7 * 3600 * 1000)
    await s.h.stravaService.tick()
    expect(await s.status()).toMatchObject({ connected: false, reconnect_needed: true })
    expect(await s.uploads()).toMatchObject([{ ride_id: RIDE, state: 'reconnect', next_attempt_at: null }])
    expect(s.h.db.prepare('SELECT COUNT(*) AS n FROM strava_connection').get()).toEqual({ n: 0 })
    // Nothing more is tried while there's nobody to try for.
    const calls = s.h.strava.requests.length
    await s.wait(3600)
    expect(s.h.strava.requests).toHaveLength(calls)
  })

  it('asks the rider to reconnect when an upload is answered with 401, and sends the held ride once they have', async () => {
    const s = await connected()
    await s.ride()
    s.h.strava.revokeOnStrava()
    await s.h.stravaService.tick()
    expect(await s.status()).toMatchObject({ connected: false, reconnect_needed: true })
    expect(await s.uploads()).toMatchObject([{ ride_id: RIDE, state: 'reconnect' }])

    s.h.strava.reauthorize()
    expect((await s.connect()).headers.get('location')).toBe('/profile/strava?strava=connected')
    expect(await s.status()).toMatchObject({ connected: true, reconnect_needed: false })
    expect(await s.uploads()).toMatchObject([{ ride_id: RIDE, state: 'queued' }])
    await s.h.stravaService.tick()
    expect(s.h.strava.to('/api/v3/uploads').at(-1)!.fields['external_id']).toBe(`openhammy-${RIDE}.fit`)
    expect(await s.uploads()).toMatchObject([{ state: 'processing' }])
  })

  it('does not drop the connection for a 401 when a renewal shows the token had only run out', async () => {
    const s = await connected()
    await s.ride()
    // The server believes the token is good, but Strava expired it early.
    s.h.db.prepare('UPDATE strava_connection SET access_token = ?').run('expired-early')
    await s.h.stravaService.tick()
    expect(await s.status()).toMatchObject({ connected: true })
    expect(await s.uploads()).toMatchObject([{ state: 'queued', attempts: 1 }])
    await s.wait(15)
    expect(await s.uploads()).toMatchObject([{ state: 'processing' }])
  })

  it('does not drop the connection for a 401 straight after a renewal, and renews again with the new refresh token', async () => {
    const s = await connected()
    await s.h.clock.advance(7 * 3600 * 1000)
    await s.ride(RIDE, { started_at: '2026-11-08T18:00:00.000000Z' })
    s.h.strava.refuseNextUpload = true
    await s.h.stravaService.tick()
    const refreshes = s.h.strava.to('/oauth/token').filter((request) => request.fields['grant_type'] === 'refresh_token')
    expect(refreshes).toHaveLength(2)
    expect(refreshes[1]!.fields['refresh_token']).not.toBe(refreshes[0]!.fields['refresh_token'])
    expect(await s.status()).toMatchObject({ connected: true, reconnect_needed: false })
    expect(await s.uploads()).toMatchObject([{ state: 'queued', attempts: 1 }])
    await s.wait(15)
    expect(await s.uploads()).toMatchObject([{ state: 'processing' }])
  })

  it('forgets the receipts of rides already on Strava when the rider has to reconnect, but not the rides waiting', async () => {
    const s = await connected()
    await s.ride()
    await s.h.stravaService.tick()
    await s.wait(10)
    await s.ride(OTHER_RIDE, { started_at: '2026-11-08T11:30:00.000000Z' })
    s.h.strava.revokeOnStrava()
    await s.h.stravaService.tick()
    expect((await s.uploads()).map((upload) => [upload.ride_id, upload.state])).toEqual([[OTHER_RIDE, 'reconnect']])
  })

  it('holds a ride saved after Strava answered 401, and uploads both once the rider reconnects', async () => {
    const s = await connected()
    await s.ride()
    s.h.strava.revokeOnStrava()
    await s.h.stravaService.tick()
    expect(await s.status()).toMatchObject({ connected: false, reconnect_needed: true })

    await s.ride(OTHER_RIDE, { started_at: '2026-11-08T11:30:00.000000Z' })
    expect(new Set((await s.uploads()).map((upload) => `${upload.ride_id}:${upload.state}`))).toEqual(new Set([`${RIDE}:reconnect`, `${OTHER_RIDE}:reconnect`]))

    s.h.strava.reauthorize()
    expect((await s.connect()).headers.get('location')).toBe('/profile/strava?strava=connected')
    expect(await s.status()).toMatchObject({ connected: true, reconnect_needed: false })
    await s.h.stravaService.tick()
    const sent = new Set(s.h.strava.to('/api/v3/uploads').map((request) => request.fields['external_id']))
    expect(sent).toEqual(new Set([`openhammy-${RIDE}.fit`, `openhammy-${OTHER_RIDE}.fit`]))
    expect(new Set((await s.uploads()).map((upload) => `${upload.ride_id}:${upload.state}`))).toEqual(new Set([`${RIDE}:processing`, `${OTHER_RIDE}:processing`]))
  })

  it('holds a ride saved after Strava rejected the refresh token, and uploads both once the rider reconnects', async () => {
    const s = await connected()
    await s.ride()
    s.h.strava.revokeOnStrava()
    s.h.clock.advance(7 * 3600 * 1000)
    await s.h.stravaService.tick()
    expect(await s.status()).toMatchObject({ connected: false, reconnect_needed: true })

    await s.ride(OTHER_RIDE, { started_at: '2026-11-08T18:30:00.000000Z' })
    expect(new Set((await s.uploads()).map((upload) => `${upload.ride_id}:${upload.state}`))).toEqual(new Set([`${RIDE}:reconnect`, `${OTHER_RIDE}:reconnect`]))

    s.h.strava.reauthorize()
    expect((await s.connect()).headers.get('location')).toBe('/profile/strava?strava=connected')
    await s.h.stravaService.tick()
    const sent = new Set(s.h.strava.to('/api/v3/uploads').map((request) => request.fields['external_id']))
    expect(sent).toEqual(new Set([`openhammy-${RIDE}.fit`, `openhammy-${OTHER_RIDE}.fit`]))
  })

  it('holds a ride saved after Strava answered 401 on a progress poll, and finishes both once the rider reconnects', async () => {
    const s = await connected()
    await s.ride()
    await s.h.stravaService.tick()
    expect(await s.uploads()).toMatchObject([{ ride_id: RIDE, state: 'processing' }])
    const uploadId = (s.h.db.prepare('SELECT upload_id FROM strava_uploads WHERE ride_id = ?').get(RIDE) as { upload_id: number }).upload_id

    s.h.strava.revokeOnStrava()
    await s.wait(10)
    expect(await s.status()).toMatchObject({ connected: false, reconnect_needed: true })
    expect((s.h.db.prepare('SELECT upload_id, state FROM strava_uploads WHERE ride_id = ?').get(RIDE) as { upload_id: number; state: string })).toEqual({ upload_id: uploadId, state: 'reconnect' })

    await s.ride(OTHER_RIDE, { started_at: '2026-11-08T11:30:00.000000Z' })
    expect(new Set((await s.uploads()).map((upload) => `${upload.ride_id}:${upload.state}`))).toEqual(new Set([`${RIDE}:reconnect`, `${OTHER_RIDE}:reconnect`]))

    s.h.strava.reauthorize()
    expect((await s.connect()).headers.get('location')).toBe('/profile/strava?strava=connected')
    await s.h.stravaService.tick()
    expect(new Set((await s.uploads()).map((upload) => `${upload.ride_id}:${upload.state}`))).toEqual(new Set([`${RIDE}:uploaded`, `${OTHER_RIDE}:processing`]))
    expect(s.h.strava.to('/api/v3/uploads').map((request) => request.fields['external_id'])).toContain(`openhammy-${OTHER_RIDE}.fit`)
  })

  it('uploads a ride started before reconnecting and saved after it, but not one from before the original connect', async () => {
    const s = await connected()
    await s.ride()
    s.h.strava.revokeOnStrava()
    await s.h.stravaService.tick()

    s.h.clock.now = new Date('2026-11-08T13:00:00.000Z')
    s.h.strava.reauthorize()
    expect((await s.connect()).headers.get('location')).toBe('/profile/strava?strava=connected')

    const beforeOriginal = '33333333-3333-4333-8333-333333333333'
    s.h.clock.now = new Date('2026-11-08T13:01:00.000Z')
    await s.ride(OTHER_RIDE, { started_at: '2026-11-08T12:00:00.000000Z' })
    await s.ride(beforeOriginal, { started_at: '2026-11-08T09:59:59.000000Z' })

    expect(new Set((await s.uploads()).map((upload) => `${upload.ride_id}:${upload.state}`))).toEqual(new Set([`${RIDE}:queued`, `${OTHER_RIDE}:queued`]))
    await s.h.stravaService.tick()
    const sent = new Set(s.h.strava.to('/api/v3/uploads').map((request) => request.fields['external_id']))
    expect(sent).toEqual(new Set([`openhammy-${RIDE}.fit`, `openhammy-${OTHER_RIDE}.fit`]))
  })

  it('keeps asking to reconnect when the only held ride is deleted, until the rider reconnects or disconnects', async () => {
    const s = await connected()
    await s.ride()
    s.h.strava.revokeOnStrava()
    await s.h.stravaService.tick()
    expect(await s.status()).toMatchObject({ connected: false, reconnect_needed: true })

    expect((await s.h.as('DELETE', `/api/profiles/${s.rider}/rides/${RIDE}`)).status).toBe(200)
    expect(await s.uploads()).toEqual([])
    expect(await s.status()).toMatchObject({ connected: false, reconnect_needed: true })

    expect((await s.h.as('DELETE', `/api/strava/profiles/${s.rider}/connection`)).status).toBe(200)
    expect(await s.status()).toMatchObject({ connected: false, reconnect_needed: false })
    await s.ride(OTHER_RIDE, { started_at: '2026-11-08T11:30:00.000000Z' })
    expect(await s.uploads()).toEqual([])
  })
})

describe('disconnecting', () => {
  it('revokes the authorization at Strava with the app’s credentials, then deletes the tokens and the receipts', async () => {
    const s = await connected()
    await s.ride()
    await s.h.stravaService.tick()
    await s.wait(10)
    expect(await s.uploads()).toHaveLength(1)

    const reply = await s.h.as('DELETE', `/api/strava/profiles/${s.rider}/connection`)
    expect(reply.status).toBe(200)
    expect(reply.body).toMatchObject({ connected: false, reconnect_needed: false })
    const revoke = s.h.strava.to('/oauth/revoke')
    expect(revoke).toHaveLength(1)
    expect(revoke[0]!.headers.get('authorization')).toBe(`Basic ${Buffer.from(`${s.h.strava.clientId}:${s.h.strava.clientSecret}`).toString('base64')}`)
    expect(revoke[0]!.fields).toMatchObject({ token_type_hint: 'access_token' })
    expect(s.h.db.prepare('SELECT COUNT(*) AS n FROM strava_connection').get()).toEqual({ n: 0 })
    expect(s.h.db.prepare('SELECT COUNT(*) AS n FROM strava_uploads').get()).toEqual({ n: 0 })
    // Stopped for good: the next ride is not sent.
    await s.ride(OTHER_RIDE, { started_at: '2026-11-08T11:30:00.000000Z' })
    expect(await s.uploads()).toEqual([])
  })

  it('renews a token that has run out first, so Strava will accept the revoke', async () => {
    const s = await connected()
    s.h.clock.advance(7 * 3600 * 1000)
    expect((await s.h.as('DELETE', `/api/strava/profiles/${s.rider}/connection`)).status).toBe(200)
    expect(s.h.strava.to('/oauth/token').filter((request) => request.fields['grant_type'] === 'refresh_token')).toHaveLength(1)
    expect(s.h.strava.to('/oauth/revoke')).toHaveLength(1)
  })

  it('keeps the tokens when Strava can’t be reached, so the rider can try again, and says so', async () => {
    const s = await connected()
    s.h.strava.failWith = 503
    const reply = await s.h.as('DELETE', `/api/strava/profiles/${s.rider}/connection`)
    expect(reply.status).toBe(503)
    expect(reply.body).toEqual({ error: { code: 'strava_unavailable' } })
    expect((await s.status()).connected).toBe(true)
    s.h.strava.failWith = null
    expect((await s.h.as('DELETE', `/api/strava/profiles/${s.rider}/connection`)).status).toBe(200)
    expect((await s.status()).connected).toBe(false)
  })

  it('keeps the tokens when Strava rejects the app’s credentials on the revoke', async () => {
    const s = await connected()
    // The household changed the secret in the app, but Strava still knows the old one.
    await s.h.as('PUT', '/api/strava/app', { client_id: s.app.client_id, client_secret: 'd'.repeat(40) })
    const reply = await s.h.as('DELETE', `/api/strava/profiles/${s.rider}/connection`)
    expect(reply.status).toBe(503)
    expect((await s.status()).connected).toBe(true)
  })

  it('removes a connection Strava has already ended, without pretending anything was revoked', async () => {
    const s = await connected()
    s.h.strava.revokeOnStrava()
    s.h.clock.advance(7 * 3600 * 1000)
    const reply = await s.h.as('DELETE', `/api/strava/profiles/${s.rider}/connection`)
    expect(reply.status).toBe(200)
    expect(s.h.strava.to('/oauth/revoke')).toHaveLength(0)
    expect((await s.status()).connected).toBe(false)
  })

  it('disconnecting a rider who was never connected is not an error', async () => {
    const { h, rider } = await setup()
    expect((await h.as('DELETE', `/api/strava/profiles/${rider}/connection`)).status).toBe(200)
  })

  it('lets the app be removed afterwards', async () => {
    const s = await connected()
    await s.h.as('DELETE', `/api/strava/profiles/${s.rider}/connection`)
    expect((await s.h.as('DELETE', '/api/strava/app')).body).toMatchObject({ configured: false })
  })
})
