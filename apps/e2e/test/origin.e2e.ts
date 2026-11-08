import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type RunningServer, startBuiltServer } from './server'

const PASSWORD = 'a household password'
const ADDRESS = 'https://openhammy.example.ts.net'

/**
 * The compose setup: Tailscale Serve ends HTTPS and passes plain HTTP on from loopback, the server
 * believes no forwarded header, and the household's .env names the HTTPS address. A browser too old
 * to send Sec-Fetch-Site (iOS before 16.4, some in-app browsers) sends only the Origin. These talk to
 * the built server over a real socket, with no Sec-Fetch-Site, as such a browser would.
 */
describe('an older browser behind Tailscale Serve (Origin only, no Sec-Fetch-Site)', () => {
  let server: RunningServer
  let withOrigin: RunningServer

  beforeAll(async () => {
    withOrigin = await startBuiltServer({ OPENHAMMY_TRUSTED_PROXIES: '', OPENHAMMY_ORIGIN: ADDRESS })
    server = await startBuiltServer({ OPENHAMMY_TRUSTED_PROXIES: '' })
  })

  afterAll(async () => {
    await withOrigin?.stop()
    await server?.stop()
  })

  function post(target: RunningServer, path: string, body: unknown, headers: Record<string, string>): Promise<Response> {
    return fetch(`${target.origin}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  }

  it('creates the password and signs in when OPENHAMMY_ORIGIN names the address', async () => {
    const asBrowser = { origin: ADDRESS }
    expect((await post(withOrigin, '/api/auth/household', { password: PASSWORD }, asBrowser)).status).toBe(201)
    expect((await post(withOrigin, '/api/auth/sign-in', { password: 'not the password' }, asBrowser)).status).toBe(401)
    expect((await post(withOrigin, '/api/auth/sign-in', { password: PASSWORD }, asBrowser)).status).toBe(200)
  })

  it('refuses any other origin, and a write with neither header', async () => {
    for (const headers of [{ origin: 'https://other.example.ts.net' }, { origin: 'http://openhammy.example.ts.net' }, {}]) {
      const reply = await post(withOrigin, '/api/auth/sign-in', { password: PASSWORD }, headers)
      expect(reply.status).toBe(403)
      expect(await reply.json()).toEqual({ error: { code: 'cross_site_request' } })
    }
  })

  it('still lets a current browser through without the setting', async () => {
    expect((await post(server, '/api/auth/household', { password: PASSWORD }, { 'sec-fetch-site': 'same-origin' })).status).toBe(201)
    const old = await post(server, '/api/auth/sign-in', { password: PASSWORD }, { origin: ADDRESS })
    expect(old.status).toBe(403)
  })
})
