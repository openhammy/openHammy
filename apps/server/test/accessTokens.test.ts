import { describe, expect, it } from 'vitest'
import { MAXIMUM_TOKENS, TOKEN_PREFIX } from '../src/ai/tokens'
import { PASSWORD, signedInHarness } from './helpers'

async function setup() {
  const h = await signedInHarness()
  const anna = await h.rider('Anna')
  const ben = await h.rider('Ben')
  const make = (body: unknown) => h.as('POST', '/api/access-tokens', body)
  return { h, anna, ben, make }
}

describe('personal access tokens', () => {
  it('makes a token, shows its secret once and keeps only a hash', async () => {
    const { h, make } = await setup()
    const made = await make({ name: '  Claude Code on the MacBook ' })
    expect(made.status).toBe(201)
    expect(made.body.secret).toMatch(new RegExp(`^${TOKEN_PREFIX}[A-Za-z0-9_-]{43}$`))
    expect(made.body.token).toEqual({ id: expect.any(String), name: 'Claude Code on the MacBook', created_at: '2026-11-08T10:00:00.000000Z', last_used_at: null })

    const listed = await h.as('GET', '/api/access-tokens')
    expect(listed.body).toEqual({ tokens: [made.body.token] })
    expect(JSON.stringify(listed.body)).not.toContain(made.body.secret)

    const stored = h.db.prepare('SELECT * FROM access_tokens').all() as Record<string, unknown>[]
    expect(stored).toHaveLength(1)
    expect(JSON.stringify(stored)).not.toContain(made.body.secret)
    expect(stored[0]!['token_hash']).toMatch(/^[0-9a-f]{64}$/u)
  })

  it('wants a name of 1 to 60 characters', async () => {
    const { make } = await setup()
    for (const name of [undefined, '', '   ', 42, 'x'.repeat(61)]) {
      expect((await make({ name })).body).toEqual({ error: { code: 'invalid_name' } })
    }
    expect((await make({ name: 'x'.repeat(60) })).status).toBe(201)
  })

  it('holds at most 20 tokens', async () => {
    const { make } = await setup()
    for (let index = 0; index < MAXIMUM_TOKENS; index += 1) expect((await make({ name: `token ${index}` })).status).toBe(201)
    expect((await make({ name: 'one too many' })).body).toEqual({ error: { code: 'too_many_tokens' } })
  })

  it('revokes a token, with the log of what it did', async () => {
    const { h, make } = await setup()
    const first = await make({ name: 'first' })
    const second = await make({ name: 'second' })
    h.db.prepare("INSERT INTO ai_audit (token_id, at, tool, rider_id, outcome) VALUES (?, '2026-11-08T10:00:00.000000Z', 'list_riders', NULL, 'ok')").run(first.body.token.id)
    expect((await h.as('DELETE', `/api/access-tokens/${first.body.token.id}`)).body).toEqual({ ok: true })
    expect((await h.as('GET', '/api/access-tokens')).body.tokens.map((token: { name: string }) => token.name)).toEqual(['second'])
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM ai_audit').get()) as { n: number }).toEqual({ n: 0 })
    expect((await h.as('DELETE', `/api/access-tokens/${first.body.token.id}`)).status).toBe(404)
    expect((await h.as('GET', `/api/access-tokens/${second.body.token.id}/calls`)).body).toEqual({ calls: [] })
    expect((await h.as('GET', `/api/access-tokens/${first.body.token.id}/calls`)).status).toBe(404)
  })

  it('says where an AI app reaches /mcp: on this computer, and at the addresses set in OPENHAMMY_ORIGIN', async () => {
    const plain = await signedInHarness({ config: { localPort: 8081 } })
    expect((await plain.as('GET', '/api/access-tokens/addresses')).body).toEqual({ local: 'http://127.0.0.1:8081/mcp', remote: [] })
    const tailscale = await signedInHarness({ config: { allowedOrigins: ['https://openhammy.example.ts.net'] } })
    expect((await tailscale.as('GET', '/api/access-tokens/addresses')).body).toEqual({ local: 'http://127.0.0.1:8080/mcp', remote: ['https://openhammy.example.ts.net/mcp'] })
  })

  it('offers no address on this computer while the server speaks HTTPS itself', async () => {
    const h = await signedInHarness({ config: { tls: { certFile: '/c', keyFile: '/k' }, allowedOrigins: ['https://openhammy.home'] } })
    expect((await h.as('GET', '/api/access-tokens/addresses')).body).toEqual({ local: null, remote: ['https://openhammy.home/mcp'] })
  })

  it('needs the household sign-in and a same-site request', async () => {
    const { h, make } = await setup()
    const made = await make({ name: 'first' })
    expect((await h.call('GET', '/api/access-tokens')).status).toBe(401)
    expect((await h.call('GET', '/api/access-tokens/addresses')).status).toBe(401)
    expect((await h.call('POST', '/api/access-tokens', { body: { name: 'x' } })).status).toBe(401)
    expect((await h.call('POST', '/api/access-tokens', { cookie: h.cookie, body: { name: 'x' }, bare: true })).status).toBe(403)
    expect((await h.call('DELETE', `/api/access-tokens/${made.body.token.id}`, { cookie: h.cookie, bare: true })).status).toBe(403)
    // A token does not open the household's API.
    expect((await h.call('GET', '/api/access-tokens', { headers: { authorization: `Bearer ${made.body.secret}` } })).status).toBe(401)
    expect((await h.call('GET', '/api/profiles', { headers: { authorization: `Bearer ${made.body.secret}` } })).status).toBe(401)
  })

  it('revokes every token when the household password changes', async () => {
    const { h, make } = await setup()
    await make({ name: 'first' })
    await make({ name: 'second' })
    const wrong = await h.as('POST', '/api/auth/password', { current: 'not it at all', next: 'a brand new password' })
    expect(wrong.status).toBe(403)
    expect((await h.as('GET', '/api/access-tokens')).body.tokens).toHaveLength(2)
    const changed = await h.as('POST', '/api/auth/password', { current: PASSWORD, next: 'a brand new password' })
    expect(changed.status).toBe(200)
    expect((await h.as('GET', '/api/access-tokens')).body.tokens).toEqual([])
  })
})
