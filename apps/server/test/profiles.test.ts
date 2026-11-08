import { describe, expect, it } from 'vitest'
import { signedInHarness } from './helpers'

describe('profiles', () => {
  it('starts with none, then lists them by slot', async () => {
    const h = await signedInHarness()
    expect((await h.as('GET', '/api/profiles')).body).toEqual({ profiles: [] })
    await h.as('POST', '/api/profiles', { id: 'ben', name: 'Ben', slot: 2, created_at: '2026-11-01T08:00:00.000Z' })
    await h.as('POST', '/api/profiles', { id: 'anna', name: 'Anna', slot: 1, created_at: '2026-11-01T07:00:00Z' })
    const { profiles } = (await h.as('GET', '/api/profiles')).body
    expect(profiles).toEqual([
      { id: 'anna', slot: 1, name: 'Anna', created_at: '2026-11-01T07:00:00.000000Z' },
      { id: 'ben', slot: 2, name: 'Ben', created_at: '2026-11-01T08:00:00.000000Z' },
    ])
  })

  it('takes the lowest free slot when none is asked for, and makes up an id', async () => {
    const h = await signedInHarness()
    const first = await h.as('POST', '/api/profiles', { name: ' Anna ' })
    expect(first.status).toBe(201)
    expect(first.body.profile).toMatchObject({ slot: 1, name: 'Anna' })
    expect(first.body.profile.id).toMatch(/^[0-9a-f-]{36}$/u)
    expect((await h.as('POST', '/api/profiles', { name: 'Ben' })).body.profile.slot).toBe(2)
  })

  it('treats the same id again as the same rider: a retry finds it, and may rename it', async () => {
    const h = await signedInHarness()
    const body = { id: 'anna', name: 'Anna', slot: 1, created_at: '2026-11-01T07:00:00.000Z' }
    expect((await h.as('POST', '/api/profiles', body)).status).toBe(201)
    const retry = await h.as('POST', '/api/profiles', body)
    expect(retry.status).toBe(200)
    expect(retry.body.profile).toMatchObject({ id: 'anna', name: 'Anna', slot: 1 })
    expect((await h.as('POST', '/api/profiles', { ...body, name: 'Anne' })).body.profile.name).toBe('Anne')
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM profiles').get()).toEqual({ n: 1 })
  })

  it('never moves or re-dates a rider through a retry', async () => {
    const h = await signedInHarness()
    await h.as('POST', '/api/profiles', { id: 'anna', name: 'Anna', slot: 1, created_at: '2026-11-01T07:00:00.000Z' })
    for (const change of [{ slot: 2 }, { created_at: '2026-11-02T07:00:00.000Z' }]) {
      const reply = await h.as('POST', '/api/profiles', { id: 'anna', name: 'Anna', slot: 1, created_at: '2026-11-01T07:00:00.000Z', ...change })
      expect(reply.status).toBe(409)
      expect(reply.body).toEqual({ error: { code: 'profile_changed' } })
    }
  })

  it('refuses a slot that is taken, a name that is taken, and a ninth rider', async () => {
    const h = await signedInHarness()
    await h.as('POST', '/api/profiles', { id: 'anna', name: 'Anna', slot: 1 })
    expect((await h.as('POST', '/api/profiles', { id: 'ben', name: 'Ben', slot: 1 })).body).toEqual({ error: { code: 'slot_taken' } })
    expect((await h.as('POST', '/api/profiles', { id: 'ben', name: 'ÁNNA', slot: 2 })).body).toEqual({ error: { code: 'name_taken' } })
    expect((await h.as('POST', '/api/profiles', { id: 'ben', name: 'anna', slot: 2 })).status).toBe(409)
    for (const slot of [2, 3, 4, 5, 6, 7, 8]) expect((await h.as('POST', '/api/profiles', { name: `Rider ${slot}` })).status).toBe(201)
    const ninth = await h.as('POST', '/api/profiles', { name: 'One too many' })
    expect(ninth.status).toBe(409)
    expect(ninth.body).toEqual({ error: { code: 'profiles_full' } })
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM profiles').get()).toEqual({ n: 8 })
  })

  it.each([
    ['a blank name', { name: '   ' }],
    ['a name of 41 characters', { name: 'x'.repeat(41) }],
    ['no name', {}],
    ['a slot of 0', { name: 'Anna', slot: 0 }],
    ['a slot of 9', { name: 'Anna', slot: 9 }],
    ['a slot as text', { name: 'Anna', slot: '1' }],
    ['an id with a slash', { name: 'Anna', id: 'a/b' }],
    ['a date that is not one', { name: 'Anna', created_at: 'yesterday' }],
  ])('refuses %s', async (_name, body) => {
    const h = await signedInHarness()
    expect((await h.as('POST', '/api/profiles', body)).status).toBe(400)
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM profiles').get()).toEqual({ n: 0 })
  })

  it('counts a name in code points, as the client does', async () => {
    const h = await signedInHarness()
    expect((await h.as('POST', '/api/profiles', { name: '🚴'.repeat(40) })).status).toBe(201)
    expect((await h.as('POST', '/api/profiles', { name: '🚴'.repeat(41) })).status).toBe(400)
  })

  it('renames a rider, but not to another rider’s name', async () => {
    const h = await signedInHarness()
    const anna = await h.rider('Anna')
    await h.rider('Ben')
    const renamed = await h.as('PATCH', `/api/profiles/${anna}`, { name: 'Anne' })
    expect(renamed.body.profile).toMatchObject({ id: anna, name: 'Anne', slot: 1 })
    expect((await h.as('PATCH', `/api/profiles/${anna}`, { name: 'ben' })).body).toEqual({ error: { code: 'name_taken' } })
    expect((await h.as('PATCH', `/api/profiles/${anna}`, { name: '' })).status).toBe(400)
    expect((await h.as('PATCH', '/api/profiles/nobody', { name: 'Zed' })).status).toBe(404)
  })

  it('answers 404 not_your_profile for any profile route with an id the household does not have', async () => {
    const h = await signedInHarness()
    const paths: [string, string, unknown?][] = [
      ['GET', '/api/profiles/ghost/changes'],
      ['PUT', '/api/profiles/ghost/details', { base_revision: 0 }],
      ['POST', '/api/profiles/ghost/ftp-entries', { id: 'e', entry_date: '2026-11-01T00:00:00Z', watts: 200 }],
      ['PUT', '/api/profiles/ghost/workouts/w', { base_revision: 0, deleted: true }],
    ]
    for (const [method, path, body] of paths) {
      const reply = await h.as(method, path, body)
      expect(reply.status, path).toBe(404)
      expect(reply.body).toEqual({ error: { code: 'not_your_profile' } })
    }
  })
})
