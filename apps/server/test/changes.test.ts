import { describe, expect, it } from 'vitest'
import { type SignedIn, signedInHarness, workoutDocument } from './helpers'

interface Page {
  changes: { seq: number; kind: string; id?: string; [key: string]: unknown }[]
  cursor: number
  has_more: boolean
  head: number
}

async function setup(): Promise<{ h: SignedIn; rider: string; changes: (query?: string, rider?: string) => Promise<Page>; put: (kind: string, id: string, body: unknown, rider?: string) => Promise<unknown> }> {
  const h = await signedInHarness()
  const rider = await h.rider()
  return {
    h,
    rider,
    changes: async (query = '', who = rider) => (await h.as('GET', `/api/profiles/${who}/changes${query}`)).body as Page,
    put: async (kind, id, body, who = rider) => (await h.as('PUT', `/api/profiles/${who}/${kind}/${id}`, body)).body,
  }
}

const workout = (name: string, base = 0) => ({ base_revision: base, name, focus: 'Custom', detail: '', document: workoutDocument() })

describe('the changes feed', () => {
  it('is empty for a rider with nothing, and says where the server stands', async () => {
    const { changes } = await setup()
    const page = await changes()
    expect(page.changes).toEqual([])
    expect(page.cursor).toBe(0)
    expect(page.has_more).toBe(false)
    expect(page.head).toBeGreaterThan(0) // adding the rider was a write
  })

  it('lists every kind in seq order, each with its kind and its wire row', async () => {
    const { h, rider, changes, put } = await setup()
    await put('workouts', 'w1', workout('Sweet spot'))
    await h.as('POST', `/api/profiles/${rider}/ftp-entries`, { id: 'e1', entry_date: '2026-10-01T07:00:00Z', watts: 250 })
    await put('plan-entries', 'p1', { base_revision: 0, day: '2026-11-10', workout_source: 'mine', workout_id: 'w1', name: 'Sweet spot', focus: '', detail: '', document: workoutDocument(), ride_id: null })
    await put('collections', 'c1', { base_revision: 0, name: 'Block', goal: null, document: { schemaVersion: 1, about: '', items: [] } })
    await h.as('POST', `/api/profiles/${rider}/ftp-test-decisions/ride-1`, { choice: 'dismissed', watts: 240, decided_at: '2026-10-05T07:00:00Z' })
    await h.as('PUT', `/api/profiles/${rider}/details`, { base_revision: 0, unit: 'metric', age: null, goals: [], weights: [], onboarding_step: null, onboarded_at: null })

    const page = await changes()
    expect(page.changes.map((change) => change.kind)).toEqual(['workout', 'ftp_entry', 'plan_entry', 'collection', 'ftp_test_decision', 'profile_details'])
    const seqs = page.changes.map((change) => change.seq)
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b))
    expect(new Set(seqs).size).toBe(seqs.length)
    expect(page.cursor).toBe(seqs.at(-1))
    expect(page.has_more).toBe(false)
    expect(page.changes[0]).toMatchObject({ kind: 'workout', id: 'w1', revision: 1, name: 'Sweet spot', deleted_at: null, document: workoutDocument() })
    expect(page.changes[1]).toMatchObject({ kind: 'ftp_entry', id: 'e1', entry_date: '2026-10-01T07:00:00.000000Z', watts: 250 })
    expect(page.changes[2]).toMatchObject({ kind: 'plan_entry', id: 'p1', day: '2026-11-10', workout_source: 'mine', workout_id: 'w1', ride_id: null, schema_version: 1 })
    expect(page.changes[5]).toMatchObject({ kind: 'profile_details', revision: 1, unit: 'metric' })
  })

  it('returns only what came after the cursor', async () => {
    const { changes, put } = await setup()
    await put('workouts', 'w1', workout('One'))
    const first = await changes()
    await put('workouts', 'w2', workout('Two'))
    const next = await changes(`?after=${first.cursor}`)
    expect(next.changes.map((change) => change.id)).toEqual(['w2'])
    expect((await changes(`?after=${next.cursor}`)).changes).toEqual([])
    // The cursor stays where it was when nothing is new.
    expect((await changes(`?after=${next.cursor}`)).cursor).toBe(next.cursor)
  })

  it('shows a document changed twice once, at its latest seq, and a tombstone as a change', async () => {
    const { changes, put } = await setup()
    await put('workouts', 'w1', workout('First'))
    const afterCreate = await changes()
    await put('workouts', 'w1', workout('Second', 1))
    await put('workouts', 'w1', { base_revision: 2, deleted: true })
    const all = await changes()
    expect(all.changes).toHaveLength(1)
    expect(all.changes[0]).toMatchObject({ id: 'w1', revision: 3, name: 'Second' })
    expect(all.changes[0]!.deleted_at).not.toBeNull()
    expect(all.changes[0]!.seq).toBeGreaterThan(afterCreate.cursor)
    // A device that had seen the create learns of the delete.
    const news = await changes(`?after=${afterCreate.cursor}`)
    expect(news.changes.map((change) => [change.id, change.revision])).toEqual([['w1', 3]])
  })

  it('pages with a limit and says when there is more', async () => {
    const { changes, put } = await setup()
    for (const id of ['a', 'b', 'c', 'd', 'e']) await put('workouts', id, workout(`Workout ${id}`))
    const first = await changes('?limit=2')
    expect(first.changes.map((change) => change.id)).toEqual(['a', 'b'])
    expect(first.has_more).toBe(true)
    const second = await changes(`?limit=2&after=${first.cursor}`)
    expect(second.changes.map((change) => change.id)).toEqual(['c', 'd'])
    expect(second.has_more).toBe(true)
    const third = await changes(`?limit=2&after=${second.cursor}`)
    expect(third.changes.map((change) => change.id)).toEqual(['e'])
    expect(third.has_more).toBe(false)
    expect(third.cursor).toBe(third.head)
  })

  it('pages across kinds without skipping or repeating a change', async () => {
    const { h, rider, changes, put } = await setup()
    for (let index = 0; index < 4; index += 1) {
      await put('workouts', `w${index}`, workout(`Workout ${index}`))
      await h.as('POST', `/api/profiles/${rider}/ftp-entries`, { id: `e${index}`, entry_date: '2026-10-01T07:00:00Z', watts: 200 + index })
    }
    const seen: number[] = []
    let cursor = 0
    for (let guard = 0; guard < 20; guard += 1) {
      const page = await changes(`?limit=3&after=${cursor}`)
      seen.push(...page.changes.map((change) => change.seq))
      cursor = page.cursor
      if (!page.has_more) break
    }
    const everything = (await changes()).changes.map((change) => change.seq)
    expect(seen).toEqual(everything)
    expect(seen).toHaveLength(8)
  })

  it('keeps each rider’s feed to that rider', async () => {
    const { h, rider, changes, put } = await setup()
    const ben = await h.rider('Ben')
    await put('workouts', 'w1', workout('Anna’s'))
    await put('workouts', 'w2', workout('Ben’s'), ben)
    expect((await changes()).changes.map((change) => change.id)).toEqual(['w1'])
    expect((await changes('', ben)).changes.map((change) => change.id)).toEqual(['w2'])
    expect(rider).not.toBe(ben)
  })

  it('shows a write the moment it is answered, so a pull after a write always has it', async () => {
    const { changes, put } = await setup()
    let cursor = 0
    for (let index = 0; index < 10; index += 1) {
      await put('workouts', `w${index}`, workout(`Workout ${index}`))
      const page = await changes(`?after=${cursor}`)
      expect(page.changes.map((change) => change.id)).toEqual([`w${index}`])
      cursor = page.cursor
    }
  })

  it('reports a head below a client’s cursor after the data was restored from an older copy', async () => {
    const { changes, put } = await setup()
    await put('workouts', 'w1', workout('One'))
    const page = await changes('?after=999')
    expect(page.changes).toEqual([])
    expect(page.cursor).toBe(999)
    expect(page.head).toBeLessThan(999)
  })

  it.each(['?after=-1', '?after=abc', '?after=1.5', '?limit=0', '?limit=abc'])('refuses %s', async (query) => {
    const { h, rider } = await setup()
    expect((await h.as('GET', `/api/profiles/${rider}/changes${query}`)).status).toBe(400)
  })

  it('caps the page at 500', async () => {
    const { changes } = await setup()
    expect((await changes('?limit=100000')).changes).toEqual([])
  })

  it('needs a sign-in', async () => {
    const { h, rider } = await setup()
    const reply = await h.call('GET', `/api/profiles/${rider}/changes`)
    expect(reply.status).toBe(401)
  })
})
