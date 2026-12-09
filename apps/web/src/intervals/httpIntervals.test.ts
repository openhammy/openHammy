import { describe, expect, it } from 'vitest'
import { createHttp } from '../http'
import { IntervalsBackendError } from './backend'
import { HttpIntervals } from './httpIntervals'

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
  return { calls, intervals: new HttpIntervals(createHttp(fetcher)) }
}

const wireStatus = { connected: true, athlete_name: 'Ada Rider', connected_at: '2026-11-08T10:00:00.000000Z', reconnect_needed: false }
const wireUpload = { ride_id: 'r1', state: 'uploaded', activity_id: 'i5000', attempts: 0, next_attempt_at: null, detail: null }

describe('HttpIntervals', () => {
  it('reads a rider’s standing and maps its names', async () => {
    const { intervals } = server({ 'GET /api/intervals/profiles/p1': { body: wireStatus } })
    expect(await intervals.status('p1')).toEqual({ connected: true, athleteName: 'Ada Rider', connectedAt: '2026-11-08T10:00:00.000000Z', reconnectNeeded: false })
  })

  it('sends the rider’s key to the server with their time zone, and nowhere else', async () => {
    const { intervals, calls } = server({ 'PUT /api/intervals/profiles/p1/connection': { body: wireStatus } })
    await intervals.connect('p1', 'abc12345key')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ method: 'PUT', path: '/api/intervals/profiles/p1/connection', body: { api_key: 'abc12345key', time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone } })
  })

  it('disconnects with a DELETE', async () => {
    const { intervals, calls } = server({ 'DELETE /api/intervals/profiles/p1/connection': { body: { ...wireStatus, connected: false, athlete_name: null, connected_at: null } } })
    expect(await intervals.disconnect('p1')).toMatchObject({ connected: false, athleteName: null })
    expect(calls[0]).toMatchObject({ method: 'DELETE' })
  })

  it('lists uploads and sends a ride, naming the activity as text', async () => {
    const { intervals, calls } = server({
      'GET /api/intervals/profiles/p1/uploads': { body: { uploads: [wireUpload] } },
      'POST /api/intervals/profiles/p1/rides/r%201/upload': { body: { upload: { ...wireUpload, state: 'queued', activity_id: null } } },
    })
    expect(await intervals.uploads('p1')).toEqual([{ rideId: 'r1', state: 'uploaded', activityId: 'i5000', attempts: 0, nextAttemptAt: null, detail: null }])
    expect(await intervals.uploadRide('p1', 'r 1')).toMatchObject({ state: 'queued', activityId: null })
    expect(calls[1]!.body).toMatchObject({ time_zone: expect.any(String) as string })
  })

  it('turns a refusal into an error carrying only its code', async () => {
    const { intervals } = server({ 'PUT /api/intervals/profiles/p1/connection': { status: 400, body: { error: { code: 'api_key_rejected' } } } })
    await expect(intervals.connect('p1', 'wrongkey123')).rejects.toEqual(new IntervalsBackendError('api_key_rejected'))
  })
})
