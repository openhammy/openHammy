import { describe, expect, it } from 'vitest'
import { createHttp } from '../http'
import { SystemBackendError } from './backend'
import { HttpSystem, downloadName } from './httpSystem'

interface Call {
  method: string
  path: string
  body: unknown
  credentials: RequestCredentials | undefined
}

/** A stand-in for the server that answers what a test scripts and records what it was asked. */
function server(replies: Record<string, { status?: number; body: unknown; bytes?: Uint8Array }>) {
  const calls: Call[] = []
  const fetcher: typeof fetch = async (input, init) => {
    const method = init?.method ?? 'GET'
    const path = String(input)
    calls.push({ method, path, body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined, credentials: init?.credentials })
    const reply = replies[`${method} ${path}`] ?? { status: 404, body: { error: { code: 'not_found' } } }
    if (reply.bytes !== undefined) return new Response(reply.bytes as BodyInit, { status: reply.status ?? 200, headers: { 'Content-Type': 'application/zip' } })
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { 'Content-Type': 'application/json' } })
  }
  return { calls, system: new HttpSystem(createHttp(fetcher), () => new Date('2026-11-09T22:30:00Z')) }
}

const wire = {
  name: 'openHammy',
  version: '1.2.0',
  schema: '0003_strava',
  backups: { enabled: true, last_at: '2026-11-09T02:00:00.000000Z', last_file: 'openhammy-2026-11-09.sqlite', count: 3, next_at: '2026-11-10T02:00:00.000000Z', failed: false },
  update: { enabled: true, available: true, latest_version: '1.3.0', release_url: 'https://github.com/openhammy/openHammy/releases/tag/v1.3.0', checked_at: '2026-11-09T09:00:00.000000Z' },
}

describe('HttpSystem', () => {
  it('reads the server’s state from its own /api/system and maps its names', async () => {
    const { system, calls } = server({ 'GET /api/system': { body: wire } })
    expect(await system.status()).toEqual({
      version: '1.2.0',
      backups: { enabled: true, lastAt: '2026-11-09T02:00:00.000000Z', count: 3, nextAt: '2026-11-10T02:00:00.000000Z', failed: false },
      update: { enabled: true, available: true, latestVersion: '1.3.0', releaseUrl: 'https://github.com/openhammy/openHammy/releases/tag/v1.3.0', checkedAt: '2026-11-09T09:00:00.000000Z' },
    })
    expect(calls).toEqual([{ method: 'GET', path: '/api/system', body: undefined, credentials: 'same-origin' }])
  })

  it('changes the two switches with a PATCH that names only the one', async () => {
    const { system, calls } = server({ 'PATCH /api/system': { body: wire } })
    await system.setNightlyBackups(true)
    await system.setUpdateCheck(false)
    expect(calls.map((call) => [call.method, call.path, call.body])).toEqual([
      ['PATCH', '/api/system', { nightly_backups: true }],
      ['PATCH', '/api/system', { update_check: false }],
    ])
  })

  it('downloads everything from /api/export, named for the day', async () => {
    const zip = new Uint8Array([0x50, 0x4b, 5, 6])
    const { system, calls } = server({ 'GET /api/export': { body: null, bytes: zip } })
    const file = await system.downloadEverything()
    expect(file.filename).toBe('openhammy-export-2026-11-09.zip')
    expect([...file.bytes]).toEqual([...zip])
    expect(calls[0]).toMatchObject({ method: 'GET', path: '/api/export' })
    expect(downloadName(new Date('2026-01-02T03:04:05Z'))).toBe('openhammy-export-2026-01-02.zip')
  })

  it('turns a refusal into a code, and a missing network into "network"', async () => {
    const { system } = server({ 'GET /api/system': { status: 401, body: { error: { code: 'not_signed_in' } } } })
    await expect(system.status()).rejects.toEqual(new SystemBackendError('not_signed_in'))
    const offline = new HttpSystem(createHttp(() => Promise.reject(new TypeError('offline'))))
    await expect(offline.downloadEverything()).rejects.toEqual(new SystemBackendError('network'))
  })

  it('only ever calls this site’s own addresses', async () => {
    const { system, calls } = server({ 'GET /api/system': { body: wire }, 'PATCH /api/system': { body: wire }, 'GET /api/export': { body: null, bytes: new Uint8Array([1]) } })
    await system.status()
    await system.setUpdateCheck(true)
    await system.downloadEverything()
    for (const call of calls) expect(call.path.startsWith('/api/')).toBe(true)
  })
})
