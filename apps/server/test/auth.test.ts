import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { hashPassword, verifyPassword } from '../src/auth/password'
import { RENEW_AFTER_MS, SESSION_COOKIE, SESSION_SECONDS } from '../src/auth/sessions'
import { PASSWORD, harness, signedInHarness } from './helpers'

describe('first run', () => {
  it('shows that no password exists and lets nothing else through', async () => {
    const h = harness()
    expect((await h.call('GET', '/api/session')).body).toEqual({ household_exists: false, signed_in: false, household: null })
    for (const path of ['/api/profiles', '/api/system', '/api/profiles/x/changes']) {
      const reply = await h.call('GET', path)
      expect(reply.status).toBe(401)
      expect(reply.body).toEqual({ error: { code: 'household_required' } })
    }
    expect((await h.call('POST', '/api/profiles', { body: { name: 'Anna' } })).status).toBe(401)
    expect((await h.call('GET', '/api/health')).body).toEqual({ ok: true })
  })

  it('creates the household password once, signs in, and refuses a second creation', async () => {
    const h = harness()
    const created = await h.call('POST', '/api/auth/household', { body: { password: PASSWORD } })
    expect(created.status).toBe(201)
    const cookie = created.setCookies[0]!.split(';')[0]!
    const session = await h.call('GET', '/api/session', { cookie })
    expect(session.body).toMatchObject({ household_exists: true, signed_in: true, household: { id: created.body.household.id } })
    const again = await h.call('POST', '/api/auth/household', { body: { password: 'another password' } })
    expect(again.status).toBe(409)
    expect(again.body).toEqual({ error: { code: 'household_exists' } })
    // The first password still works, the second never took.
    expect((await h.call('POST', '/api/auth/sign-in', { body: { password: 'another password' } })).status).toBe(401)
    expect((await h.call('POST', '/api/auth/sign-in', { body: { password: PASSWORD } })).status).toBe(200)
  })

  it('applies the client’s password rules', async () => {
    const h = harness()
    expect((await h.call('POST', '/api/auth/household', { body: { password: 'short' } })).body).toEqual({ error: { code: 'password_too_short' } })
    expect((await h.call('POST', '/api/auth/household', { body: { password: 'x'.repeat(300) } })).body).toEqual({ error: { code: 'password_too_long' } })
    expect((await h.call('POST', '/api/auth/household', { body: { password: 12345678 } })).status).toBe(400)
    expect((await h.call('POST', '/api/auth/household', { body: [] })).status).toBe(400)
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM household').get()).toEqual({ n: 0 })
  })
})

describe('the session cookie', () => {
  it('is HttpOnly, Secure, SameSite=Lax, for the whole site and lasts a year', async () => {
    const h = harness()
    const created = await h.call('POST', '/api/auth/household', { body: { password: PASSWORD } })
    const line = created.setCookies.find((entry) => entry.startsWith(`${SESSION_COOKIE}=`))!
    expect(SESSION_COOKIE.startsWith('__Host-')).toBe(true)
    expect(line).toContain('HttpOnly')
    expect(line).toContain('Secure')
    expect(line).toContain('SameSite=Lax')
    expect(line).toContain('Path=/')
    expect(line).toContain(`Max-Age=${365 * 24 * 60 * 60}`)
    expect(line).not.toMatch(/Domain=/u)
  })

  it('is stored only as a hash', async () => {
    const h = harness()
    const created = await h.call('POST', '/api/auth/household', { body: { password: PASSWORD } })
    const token = created.setCookies[0]!.split(';')[0]!.split('=')[1]!
    const stored = h.db.prepare('SELECT id FROM sessions').all() as { id: string }[]
    expect(stored).toHaveLength(1)
    expect(stored[0]!.id).toBe(createHash('sha256').update(token).digest('hex'))
    expect(stored[0]!.id).not.toBe(token)
  })

  it('is renewed on use, in the database and in the cookie, but not on every request', async () => {
    const h = await signedInHarness()
    const expiry = (): string => (h.db.prepare('SELECT expires_at FROM sessions').get() as { expires_at: string }).expires_at
    const first = expiry()

    h.clock.advance(RENEW_AFTER_MS - 60_000)
    const early = await h.as('GET', '/api/profiles')
    expect(early.setCookies).toEqual([])
    expect(expiry()).toBe(first)

    h.clock.advance(120_000)
    const later = await h.as('GET', '/api/profiles')
    expect(later.setCookies).toHaveLength(1)
    expect(later.setCookies[0]).toContain(`Max-Age=${SESSION_SECONDS}`)
    expect(later.setCookies[0]!.split(';')[0]).toBe(h.cookie)
    expect(expiry() > first).toBe(true)
    expect(new Date(expiry()).getTime()).toBe(h.clock.now.getTime() + SESSION_SECONDS * 1000)
  })

  it('does not write "last seen" on every request', async () => {
    const h = await signedInHarness()
    const seen = (): string => (h.db.prepare('SELECT last_seen_at FROM sessions').get() as { last_seen_at: string }).last_seen_at
    const first = seen()
    h.clock.advance(60_000)
    await h.as('GET', '/api/profiles')
    expect(seen()).toBe(first)
    h.clock.advance(5 * 60_000)
    await h.as('GET', '/api/profiles')
    expect(seen() > first).toBe(true)
  })

  it('keeps a browser signed in for a year of use and ends after a year of not using it', async () => {
    const h = await signedInHarness()
    // Used every ten weeks for two years: still signed in.
    for (let visit = 0; visit < 11; visit += 1) {
      h.clock.advance(70 * 24 * 60 * 60 * 1000)
      expect((await h.as('GET', '/api/profiles')).status).toBe(200)
    }
    h.clock.advance((SESSION_SECONDS + 1) * 1000)
    const gone = await h.as('GET', '/api/profiles')
    expect(gone.status).toBe(401)
    expect(gone.body).toEqual({ error: { code: 'not_signed_in' } })
  })

  it('does not sign in with a cookie that is made up', async () => {
    const h = await signedInHarness()
    const reply = await h.call('GET', '/api/profiles', { cookie: `${SESSION_COOKIE}=not-a-token` })
    expect(reply.status).toBe(401)
    expect(reply.body).toEqual({ error: { code: 'not_signed_in' } })
  })
})

describe('signing in', () => {
  it('refuses a wrong password and says nothing about the right one', async () => {
    const h = harness()
    await h.signedUp()
    const wrong = await h.call('POST', '/api/auth/sign-in', { body: { password: 'wrong password' } })
    expect(wrong.status).toBe(401)
    expect(wrong.body).toEqual({ error: { code: 'invalid_credentials' } })
    expect(wrong.setCookies).toEqual([])
    expect((await h.call('POST', '/api/auth/sign-in', { body: { password: '' } })).status).toBe(400)
    expect((await h.call('POST', '/api/auth/sign-in', { body: {} })).status).toBe(400)
  })

  it('says so when there is no household yet', async () => {
    const h = harness()
    const reply = await h.call('POST', '/api/auth/sign-in', { body: { password: PASSWORD } })
    expect(reply.status).toBe(409)
    expect(reply.body).toEqual({ error: { code: 'household_missing' } })
  })

  it('allows 5 attempts a minute for one address, then waits', async () => {
    const h = harness()
    await h.signedUp()
    // The creation above counted as one attempt for this address; use other addresses for the rest of the file.
    const ip = '203.0.113.9'
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await h.call('POST', '/api/auth/sign-in', { body: { password: 'nope nope nope' }, peer: ip })).status).toBe(401)
    }
    const blocked = await h.call('POST', '/api/auth/sign-in', { body: { password: PASSWORD }, peer: ip })
    expect(blocked.status).toBe(429)
    expect(blocked.body).toEqual({ error: { code: 'over_request_rate_limit' } })
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(Number(blocked.headers.get('retry-after'))).toBeLessThanOrEqual(60)
    // Another address is unaffected.
    expect((await h.call('POST', '/api/auth/sign-in', { body: { password: PASSWORD }, peer: '203.0.113.10' })).status).toBe(200)
    // A minute later the first address may try again, and the right password works.
    h.clock.advance(61_000)
    expect((await h.call('POST', '/api/auth/sign-in', { body: { password: PASSWORD }, peer: ip })).status).toBe(200)
  })

  it('counts right passwords too, so a script can’t go on forever', async () => {
    const h = harness()
    await h.signedUp()
    const ip = '203.0.113.20'
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await h.call('POST', '/api/auth/sign-in', { body: { password: PASSWORD }, peer: ip })).status).toBe(200)
    }
    expect((await h.call('POST', '/api/auth/sign-in', { body: { password: PASSWORD }, peer: ip })).status).toBe(429)
  })

  it('tells browsers apart behind a reverse proxy on loopback, and ignores X-Forwarded-For from anyone else', async () => {
    const h = harness()
    await h.signedUp()
    const forwarded = (address: string) => ({ 'x-forwarded-for': `10.9.9.9, ${address}` })
    // From the proxy (loopback), the address it appended counts.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await h.call('POST', '/api/auth/sign-in', { body: { password: 'nope nope nope' }, peer: '127.0.0.1', headers: forwarded('100.64.0.5') })
    }
    expect((await h.call('POST', '/api/auth/sign-in', { body: { password: PASSWORD }, peer: '127.0.0.1', headers: forwarded('100.64.0.5') })).status).toBe(429)
    expect((await h.call('POST', '/api/auth/sign-in', { body: { password: PASSWORD }, peer: '127.0.0.1', headers: forwarded('100.64.0.6') })).status).toBe(200)
    // From any other peer the header is just text a client wrote: the peer's own address counts.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await h.call('POST', '/api/auth/sign-in', { body: { password: 'nope nope nope' }, peer: '198.51.100.50', headers: forwarded(`100.64.1.${attempt}`) })
    }
    expect((await h.call('POST', '/api/auth/sign-in', { body: { password: PASSWORD }, peer: '198.51.100.50', headers: forwarded('100.64.1.99') })).status).toBe(429)
  })

  it('with no trusted proxy, ignores X-Forwarded-For from loopback too', async () => {
    const h = harness({ config: { trustedProxies: [] } })
    await h.signedUp()
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await h.call('POST', '/api/auth/sign-in', { body: { password: 'nope nope nope' }, peer: '127.0.0.1', headers: { 'x-forwarded-for': `100.64.2.${attempt}` } })
    }
    expect((await h.call('POST', '/api/auth/sign-in', { body: { password: PASSWORD }, peer: '127.0.0.1', headers: { 'x-forwarded-for': '100.64.2.99' } })).status).toBe(429)
  })
})

describe('signing out', () => {
  it('ends this browser’s session only', async () => {
    const h = await signedInHarness()
    const other = await h.signIn('203.0.113.1')
    const out = await h.as('POST', '/api/auth/sign-out')
    expect(out.status).toBe(200)
    expect(out.setCookies[0]).toMatch(/Max-Age=0|Expires=/u)
    expect((await h.as('GET', '/api/profiles')).status).toBe(401)
    expect((await h.call('GET', '/api/profiles', { cookie: other })).status).toBe(200)
  })

  it('"Sign out everywhere" ends every session, this one included', async () => {
    const h = await signedInHarness()
    const phone = await h.signIn('203.0.113.1')
    const laptop = await h.signIn('203.0.113.2')
    const out = await h.as('POST', '/api/auth/sign-out-everywhere')
    expect(out.status).toBe(200)
    for (const cookie of [h.cookie, phone, laptop]) expect((await h.call('GET', '/api/profiles', { cookie })).status).toBe(401)
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 })
    // The password still works.
    expect((await h.call('POST', '/api/auth/sign-in', { body: { password: PASSWORD }, peer: '203.0.113.3' })).status).toBe(200)
  })

  it('needs a sign-in to sign out everywhere', async () => {
    const h = harness()
    await h.signedUp()
    expect((await h.call('POST', '/api/auth/sign-out-everywhere')).status).toBe(401)
  })
})

describe('changing the password', () => {
  it('checks the current one, then signs out every other browser', async () => {
    const h = await signedInHarness()
    const phone = await h.signIn('203.0.113.1')
    const wrong = await h.as('POST', '/api/auth/password', { current: 'not the password', next: 'a brand new password' })
    expect(wrong.status).toBe(403)
    expect(wrong.body).toEqual({ error: { code: 'wrong_current_password' } })
    expect((await h.as('POST', '/api/auth/password', { current: PASSWORD, next: PASSWORD })).body).toEqual({ error: { code: 'same_password' } })
    expect((await h.as('POST', '/api/auth/password', { current: PASSWORD, next: 'short' })).body).toEqual({ error: { code: 'password_too_short' } })

    expect((await h.as('POST', '/api/auth/password', { current: PASSWORD, next: 'a brand new password' })).status).toBe(200)
    expect((await h.as('GET', '/api/profiles')).status).toBe(200)
    expect((await h.call('GET', '/api/profiles', { cookie: phone })).status).toBe(401)
    expect((await h.call('POST', '/api/auth/sign-in', { body: { password: PASSWORD }, peer: '203.0.113.5' })).status).toBe(401)
    expect((await h.call('POST', '/api/auth/sign-in', { body: { password: 'a brand new password' }, peer: '203.0.113.5' })).status).toBe(200)
  })

  it('needs a sign-in', async () => {
    const h = harness()
    await h.signedUp()
    expect((await h.call('POST', '/api/auth/password', { body: { current: PASSWORD, next: 'a brand new password' } })).status).toBe(401)
  })
})

describe('scrypt', () => {
  it('verifies the password it hashed and nothing else, with the cost it stored', async () => {
    const stored = await hashPassword('héllo wörld ✓', 16)
    expect(stored).toMatch(/^scrypt\$16\$8\$1\$/u)
    expect(await verifyPassword('héllo wörld ✓', stored)).toBe(true)
    expect(await verifyPassword('héllo wörld', stored)).toBe(false)
    expect(await hashPassword('héllo wörld ✓', 16)).not.toBe(stored)
  })

  it('refuses a stored hash that is damaged or asks for absurd work', async () => {
    expect(await verifyPassword('x', 'plain text')).toBe(false)
    expect(await verifyPassword('x', 'scrypt$16$8$1$AAAA$AAAA')).toBe(false)
    expect(await verifyPassword('x', `scrypt$${2 ** 30}$8$1$AAAA$${'A'.repeat(44)}`)).toBe(false)
    expect(await verifyPassword('x', `scrypt$15$8$1$AAAA$${'A'.repeat(44)}`)).toBe(false)
  })
})
