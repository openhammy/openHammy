import { describe, expect, it } from 'vitest'
import { configFromEnv } from '../src/config'
import { PASSWORD, harness, signedInHarness } from './helpers'

const OWN = 'http://openhammy.test'

describe('writes must come from the server’s own pages', () => {
  it('accepts Sec-Fetch-Site: same-origin', async () => {
    const h = await signedInHarness()
    const reply = await h.call('POST', '/api/profiles', { cookie: h.cookie, body: { name: 'Anna' }, headers: { 'sec-fetch-site': 'same-origin' } })
    expect(reply.status).toBe(201)
  })

  it('accepts an Origin that is exactly the server’s own', async () => {
    const h = await signedInHarness()
    const reply = await h.call('POST', '/api/profiles', { cookie: h.cookie, body: { name: 'Anna' }, headers: { origin: OWN }, bare: true })
    expect(reply.status).toBe(201)
  })

  it.each([
    ['no header at all', {}],
    ['Sec-Fetch-Site: cross-site', { 'sec-fetch-site': 'cross-site' }],
    ['Sec-Fetch-Site: same-site (a tailnet sibling)', { 'sec-fetch-site': 'same-site' }],
    ['Sec-Fetch-Site: none', { 'sec-fetch-site': 'none' }],
    ['another origin', { origin: 'https://evil.example' }],
    ['a sibling on the same site', { origin: 'http://other.openhammy.test' }],
    ['the same host on another port', { origin: `${OWN}:8081` }],
    ['the same host over https when the server saw http', { origin: 'https://openhammy.test' }],
    ['Origin: null', { origin: 'null' }],
    ['an origin that only starts like ours', { origin: `${OWN}.evil.example` }],
  ])('refuses %s', async (_name, headers) => {
    const h = await signedInHarness()
    const reply = await h.call('POST', '/api/profiles', { cookie: h.cookie, body: { name: 'Anna' }, headers, bare: true })
    expect(reply.status).toBe(403)
    expect(reply.body).toEqual({ error: { code: 'cross_site_request' } })
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM profiles').get()).toEqual({ n: 0 })
  })

  it('checks every kind of write, signing in and out included', async () => {
    const h = await signedInHarness()
    const rider = await h.rider()
    const cross = { cookie: h.cookie, headers: { origin: 'https://evil.example' }, bare: true }
    const attempts: [string, string][] = [
      ['POST', '/api/auth/sign-in'],
      ['POST', '/api/auth/sign-out'],
      ['POST', '/api/auth/sign-out-everywhere'],
      ['POST', '/api/auth/password'],
      ['PATCH', `/api/profiles/${rider}`],
      ['PUT', `/api/profiles/${rider}/details`],
      ['POST', `/api/profiles/${rider}/ftp-entries`],
      ['POST', `/api/profiles/${rider}/ftp-test-decisions/ride-1`],
      ['PUT', `/api/profiles/${rider}/workouts/w1`],
      ['PUT', `/api/profiles/${rider}/plan-entries/p1`],
      ['PUT', `/api/profiles/${rider}/collections/c1`],
      ['DELETE', `/api/profiles/${rider}`],
    ]
    for (const [method, path] of attempts) {
      const reply = await h.call(method, path, { ...cross, body: { password: PASSWORD } })
      expect(reply.status, `${method} ${path}`).toBe(403)
    }
    // Still signed in: the refused sign-out ended nothing.
    expect((await h.as('GET', '/api/profiles')).status).toBe(200)
  })

  it('does not stop reading', async () => {
    const h = await signedInHarness()
    const reply = await h.call('GET', '/api/profiles', { cookie: h.cookie, bare: true })
    expect(reply.status).toBe(200)
    expect((await h.call('GET', '/api/health', { bare: true })).status).toBe(200)
  })

  it('judges the first-run password the same way', async () => {
    const h = harness()
    const refused = await h.call('POST', '/api/auth/household', { body: { password: PASSWORD }, headers: { origin: 'https://evil.example' }, bare: true })
    expect(refused.status).toBe(403)
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM household').get()).toEqual({ n: 0 })
  })
})

describe('behind a reverse proxy that ends HTTPS', () => {
  it('takes the scheme from a trusted proxy’s X-Forwarded-Proto', async () => {
    const h = await signedInHarness()
    const headers = { origin: 'https://openhammy.test', 'x-forwarded-proto': 'https' }
    const reply = await h.call('POST', '/api/profiles', { cookie: h.cookie, body: { name: 'Anna' }, headers, bare: true, peer: '127.0.0.1' })
    expect(reply.status).toBe(201)
  })

  it('ignores X-Forwarded-Proto from anywhere else', async () => {
    const h = await signedInHarness()
    const headers = { origin: 'https://openhammy.test', 'x-forwarded-proto': 'https' }
    const reply = await h.call('POST', '/api/profiles', { cookie: h.cookie, body: { name: 'Anna' }, headers, bare: true, peer: '198.51.100.7' })
    expect(reply.status).toBe(403)
  })

  it('with no trusted proxy, ignores X-Forwarded-Proto from loopback but still takes Sec-Fetch-Site', async () => {
    const h = await signedInHarness({ config: { trustedProxies: [] } })
    const spoofed = { origin: 'https://openhammy.test', 'x-forwarded-proto': 'https' }
    expect((await h.call('POST', '/api/profiles', { cookie: h.cookie, body: { name: 'Anna' }, headers: spoofed, bare: true, peer: '127.0.0.1' })).status).toBe(403)
    const browser = { 'sec-fetch-site': 'same-origin', 'x-forwarded-proto': 'https' }
    expect((await h.call('POST', '/api/profiles', { cookie: h.cookie, body: { name: 'Anna' }, headers: browser, bare: true, peer: '127.0.0.1' })).status).toBe(201)
  })

  it('accepts the origins the settings list, and only those', async () => {
    const h = await signedInHarness({ config: { allowedOrigins: ['https://openhammy.example.ts.net'] } })
    const ok = await h.call('POST', '/api/profiles', { cookie: h.cookie, body: { name: 'Anna' }, headers: { origin: 'https://openhammy.example.ts.net' }, bare: true })
    expect(ok.status).toBe(201)
    const no = await h.call('POST', '/api/profiles', { cookie: h.cookie, body: { name: 'Ben' }, headers: { origin: 'https://other.example.ts.net' }, bare: true })
    expect(no.status).toBe(403)
  })
})

describe('in the compose setup: Tailscale Serve in front, no proxy believed, OPENHAMMY_ORIGIN set', () => {
  const ADDRESS = 'https://openhammy.example.ts.net'
  // What docker/compose.yaml passes in, with the address a household writes in .env.
  const fromEnv = (env: Record<string, string>) => {
    const { allowedOrigins, trustedProxies } = configFromEnv(env)
    return { allowedOrigins, trustedProxies }
  }
  const compose = () => fromEnv({ OPENHAMMY_TRUSTED_PROXIES: '', OPENHAMMY_ORIGIN: ADDRESS })
  // Serve reaches the app from loopback over plain HTTP, and the app is called openhammy:8080 or 127.0.0.1:8080 there.
  const viaServe = { peer: '127.0.0.1', bare: true } as const

  it('accepts a write that carries only the Origin, as browsers without Sec-Fetch-Site send it', async () => {
    const h = await signedInHarness({ config: compose() })
    const reply = await h.call('POST', '/api/profiles', { cookie: h.cookie, body: { name: 'Anna' }, headers: { origin: ADDRESS }, ...viaServe })
    expect(reply.status).toBe(201)
  })

  it('lets an older browser sign in with only the Origin', async () => {
    const h = harness({ config: compose() })
    expect((await h.call('POST', '/api/auth/household', { body: { password: PASSWORD }, headers: { origin: ADDRESS }, ...viaServe })).status).toBe(201)
    const wrong = await h.call('POST', '/api/auth/sign-in', { body: { password: 'not the password' }, headers: { origin: ADDRESS }, ...viaServe })
    expect(wrong.status).toBe(401)
    const right = await h.call('POST', '/api/auth/sign-in', { body: { password: PASSWORD }, headers: { origin: ADDRESS }, ...viaServe })
    expect(right.status).toBe(200)
  })

  it.each([
    ['no Origin and no Sec-Fetch-Site', {}],
    ['another machine on the tailnet', { origin: 'https://other.example.ts.net' }],
    ['the same name over http', { origin: 'http://openhammy.example.ts.net' }],
    ['the same name on another port', { origin: `${ADDRESS}:8443` }],
    ['an origin that only starts like ours', { origin: `${ADDRESS}.evil.example` }],
    ['Origin: null', { origin: 'null' }],
    ['a forged forwarded host and protocol', { origin: 'https://evil.example', 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'https' }],
    ['Sec-Fetch-Site: same-site', { origin: 'https://other.example.ts.net', 'sec-fetch-site': 'same-site' }],
  ])('still refuses %s', async (_name, headers) => {
    const h = await signedInHarness({ config: compose() })
    const reply = await h.call('POST', '/api/profiles', { cookie: h.cookie, body: { name: 'Anna' }, headers, ...viaServe })
    expect(reply.status).toBe(403)
    expect(reply.body).toEqual({ error: { code: 'cross_site_request' } })
  })

  it('still takes Sec-Fetch-Site: same-origin, with or without the setting', async () => {
    for (const config of [compose(), fromEnv({ OPENHAMMY_TRUSTED_PROXIES: '' })]) {
      const h = await signedInHarness({ config })
      const reply = await h.call('POST', '/api/profiles', { cookie: h.cookie, body: { name: 'Anna' }, headers: { 'sec-fetch-site': 'same-origin' }, ...viaServe })
      expect(reply.status).toBe(201)
    }
  })
})
