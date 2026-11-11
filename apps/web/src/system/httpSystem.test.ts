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

  it('makes, lists and revokes access tokens, and reads what one asked for', async () => {
    const wireToken = { id: 't1', name: 'Claude Code', created_at: '2026-11-09T09:00:00.000000Z', last_used_at: null }
    const { system, calls } = server({
      'GET /api/access-tokens': { body: { tokens: [wireToken] } },
      'POST /api/access-tokens': { status: 201, body: { token: wireToken, secret: 'ohm_secret' } },
      'DELETE /api/access-tokens/t1': { body: { ok: true } },
      'GET /api/access-tokens/t1/calls': { body: { calls: [{ at: '2026-11-09T09:05:00.000000Z', tool: 'get_ride', rider_id: 'r1', outcome: 'ok' }, { at: '2026-11-09T09:06:00.000000Z', tool: 'create_workout', rider_id: 'r1', outcome: 'ok', detail: 'Workout “Tempo”' }] } },
    })
    const token = { id: 't1', name: 'Claude Code', createdAt: '2026-11-09T09:00:00.000000Z', lastUsedAt: null }
    expect(await system.accessTokens()).toEqual([token])
    expect(await system.createAccessToken('Claude Code')).toEqual({ token, secret: 'ohm_secret' })
    await system.revokeAccessToken('t1')
    expect(await system.accessTokenCalls('t1')).toEqual([
      { at: '2026-11-09T09:05:00.000000Z', tool: 'get_ride', riderId: 'r1', outcome: 'ok', detail: null },
      { at: '2026-11-09T09:06:00.000000Z', tool: 'create_workout', riderId: 'r1', outcome: 'ok', detail: 'Workout “Tempo”' },
    ])
    expect(calls.map((call) => [call.method, call.path, call.body])).toEqual([
      ['GET', '/api/access-tokens', undefined],
      ['POST', '/api/access-tokens', { name: 'Claude Code' }],
      ['DELETE', '/api/access-tokens/t1', undefined],
      ['GET', '/api/access-tokens/t1/calls', undefined],
    ])
  })

  it('lists the changes an AI app made and undoes one', async () => {
    const wireChange = { id: 7, at: '2026-11-09T09:06:00.000000Z', tool: 'update_workout', rider_id: 'r1', kind: 'workout', action: 'update', summary: 'Changed workout “Tempo”', state: 'available' }
    const { system, calls } = server({
      'GET /api/access-tokens/t1/changes': { body: { changes: [wireChange] } },
      'POST /api/access-tokens/t1/changes/7/undo': { body: { status: 'ok', restored_id: null } },
    })
    expect(await system.accessTokenChanges('t1')).toEqual([{ id: 7, at: '2026-11-09T09:06:00.000000Z', tool: 'update_workout', riderId: 'r1', kind: 'workout', action: 'update', summary: 'Changed workout “Tempo”', state: 'available' }])
    await system.undoAccessTokenChange('t1', 7)
    expect(calls.map((call) => [call.method, call.path])).toEqual([
      ['GET', '/api/access-tokens/t1/changes'],
      ['POST', '/api/access-tokens/t1/changes/7/undo'],
    ])
  })

  it('turns a refused undo into its code', async () => {
    const { system } = server({ 'POST /api/access-tokens/t1/changes/7/undo': { status: 409, body: { error: { code: 'changed_since' } } } })
    await expect(system.undoAccessTokenChange('t1', 7)).rejects.toEqual(new SystemBackendError('changed_since'))
  })

  it('reads the addresses of /mcp the server knows', async () => {
    const { system, calls } = server({ 'GET /api/access-tokens/addresses': { body: { local: 'http://127.0.0.1:8080/mcp', remote: ['https://openhammy.example.ts.net/mcp'] } } })
    expect(await system.mcpAddresses()).toEqual({ local: 'http://127.0.0.1:8080/mcp', remote: ['https://openhammy.example.ts.net/mcp'] })
    expect(calls.map((call) => [call.method, call.path])).toEqual([['GET', '/api/access-tokens/addresses']])
  })

  it('turns a refused token into its code', async () => {
    const { system } = server({ 'POST /api/access-tokens': { status: 409, body: { error: { code: 'too_many_tokens' } } } })
    await expect(system.createAccessToken('x')).rejects.toEqual(new SystemBackendError('too_many_tokens'))
  })

  it('only ever calls this site’s own addresses', async () => {
    const { system, calls } = server({ 'GET /api/system': { body: wire }, 'PATCH /api/system': { body: wire }, 'GET /api/export': { body: null, bytes: new Uint8Array([1]) } })
    await system.status()
    await system.setUpdateCheck(true)
    await system.downloadEverything()
    await system.accessTokens().catch(() => undefined)
    for (const call of calls) expect(call.path.startsWith('/api/')).toBe(true)
  })
})
