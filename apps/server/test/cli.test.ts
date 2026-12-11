import { execFile, spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { type Running, startServer } from '../src/server'
import { PASSWORD, testConfig } from './helpers'

const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const execFileAsync = promisify(execFile)

let running: Running | null = null
afterEach(async () => {
  await running?.close()
  running = null
})

async function start(dataDir: string): Promise<{ url: string; call: (method: string, path: string, body?: unknown, cookie?: string) => Promise<{ status: number; body: any; cookie: string | null }> }> {
  running = await startServer(testConfig({ dataDir, webDir: join(dataDir, 'no-web'), scryptCost: 16 }), () => undefined)
  const url = `http://127.0.0.1:${(running.server.address() as AddressInfo).port}`
  return {
    url,
    call: async (method, path, body, cookie) => {
      const response = await fetch(`${url}${path}`, {
        method,
        headers: { origin: url, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookie === undefined ? {} : { cookie }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: response.status, body: await response.json().catch(() => null), cookie: response.headers.getSetCookie()[0]?.split(';')[0] ?? null }
    },
  }
}

describe('the running server', () => {
  it('serves the API over a real socket, from a data folder it creates', async () => {
    const dataDir = join(mkdtempSync(join(tmpdir(), 'openhammy-run-')), 'data')
    const { call } = await start(dataDir)
    expect((await call('GET', '/api/health')).body).toEqual({ ok: true })
    const created = await call('POST', '/api/auth/household', { password: PASSWORD })
    expect(created.status).toBe(201)
    const rider = await call('POST', '/api/profiles', { name: 'Anna' }, created.cookie!)
    expect(rider.status).toBe(201)
    expect((await call('GET', '/api/system', undefined, created.cookie!)).body).toMatchObject({ name: 'openHammy', schema: '0009_intervals_plan' })
  })

  it('lets an AI app on the same computer call /mcp at 127.0.0.1 with a token, and no one without', async () => {
    const { url, call } = await start(join(mkdtempSync(join(tmpdir(), 'openhammy-run-')), 'data'))
    const created = await call('POST', '/api/auth/household', { password: PASSWORD })
    const made = await call('POST', '/api/access-tokens', { name: 'Claude Code' }, created.cookie!)
    expect(made.status).toBe(201)
    const message = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_riders', arguments: {} } })
    const send = (authorization?: string) =>
      fetch(`${url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', ...(authorization === undefined ? {} : { authorization }) }, body: message })
    expect((await send()).status).toBe(401)
    const answered = await send(`Bearer ${made.body.secret as string}`)
    expect(answered.status).toBe(200)
    expect(((await answered.json()) as { result: { structuredContent: unknown } }).result.structuredContent).toEqual({ riders: [] })
  })

  it('refuses a write from a page that is not its own, over a real socket', async () => {
    const { url } = await start(join(mkdtempSync(join(tmpdir(), 'openhammy-run-')), 'data'))
    const response = await fetch(`${url}/api/auth/household`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ password: PASSWORD }),
    })
    expect(response.status).toBe(403)
  })

  it('keeps the household across a restart', async () => {
    const dataDir = join(mkdtempSync(join(tmpdir(), 'openhammy-run-')), 'data')
    const first = await start(dataDir)
    const created = await first.call('POST', '/api/auth/household', { password: PASSWORD })
    await running!.close()
    running = null
    const second = await start(dataDir)
    expect((await second.call('GET', '/api/session', undefined, created.cookie!)).body).toMatchObject({ household_exists: true, signed_in: true })
  })
})

describe('the start-up log', () => {
  it('names the address to open when it has been told one, and says nothing of the kind when it has not', async () => {
    const dataDir = join(mkdtempSync(join(tmpdir(), 'openhammy-run-')), 'data')
    const lines: string[] = []
    running = await startServer(testConfig({ dataDir, webDir: join(dataDir, 'no-web'), allowedOrigins: ['https://openhammy.example.ts.net'] }), (line) => lines.push(line))
    expect(lines).toContain('Open openHammy at https://openhammy.example.ts.net')
    await running.close()
    lines.length = 0
    running = await startServer(testConfig({ dataDir, webDir: join(dataDir, 'no-web') }), (line) => lines.push(line))
    expect(lines.some((line) => line.startsWith('Open openHammy at'))).toBe(false)
  })
})

describe('openhammy reset-password', () => {
  const run = (dataDir: string, input: string) =>
    new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
      const child = spawn(process.execPath, ['--import', 'tsx', CLI, 'reset-password', '--password-stdin'], {
        env: { ...process.env, OPENHAMMY_DATA_DIR: dataDir },
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      let out = ''
      let err = ''
      child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()))
      child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString()))
      child.on('close', (code) => resolve({ code, out, err }))
      child.stdin.end(input)
    })

  it('sets a new password while the server runs, and signs everyone out', async () => {
    const dataDir = join(mkdtempSync(join(tmpdir(), 'openhammy-run-')), 'data')
    const { call } = await start(dataDir)
    // The server was started with a cheap scrypt cost; the CLI uses the normal one. Both verify.
    const created = await call('POST', '/api/auth/household', { password: PASSWORD })
    expect((await call('GET', '/api/profiles', undefined, created.cookie!)).status).toBe(200)
    expect((await call('POST', '/api/access-tokens', { name: 'Claude Code' }, created.cookie!)).status).toBe(201)

    const result = await run(dataDir, 'a new household password\n')
    expect(result.err).toBe('')
    expect(result.code).toBe(0)
    expect(result.out).toContain('The household password was changed. 1 signed-in browser was signed out and 1 AI access token was revoked.')

    expect((await call('GET', '/api/profiles', undefined, created.cookie!)).status).toBe(401)
    expect((await call('POST', '/api/auth/sign-in', { password: PASSWORD })).status).toBe(401)
    const signedIn = await call('POST', '/api/auth/sign-in', { password: 'a new household password' })
    expect(signedIn.status).toBe(200)
    expect((await call('GET', '/api/access-tokens', undefined, signedIn.cookie!)).body).toEqual({ tokens: [] })
  }, 30_000)

  it('refuses a password the app would refuse, and changes nothing', async () => {
    const dataDir = join(mkdtempSync(join(tmpdir(), 'openhammy-run-')), 'data')
    const { call } = await start(dataDir)
    const created = await call('POST', '/api/auth/household', { password: PASSWORD })
    const result = await run(dataDir, 'short\n')
    expect(result.code).toBe(1)
    expect(result.err).toContain('at least 8 characters')
    expect((await call('GET', '/api/profiles', undefined, created.cookie!)).status).toBe(200)
  }, 30_000)

  it('says what to do when no password was ever set', async () => {
    const dataDir = join(mkdtempSync(join(tmpdir(), 'openhammy-run-')), 'data')
    const result = await run(dataDir, 'a new household password\n')
    expect(result.code).toBe(1)
    expect(result.err).toContain('create one there')
  }, 30_000)
})

describe('openhammy qr', () => {
  const qr = (...args: string[]) => execFileAsync(process.execPath, ['--import', 'tsx', CLI, 'qr', ...args])

  it('prints a code for an address, in black on white', async () => {
    const { stdout } = await qr('https://openhammy.example.ts.net')
    const lines = stdout.trimEnd().split('\n')
    expect(lines.length).toBeGreaterThan(10)
    expect(lines.every((line) => line.startsWith('\u001b[30;107m') && line.endsWith('\u001b[0m'))).toBe(true)
  }, 30_000)

  it('wants exactly one web address', async () => {
    await expect(qr()).rejects.toMatchObject({ code: 2, stderr: expect.stringContaining('Give one address') })
    await expect(qr('openhammy.example.ts.net')).rejects.toMatchObject({ code: 2, stderr: expect.stringContaining('must start with https://') })
    await expect(qr('https://a.example', 'https://b.example')).rejects.toMatchObject({ code: 2 })
  }, 30_000)

  it('says when the address is too long to fit', async () => {
    await expect(qr(`https://example.org/${'a'.repeat(300)}`)).rejects.toMatchObject({ stderr: expect.stringContaining('too long for a QR code') })
  }, 30_000)
})

describe('the bundle', () => {
  it('prints its version and its help', async () => {
    const version = await execFileAsync(process.execPath, ['--import', 'tsx', CLI, '--version'])
    expect(version.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/u)
    const help = await execFileAsync(process.execPath, ['--import', 'tsx', CLI, '--help'])
    expect(help.stdout).toContain('reset-password')
    expect(help.stdout).toContain('openhammy qr <address>')
    await expect(execFileAsync(process.execPath, ['--import', 'tsx', CLI, 'nonsense'])).rejects.toMatchObject({ code: 2 })
  }, 30_000)
})
