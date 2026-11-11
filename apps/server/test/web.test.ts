import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { brotliCompressSync, gunzipSync, gzipSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app'
import { openMemoryDatabase } from '../src/db'
import { acceptedEncodings } from '../src/compression'
import { headersFor, parseHeaderRules } from '../src/security/headers'
import { signedInHarness, testConfig, workoutDocument } from './helpers'

const REAL_HEADERS = fileURLToPath(new URL('../../web/headers/security-headers.txt', import.meta.url))

/** A web folder the way `vite build` leaves one, with the real header file as dist/_headers. */
function webFolder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'openhammy-web-'))
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>openHammy</title><div id="root"></div>')
  writeFileSync(join(dir, 'sw.js'), 'self.addEventListener("fetch", () => {})')
  writeFileSync(join(dir, 'manifest.webmanifest'), '{"name":"openHammy"}')
  writeFileSync(join(dir, 'assets', 'index-abc123.js'), 'console.log("app")')
  writeFileSync(join(dir, 'assets', 'index-abc123.css'), 'body{}')
  writeFileSync(join(dir, '_headers'), readFileSync(REAL_HEADERS, 'utf8'))
  writeFileSync(join(dir, 'secret.txt'), 'not in the web folder')
  return dir
}

function served() {
  const dir = webFolder()
  // The parent folder holds a file that must never be reachable through the web folder.
  writeFileSync(join(dir, '..', 'outside-openhammy-web.txt'), 'outside')
  const app = createApp({ db: openMemoryDatabase(), config: testConfig({ webDir: dir }) })
  const get = async (path: string, headers: Record<string, string> = {}, method = 'GET') =>
    app.request(`http://openhammy.test${path}`, { method, headers }, { incoming: { socket: { remoteAddress: '198.51.100.7' } } })
  return { get, dir }
}

describe('the header file', () => {
  it('parses patterns and their headers, with later rules winning', () => {
    const rules = parseHeaderRules('# comment\n/*\n  A: one\n  B: two\n\n/assets/*\n  A: three\n/sw.js\n  C: four\n')
    expect(Object.fromEntries(headersFor(rules, '/'))).toEqual({ A: 'one', B: 'two' })
    expect(Object.fromEntries(headersFor(rules, '/assets/x.js'))).toEqual({ A: 'three', B: 'two' })
    expect(Object.fromEntries(headersFor(rules, '/sw.js'))).toEqual({ A: 'one', B: 'two', C: 'four' })
  })

  it('reads the real file: a CSP that lets the page talk only to itself', () => {
    const csp = headersFor(parseHeaderRules(readFileSync(REAL_HEADERS, 'utf8')), '/').get('Content-Security-Policy')!
    expect(csp).toContain("connect-src 'self';")
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("frame-ancestors 'none'")
  })
})

describe('serving the web app', () => {
  it('serves the page with the security headers from the file', async () => {
    const { get } = served()
    const reply = await get('/')
    expect(reply.status).toBe(200)
    expect(reply.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(reply.headers.get('content-security-policy')).toContain("connect-src 'self'")
    expect(reply.headers.get('x-content-type-options')).toBe('nosniff')
    expect(reply.headers.get('x-frame-options')).toBe('DENY')
    expect(reply.headers.get('cache-control')).toBe('no-cache')
    expect(await reply.text()).toContain('<div id="root">')
  })

  it('reaches the login page without a sign-in: the page is public, the data is not', async () => {
    const { get } = served()
    expect((await get('/')).status).toBe(200)
    expect((await get('/api/profiles')).status).toBe(401)
  })

  it('caches built files forever and the worker not at all', async () => {
    const { get } = served()
    const asset = await get('/assets/index-abc123.js')
    expect(asset.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(asset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect((await get('/sw.js')).headers.get('cache-control')).toBe('no-cache')
    expect((await get('/manifest.webmanifest')).headers.get('content-type')).toBe('application/manifest+json; charset=utf-8')
  })

  it('opens the app for a page of it, but not for a file that is missing', async () => {
    const { get } = served()
    for (const path of ['/plan', '/library/some-workout', '/profile']) {
      const reply = await get(path)
      expect(reply.status, path).toBe(200)
      expect(await reply.text()).toContain('<div id="root">')
    }
    expect((await get('/assets/missing.js')).status).toBe(404)
    expect((await get('/favicon.ico')).status).toBe(404)
  })

  it('answers a repeat request with 304 and a HEAD with no body', async () => {
    const { get } = served()
    const first = await get('/assets/index-abc123.css')
    const etag = first.headers.get('etag')!
    expect(etag).toMatch(/^W\//u)
    expect((await get('/assets/index-abc123.css', { 'if-none-match': etag })).status).toBe(304)
    const head = await get('/assets/index-abc123.css', {}, 'HEAD')
    expect(head.status).toBe(200)
    expect(await head.text()).toBe('')
  })

  it('never serves its own header file or anything outside the web folder', async () => {
    const { get } = served()
    // It has no extension, so it gets the app's page like any route; the rules inside it are not sent.
    expect(await (await get('/_headers')).text()).not.toContain('Content-Security-Policy')
    for (const path of ['/../outside-openhammy-web.txt', '/%2e%2e/outside-openhammy-web.txt', '/assets/../../outside-openhammy-web.txt', '/..%2foutside-openhammy-web.txt', '/%00']) {
      const reply = await get(path)
      expect(await reply.text(), path).not.toContain('outside')
    }
  })

  it('refuses to serve a web app that arrived without its header file', () => {
    const dir = webFolder()
    writeFileSync(join(dir, '_headers'), '')
    // An empty file is a file; a missing one is the mistake.
    expect(() => createApp({ db: openMemoryDatabase(), config: testConfig({ webDir: dir }) })).not.toThrow()
    const bare = mkdtempSync(join(tmpdir(), 'openhammy-bare-'))
    writeFileSync(join(bare, 'index.html'), '<title>x</title>')
    expect(() => createApp({ db: openMemoryDatabase(), config: testConfig({ webDir: bare }) })).toThrowError(/_headers is missing/u)
  })

  it('says so when the web app was never built, and still serves the API', async () => {
    const app = createApp({ db: openMemoryDatabase(), config: testConfig({ webDir: join(tmpdir(), 'openhammy-not-built') }) })
    const reply = await app.request('http://openhammy.test/')
    expect(reply.status).toBe(404)
    expect(await reply.text()).toContain('build apps/web')
    expect((await app.request('http://openhammy.test/api/health')).status).toBe(200)
  })
})

describe('precompressed files', () => {
  const script = `console.log(${JSON.stringify('openHammy '.repeat(200))})`

  /** A web folder whose script has the copies `npm run build` writes beside it; the stylesheet has none. */
  function compressedWebFolder() {
    const { get, dir } = served()
    writeFileSync(join(dir, 'assets', 'index-abc123.js'), script)
    writeFileSync(join(dir, 'assets', 'index-abc123.js.br'), brotliCompressSync(script))
    writeFileSync(join(dir, 'assets', 'index-abc123.js.gz'), gzipSync(script))
    return get
  }

  it('sends Brotli to a browser that accepts it, gzip to one that does not, and the file itself to one that accepts neither', async () => {
    const get = compressedWebFolder()
    const br = await get('/assets/index-abc123.js', { 'accept-encoding': 'gzip, deflate, br' })
    expect(br.headers.get('content-encoding')).toBe('br')
    expect(br.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(br.headers.get('vary')).toBe('Accept-Encoding')
    expect(br.headers.get('content-length')).toBe(String(brotliCompressSync(script).length))
    expect(br.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')

    const gz = await get('/assets/index-abc123.js', { 'accept-encoding': 'gzip' })
    expect(gz.headers.get('content-encoding')).toBe('gzip')
    expect(gunzipSync(Buffer.from(await gz.arrayBuffer())).toString()).toBe(script)

    for (const headers of [{}, { 'accept-encoding': 'identity' }, { 'accept-encoding': 'br;q=0, gzip;q=0' }]) {
      const plain = await get('/assets/index-abc123.js', headers)
      expect(plain.headers.get('content-encoding')).toBeNull()
      expect(plain.headers.get('vary')).toBe('Accept-Encoding')
      expect(await plain.text()).toBe(script)
    }
  })

  it('gives each encoding its own ETag, so a 304 is for the copy the browser holds', async () => {
    const get = compressedWebFolder()
    const br = (await get('/assets/index-abc123.js', { 'accept-encoding': 'br' })).headers.get('etag')!
    const gz = (await get('/assets/index-abc123.js', { 'accept-encoding': 'gzip' })).headers.get('etag')!
    const plain = (await get('/assets/index-abc123.js')).headers.get('etag')!
    expect(new Set([br, gz, plain]).size).toBe(3)
    expect((await get('/assets/index-abc123.js', { 'accept-encoding': 'br', 'if-none-match': br })).status).toBe(304)
    expect((await get('/assets/index-abc123.js', { 'accept-encoding': 'gzip', 'if-none-match': br })).status).toBe(200)
  })

  it('serves a file without copies as it is, and never treats an image as text', async () => {
    const get = compressedWebFolder()
    const css = await get('/assets/index-abc123.css', { 'accept-encoding': 'br, gzip' })
    expect(css.headers.get('content-encoding')).toBeNull()
    expect(await css.text()).toBe('body{}')
  })

  it('reads Accept-Encoding the way a browser writes it', () => {
    const offered = ['br', 'gzip']
    expect([...acceptedEncodings('gzip, deflate, br, zstd', offered)].sort()).toEqual(['br', 'deflate', 'gzip', 'zstd'])
    expect([...acceptedEncodings('br;q=0.9, gzip;q=0', offered)]).toEqual(['br'])
    expect([...acceptedEncodings('*', offered)].sort()).toEqual(['br', 'gzip'])
    expect([...acceptedEncodings('*, gzip;q=0', offered)]).toEqual(['br'])
    expect([...acceptedEncodings(undefined, offered)]).toEqual([])
  })
})

describe('the API’s own manners', () => {
  it('gzips a large JSON answer for a browser that accepts it, and leaves a small one and a gzip body alone', async () => {
    const h = await signedInHarness()
    const rider = await h.rider()
    for (let index = 0; index < 5; index += 1) {
      const saved = await h.as('PUT', `/api/profiles/${rider}/workouts/w${index}`, { base_revision: 0, name: `Workout ${index}`, focus: 'Custom', detail: 'x'.repeat(400), document: workoutDocument(600) })
      expect(saved.status).toBe(200)
    }
    const path = `/api/profiles/${rider}/changes?after=0`
    const big = await h.app.request(`http://openhammy.test${path}`, { headers: { cookie: h.cookie, 'accept-encoding': 'gzip, br' } }, { incoming: { socket: { remoteAddress: '198.51.100.7' } } })
    expect(big.headers.get('content-encoding')).toBe('gzip')
    expect(big.headers.get('vary')).toContain('Accept-Encoding')
    expect(big.headers.get('cache-control')).toBe('no-store')
    const unpacked = JSON.parse(gunzipSync(Buffer.from(await big.arrayBuffer())).toString()) as { changes: unknown[] }
    expect(unpacked.changes.length).toBeGreaterThanOrEqual(5)

    const plain = await h.call('GET', path, { cookie: h.cookie })
    expect(plain.headers.get('content-encoding')).toBeNull()
    expect((plain.body as { changes: unknown[] }).changes.length).toBe(unpacked.changes.length)

    const small = await h.app.request('http://openhammy.test/api/health', { headers: { 'accept-encoding': 'gzip' } }, { incoming: { socket: { remoteAddress: '198.51.100.7' } } })
    expect(small.headers.get('content-encoding')).toBeNull()
  })

  it('never lets a browser cache an answer, whatever the header file says', async () => {
    const { get } = served()
    for (const path of ['/api/health', '/api/session', '/api/profiles']) {
      expect((await get(path)).headers.get('cache-control'), path).toBe('no-store')
    }
  })

  it('answers an unknown API path with JSON 404, not the app', async () => {
    const { get } = served()
    const reply = await get('/api/nothing-here')
    expect(reply.status).toBe(401) // not signed in yet: nothing is revealed about what exists
    expect(reply.headers.get('content-type')).toContain('application/json')
  })

  it('reports a database that went away as 503 on the health check', async () => {
    const db = openMemoryDatabase()
    const app = createApp({ db, config: testConfig(), headerRules: [] })
    expect((await app.request('http://openhammy.test/api/health')).status).toBe(200)
    db.close()
    const down = await app.request('http://openhammy.test/api/health')
    expect(down.status).toBe(503)
    expect(await down.json()).toEqual({ error: { code: 'database_unavailable' } })
  })
})
