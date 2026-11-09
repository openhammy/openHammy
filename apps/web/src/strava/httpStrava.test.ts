import { describe, expect, it } from 'vitest'
import { createHttp } from '../http'
import { StravaBackendError } from './backend'
import { HttpStrava } from './httpStrava'

interface Call {
  method: string
  path: string
  body: unknown
}

/** A stand-in for the server that answers what a test scripts and records what it was asked. */
function server(replies: Record<string, { status?: number; body: unknown }>) {
  const calls: Call[] = []
  const fetcher: typeof fetch = async (input, init) => {
    const method = init?.method ?? 'GET'
    const path = String(input)
    calls.push({ method, path, body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined })
    const reply = replies[`${method} ${path}`] ?? { status: 404, body: { error: { code: 'not_found' } } }
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { 'Content-Type': 'application/json' } })
  }
  return { calls, strava: new HttpStrava(createHttp(fetcher)) }
}

const wireApp = { configured: true, client_id: '123456', callback_domain: 'openhammy.tail1234.ts.net', redirect_uri: 'https://openhammy.tail1234.ts.net/strava/callback' }
const wireStatus = { configured: true, connected: true, athlete_name: 'Ada Rider', connected_at: '2026-11-08T10:00:00.000000Z', reconnect_needed: false, others_connected: 1 }
const wireUpload = { ride_id: 'r1', state: 'uploaded', activity_id: 5000, attempts: 0, next_attempt_at: null, detail: null }

describe('HttpStrava', () => {
  it('reads the app and maps its names', async () => {
    const { strava } = server({ 'GET /api/strava/app': { body: wireApp } })
    expect(await strava.app()).toEqual({ configured: true, clientId: '123456', callbackDomain: 'openhammy.tail1234.ts.net', redirectUri: 'https://openhammy.tail1234.ts.net/strava/callback' })
  })

  it('saves the id and secret with a PUT and forgets them with a DELETE', async () => {
    const { strava, calls } = server({ 'PUT /api/strava/app': { body: wireApp }, 'DELETE /api/strava/app': { body: { ...wireApp, configured: false, client_id: null } } })
    await strava.saveApp('123456', 'a'.repeat(40))
    expect(calls[0]).toEqual({ method: 'PUT', path: '/api/strava/app', body: { client_id: '123456', client_secret: 'a'.repeat(40) } })
    expect(await strava.removeApp()).toMatchObject({ configured: false, clientId: null })
    expect(calls[1]).toMatchObject({ method: 'DELETE', path: '/api/strava/app' })
  })

  it('reads a rider’s standing', async () => {
    const { strava, calls } = server({ 'GET /api/strava/profiles/rider%20a': { body: wireStatus } })
    expect(await strava.status('rider a')).toEqual({ configured: true, connected: true, athleteName: 'Ada Rider', connectedAt: '2026-11-08T10:00:00.000000Z', reconnectNeeded: false, othersConnected: 1 })
    expect(calls[0]?.path).toBe('/api/strava/profiles/rider%20a')
  })

  it('asks for the address to send the browser to, telling the server where the rider is', async () => {
    const { strava, calls } = server({ 'POST /api/strava/profiles/p/authorize': { body: { url: 'https://www.strava.com/oauth/authorize?state=x' } } })
    expect(await strava.authorize('p')).toBe('https://www.strava.com/oauth/authorize?state=x')
    expect(calls[0]?.body).toEqual({ time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone })
  })

  it('disconnects with a DELETE on the connection', async () => {
    const { strava, calls } = server({ 'DELETE /api/strava/profiles/p/connection': { body: { ...wireStatus, connected: false, athlete_name: null, connected_at: null } } })
    expect(await strava.disconnect('p')).toMatchObject({ connected: false, athleteName: null })
    expect(calls[0]?.method).toBe('DELETE')
  })

  it('lists uploads and maps each', async () => {
    const { strava } = server({ 'GET /api/strava/profiles/p/uploads': { body: { uploads: [wireUpload] } } })
    expect(await strava.uploads('p')).toEqual([{ rideId: 'r1', state: 'uploaded', activityId: 5000, attempts: 0, nextAttemptAt: null, detail: null }])
  })

  it('uploads a ride with the rider’s time zone', async () => {
    const { strava, calls } = server({ 'POST /api/strava/profiles/p/rides/r%2F1/upload': { body: { upload: { ...wireUpload, state: 'queued', activity_id: null } } } })
    expect(await strava.uploadRide('p', 'r/1')).toMatchObject({ rideId: 'r1', state: 'queued', activityId: null })
    expect(calls[0]?.body).toEqual({ time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone })
  })

  it('turns the server’s refusal into an error with its code, and a lost connection into "network"', async () => {
    const { strava } = server({ 'DELETE /api/strava/profiles/p/connection': { status: 503, body: { error: { code: 'strava_unavailable' } } } })
    await expect(strava.disconnect('p')).rejects.toMatchObject({ code: 'strava_unavailable' })
    await expect(strava.disconnect('p')).rejects.toBeInstanceOf(StravaBackendError)
    const offline = new HttpStrava(createHttp(() => Promise.reject(new TypeError('Failed to fetch'))))
    await expect(offline.app()).rejects.toMatchObject({ code: 'network' })
  })

  it('only ever calls this site’s own /api/strava', async () => {
    const { strava, calls } = server({})
    await Promise.allSettled([strava.app(), strava.status('p'), strava.uploads('p'), strava.authorize('p'), strava.uploadRide('p', 'r')])
    expect(calls.every((call) => call.path.startsWith('/api/strava/'))).toBe(true)
  })
})
