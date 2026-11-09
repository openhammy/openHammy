import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { request } from 'node:https'
import { request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { configFromEnv } from '../src/config'
import { type Running, startServer } from '../src/server'
import { PASSWORD, testConfig } from './helpers'

describe('TLS_CERT and TLS_KEY from the environment', () => {
  it('serve plain HTTP when neither is set', () => {
    expect(configFromEnv({}).tls).toBeNull()
    expect(configFromEnv({ TLS_CERT: '', TLS_KEY: '' }).tls).toBeNull()
  })

  it('name the two files, relative paths resolved from where the server starts', () => {
    expect(configFromEnv({ TLS_CERT: '/certs/openhammy.crt', TLS_KEY: '/certs/openhammy.key' }).tls).toEqual({ certFile: '/certs/openhammy.crt', keyFile: '/certs/openhammy.key' })
    expect(configFromEnv({ TLS_CERT: 'cert.pem', TLS_KEY: 'key.pem' }).tls).toEqual({ certFile: join(process.cwd(), 'cert.pem'), keyFile: join(process.cwd(), 'key.pem') })
  })

  it.each([
    { TLS_CERT: '/certs/openhammy.crt' },
    { TLS_KEY: '/certs/openhammy.key' },
    { TLS_CERT: '/certs/openhammy.crt', TLS_KEY: '' },
  ])('refuse one without the other (%j), which would silently serve plain HTTP', (env) => {
    expect(() => configFromEnv(env)).toThrow(/TLS_CERT and TLS_KEY go together/u)
  })
})

describe('the server with a certificate', () => {
  let folder = ''
  let certFile = ''
  let keyFile = ''
  let running: Running | null = null

  // A throwaway self-signed certificate for 127.0.0.1, made with the openssl every CI image and Mac has.
  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'openhammy-tls-'))
    certFile = join(folder, 'cert.pem')
    keyFile = join(folder, 'key.pem')
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyFile, '-out', certFile, '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' })
  })

  afterEach(async () => {
    await running?.close()
    running = null
  })

  async function start(): Promise<number> {
    running = await startServer(testConfig({ dataDir: join(folder, `data-${Math.random().toString(16).slice(2)}`), webDir: join(folder, 'no-web'), tls: { certFile, keyFile } }), () => undefined)
    return (running.server.address() as AddressInfo).port
  }

  function call(port: number, method: string, path: string, headers: Record<string, string> = {}, body?: unknown): Promise<{ status: number; body: any }> {
    return new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, method, path, ca: readFileSync(certFile), headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers } }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString() || 'null') }))
      })
      req.on('error', reject)
      req.end(body === undefined ? undefined : JSON.stringify(body))
    })
  }

  it('answers over HTTPS, and says so in its first line', async () => {
    const lines: string[] = []
    running = await startServer(testConfig({ dataDir: join(folder, 'data-log'), webDir: join(folder, 'no-web'), tls: { certFile, keyFile } }), (line) => lines.push(line))
    expect(lines[0]).toMatch(/is listening on https:\/\/127\.0\.0\.1:\d+$/u)
    const port = (running.server.address() as AddressInfo).port
    expect((await call(port, 'GET', '/api/health')).body).toEqual({ ok: true })
  })

  it('takes a write from a page at its own https address, and refuses one from another', async () => {
    const port = await start()
    const own = await call(port, 'POST', '/api/auth/household', { origin: `https://127.0.0.1:${port}` }, { password: PASSWORD })
    expect(own.status).toBe(201)
    const other = await call(port, 'POST', '/api/auth/sign-in', { origin: 'https://evil.example' }, { password: PASSWORD })
    expect(other.status).toBe(403)
  })

  it('no longer answers plain HTTP on that port', async () => {
    const port = await start()
    const outcome = await new Promise<string>((resolve) => {
      const req = httpRequest({ host: '127.0.0.1', port, path: '/api/health' }, (res) => {
        res.resume()
        resolve(`status ${res.statusCode}`)
      })
      req.on('error', () => resolve('error'))
      req.setTimeout(2000, () => {
        req.destroy()
        resolve('error')
      })
      req.end()
    })
    expect(outcome).toBe('error')
  })

  it('stops with a sentence that names the file when the certificate cannot be read', () => {
    expect(() => startServer(testConfig({ tls: { certFile: join(folder, 'missing.pem'), keyFile } }), () => undefined)).toThrow(/TLS_CERT points at .*missing\.pem, which cannot be read/u)
    expect(() => startServer(testConfig({ tls: { certFile, keyFile: join(folder, 'missing.key') } }), () => undefined)).toThrow(/TLS_KEY points at .*missing\.key, which cannot be read/u)
  })
})
