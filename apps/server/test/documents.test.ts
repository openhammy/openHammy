import { describe, expect, it } from 'vitest'
import { type SignedIn, signedInHarness, workoutDocument } from './helpers'

const workout = (overrides: Record<string, unknown> = {}) => ({
  base_revision: 0,
  name: 'Sweet spot',
  focus: 'Custom',
  detail: 'A workout built by you.',
  document: workoutDocument(),
  ...overrides,
})

const planEntry = (overrides: Record<string, unknown> = {}) => ({
  base_revision: 0,
  day: '2026-11-10',
  workout_source: 'library',
  workout_id: 'sweet-spot',
  name: 'Sweet spot',
  focus: 'Threshold',
  detail: '',
  document: workoutDocument(),
  ride_id: null,
  deleted: false,
  ...overrides,
})

const sweetSpot = {
  source: 'library',
  id: 'sweet-spot',
  name: 'Sweet spot',
  focus: 'Threshold',
  detail: '',
  workout: workoutDocument(),
}

const item = (id: string, overrides: Record<string, unknown> = {}) => ({ id, source: { kind: 'curated', id: 'sweet-spot' }, snapshot: sweetSpot, ...overrides })

const collection = (overrides: Record<string, unknown> = {}) => ({
  base_revision: 0,
  name: 'My block',
  goal: null,
  document: { schemaVersion: 1, about: 'Four weeks', items: [] },
  ...overrides,
})

async function setup(): Promise<{ h: SignedIn; rider: string; path: (kind: string, id: string) => string }> {
  const h = await signedInHarness()
  const rider = await h.rider()
  return { h, rider, path: (kind, id) => `/api/profiles/${rider}/${kind}/${id}` }
}

describe('saved workouts', () => {
  it('creates at revision 1, then changes by compare-and-set', async () => {
    const { h, path } = await setup()
    const created = await h.as('PUT', path('workouts', 'w1'), workout())
    expect(created.status).toBe(200)
    expect(created.body).toEqual({ status: 'ok', revision: 1 })

    const changed = await h.as('PUT', path('workouts', 'w1'), workout({ base_revision: 1, name: 'Sweet spot v2' }))
    expect(changed.body).toEqual({ status: 'ok', revision: 2 })
    const row = h.db.prepare('SELECT name, revision FROM workouts WHERE id = ?').get('w1')
    expect(row).toEqual({ name: 'Sweet spot v2', revision: 2 })
  })

  it('refuses a write from a stale revision, writes nothing and hands back the stored row', async () => {
    const { h, path } = await setup()
    await h.as('PUT', path('workouts', 'w1'), workout())
    await h.as('PUT', path('workouts', 'w1'), workout({ base_revision: 1, name: 'Changed on the laptop' }))
    const stale = await h.as('PUT', path('workouts', 'w1'), workout({ base_revision: 1, name: 'Changed on the phone' }))
    expect(stale.status).toBe(409)
    expect(stale.body.status).toBe('conflict')
    expect(stale.body.current).toMatchObject({ id: 'w1', revision: 2, name: 'Changed on the laptop', deleted_at: null })
    expect(stale.body.current.document).toEqual(workoutDocument())
    expect((h.db.prepare('SELECT name FROM workouts WHERE id = ?').get('w1') as { name: string }).name).toBe('Changed on the laptop')
    // A base from the future can't be forged either.
    expect((await h.as('PUT', path('workouts', 'w1'), workout({ base_revision: 9 }))).status).toBe(409)
  })

  it('deletes by tombstone, which keeps the row, takes a revision and never changes again', async () => {
    const { h, path } = await setup()
    await h.as('PUT', path('workouts', 'w1'), workout())
    const deleted = await h.as('PUT', path('workouts', 'w1'), { base_revision: 1, deleted: true })
    expect(deleted.body).toEqual({ status: 'ok', revision: 2 })
    const row = h.db.prepare('SELECT revision, deleted_at, name FROM workouts WHERE id = ?').get('w1') as { revision: number; deleted_at: string; name: string }
    expect(row.deleted_at).toBe('2026-11-08T10:00:00.000000Z')
    expect(row.name).toBe('Sweet spot')

    // An edit of the tombstone, even from its own revision, gets the tombstone back.
    const edit = await h.as('PUT', path('workouts', 'w1'), workout({ base_revision: 2, name: 'Back from the dead' }))
    expect(edit.status).toBe(409)
    expect(edit.body.current).toMatchObject({ revision: 2, deleted_at: '2026-11-08T10:00:00.000000Z', name: 'Sweet spot' })
    // Deleting twice is a no-op that reports the revision it has.
    const again = await h.as('PUT', path('workouts', 'w1'), { base_revision: 2, deleted: true })
    expect(again.body).toEqual({ status: 'ok', revision: 2 })
    expect(h.db.prepare('SELECT revision FROM workouts WHERE id = ?').get('w1')).toEqual({ revision: 2 })
  })

  it('refuses a delete from a stale revision, and ignores the delete of something it never had', async () => {
    const { h, path } = await setup()
    await h.as('PUT', path('workouts', 'w1'), workout())
    await h.as('PUT', path('workouts', 'w1'), workout({ base_revision: 1, name: 'Edited elsewhere' }))
    const stale = await h.as('PUT', path('workouts', 'w1'), { base_revision: 1, deleted: true })
    expect(stale.status).toBe(409)
    expect(h.db.prepare('SELECT deleted_at FROM workouts WHERE id = ?').get('w1')).toEqual({ deleted_at: null })
    const unknown = await h.as('PUT', path('workouts', 'never'), { base_revision: 0, deleted: true })
    expect(unknown.body).toEqual({ status: 'ok', revision: 0 })
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM workouts WHERE id = 'never'").get()).toEqual({ n: 0 })
  })

  it('creates a workout it never had whatever revision the device names (a restored server)', async () => {
    const { h, path } = await setup()
    const reply = await h.as('PUT', path('workouts', 'w1'), workout({ base_revision: 7 }))
    expect(reply.body).toEqual({ status: 'ok', revision: 1 })
  })

  it('keeps each rider’s workouts apart', async () => {
    const { h, path } = await setup()
    const ben = await h.rider('Ben')
    await h.as('PUT', path('workouts', 'w1'), workout())
    const other = await h.as('PUT', `/api/profiles/${ben}/workouts/w1`, workout({ name: 'Ben’s own' }))
    expect(other.body).toEqual({ status: 'ok', revision: 1 })
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM workouts').get()).toEqual({ n: 2 })
  })

  it.each([
    ['a document that is not a workout', { document: { hello: 'world' } }],
    ['a workout of a newer version', { document: { schemaVersion: 2, structure: {} } }],
    ['no document', { document: undefined }],
    ['a blank name', { name: '  ' }],
    ['a name that is too long', { name: 'x'.repeat(201) }],
    ['a base revision that is not a number', { base_revision: '1' }],
    ['a negative base revision', { base_revision: -1 }],
    ['deleted as text', { deleted: 'yes' }],
  ])('refuses %s', async (_name, change) => {
    const { h, path } = await setup()
    const reply = await h.as('PUT', path('workouts', 'w1'), workout(change))
    expect(reply.status).toBe(400)
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM workouts').get()).toEqual({ n: 0 })
  })

  it('refuses an id with odd characters and a body that is not JSON', async () => {
    const { h, path } = await setup()
    expect((await h.as('PUT', path('workouts', 'a b'), workout())).status).toBe(400)
    const raw = await h.app.request(`http://openhammy.test${path('workouts', 'w1')}`, {
      method: 'PUT',
      headers: { cookie: h.cookie, 'sec-fetch-site': 'same-origin' },
      body: '{nope',
    })
    expect(raw.status).toBe(400)
  })

  it('refuses a body over the size limit', async () => {
    const { h, path } = await setup()
    const huge = await h.as('PUT', path('workouts', 'w1'), workout({ detail: 'x'.repeat(2_000_000) }))
    expect(huge.status).toBe(413)
  })
})

describe('plan entries', () => {
  it('creates, moves and removes an entry through compare-and-set', async () => {
    const { h, path } = await setup()
    expect((await h.as('PUT', path('plan-entries', 'p1'), planEntry())).body).toEqual({ status: 'ok', revision: 1 })
    expect((await h.as('PUT', path('plan-entries', 'p1'), planEntry({ base_revision: 1, day: '2026-11-12' }))).body).toEqual({ status: 'ok', revision: 2 })
    expect((await h.as('PUT', path('plan-entries', 'p1'), planEntry({ base_revision: 2, day: '2026-11-12', deleted: true }))).body).toEqual({ status: 'ok', revision: 3 })
    const row = h.db.prepare('SELECT day, deleted_at, name FROM plan_entries').get() as { day: string; deleted_at: string; name: string }
    expect(row).toEqual({ day: '2026-11-12', deleted_at: '2026-11-08T10:00:00.000000Z', name: 'Sweet spot' })
  })

  it('hands back the stored entry on a stale write', async () => {
    const { h, path } = await setup()
    await h.as('PUT', path('plan-entries', 'p1'), planEntry())
    await h.as('PUT', path('plan-entries', 'p1'), planEntry({ base_revision: 1, day: '2026-11-12' }))
    const stale = await h.as('PUT', path('plan-entries', 'p1'), planEntry({ base_revision: 1, day: '2026-11-14' }))
    expect(stale.status).toBe(409)
    expect(stale.body.current).toMatchObject({ id: 'p1', revision: 2, day: '2026-11-12', workout_source: 'library', ride_id: null, schema_version: 1 })
  })

  it('never changes a removed entry again: a write gets the tombstone back, a second removal is a no-op', async () => {
    const { h, path } = await setup()
    await h.as('PUT', path('plan-entries', 'p1'), planEntry())
    await h.as('PUT', path('plan-entries', 'p1'), planEntry({ base_revision: 1, deleted: true }))
    const move = await h.as('PUT', path('plan-entries', 'p1'), planEntry({ base_revision: 2, day: '2026-11-20' }))
    expect(move.status).toBe(409)
    expect(move.body.current).toMatchObject({ revision: 2, day: '2026-11-10' })
    expect(move.body.current.deleted_at).not.toBeNull()
    expect((await h.as('PUT', path('plan-entries', 'p1'), planEntry({ base_revision: 1, deleted: true }))).body).toEqual({ status: 'ok', revision: 2 })
    expect(h.db.prepare('SELECT day, revision FROM plan_entries').get()).toEqual({ day: '2026-11-10', revision: 2 })
  })

  it('can create an entry that is already removed, so a device that removed it before syncing is understood', async () => {
    const { h, path } = await setup()
    expect((await h.as('PUT', path('plan-entries', 'p1'), planEntry({ deleted: true }))).body).toEqual({ status: 'ok', revision: 1 })
    expect(h.db.prepare('SELECT deleted_at IS NOT NULL AS removed FROM plan_entries').get()).toEqual({ removed: 1 })
  })

  it('lets a ride ride at most one live entry', async () => {
    const { h, path } = await setup()
    await h.as('PUT', path('plan-entries', 'p1'), planEntry({ ride_id: 'ride-1' }))
    const second = await h.as('PUT', path('plan-entries', 'p2'), planEntry({ ride_id: 'ride-1', day: '2026-11-11' }))
    expect(second.status).toBe(409)
    expect(second.body).toEqual({ error: { code: 'ride_already_planned' } })
    // Moving the same entry keeps its ride; a removed entry frees the ride.
    expect((await h.as('PUT', path('plan-entries', 'p1'), planEntry({ base_revision: 1, ride_id: 'ride-1', day: '2026-11-12' }))).body.status).toBe('ok')
    await h.as('PUT', path('plan-entries', 'p1'), planEntry({ base_revision: 2, ride_id: 'ride-1', deleted: true }))
    expect((await h.as('PUT', path('plan-entries', 'p2'), planEntry({ ride_id: 'ride-1', day: '2026-11-11' }))).body.status).toBe('ok')
  })

  it('keeps a collection origin while the workout stays, drops it when another workout replaces it, and clears it on request', async () => {
    const { h, path } = await setup()
    const origin = (id: string) => h.db.prepare('SELECT collection_id, collection_item_id FROM plan_entries WHERE id = ?').get(id)
    await h.as('PUT', path('plan-entries', 'p1'), planEntry({ origin: { collection_id: 'col-1', item_id: 'item-3' } }))
    expect(origin('p1')).toEqual({ collection_id: 'col-1', collection_item_id: 'item-3' })
    // No origin sent (an older client): kept while the workout is the same.
    await h.as('PUT', path('plan-entries', 'p1'), planEntry({ base_revision: 1, day: '2026-11-12' }))
    expect(origin('p1')).toEqual({ collection_id: 'col-1', collection_item_id: 'item-3' })
    // Swapped for another workout: dropped.
    await h.as('PUT', path('plan-entries', 'p1'), planEntry({ base_revision: 2, workout_id: 'over-unders' }))
    expect(origin('p1')).toEqual({ collection_id: null, collection_item_id: null })
    // Set again, then cleared with {}.
    await h.as('PUT', path('plan-entries', 'p1'), planEntry({ base_revision: 3, workout_id: 'over-unders', origin: { collection_id: 'col-2' } }))
    expect(origin('p1')).toEqual({ collection_id: 'col-2', collection_item_id: null })
    await h.as('PUT', path('plan-entries', 'p1'), planEntry({ base_revision: 4, workout_id: 'over-unders', origin: {} }))
    expect(origin('p1')).toEqual({ collection_id: null, collection_item_id: null })
  })

  it.each([
    ['a day that does not exist', { day: '2026-02-30' }],
    ['a day with a time', { day: '2026-11-10T08:00' }],
    ['an unknown source', { workout_source: 'imported' }],
    ['a workout id that is empty', { workout_id: '' }],
    ['a document that is not a workout', { document: { nope: true } }],
    ['a ride id with odd characters', { ride_id: 'a b' }],
  ])('refuses %s', async (_name, change) => {
    const { h, path } = await setup()
    expect((await h.as('PUT', path('plan-entries', 'p1'), planEntry(change))).status).toBe(400)
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM plan_entries').get()).toEqual({ n: 0 })
  })
})

describe('custom collections', () => {
  it('follows the workouts’ rules: compare-and-set, tombstones that stay', async () => {
    const { h, path } = await setup()
    expect((await h.as('PUT', path('collections', 'c1'), collection())).body).toEqual({ status: 'ok', revision: 1 })
    const stale = await h.as('PUT', path('collections', 'c1'), collection({ base_revision: 0, name: 'Other' }))
    expect(stale.status).toBe(409)
    expect(stale.body.current).toMatchObject({ id: 'c1', revision: 1, name: 'My block', goal: null, document: { about: 'Four weeks', items: [] } })
    expect((await h.as('PUT', path('collections', 'c1'), collection({ base_revision: 1, goal: 'endurance' }))).body).toEqual({ status: 'ok', revision: 2 })
    expect((await h.as('PUT', path('collections', 'c1'), { base_revision: 2, deleted: true })).body).toEqual({ status: 'ok', revision: 3 })
    const back = await h.as('PUT', path('collections', 'c1'), collection({ base_revision: 3 }))
    expect(back.status).toBe(409)
    expect(back.body.current.deleted_at).not.toBeNull()
  })

  it('keeps the items of a collection and hands them back as stored', async () => {
    const { h, path } = await setup()
    const items = [item('0F1E2D3C-0000-4000-8000-000000000001'), item('0F1E2D3C-0000-4000-8000-000000000002', { isEdited: true })]
    const reply = await h.as('PUT', path('collections', 'c1'), collection({ goal: 'raise_ftp', document: { schemaVersion: 1, about: '', items } }))
    expect(reply.body).toEqual({ status: 'ok', revision: 1 })
    const stale = await h.as('PUT', path('collections', 'c1'), collection({ base_revision: 0 }))
    expect(stale.body.current.goal).toBe('raise_ftp')
    expect(stale.body.current.document.items).toEqual(items)
  })

  it('deletes by tombstone: the row stays with its last content, changes nothing again, and a delete of one it never had stores nothing', async () => {
    const { h, path } = await setup()
    await h.as('PUT', path('collections', 'c1'), collection({ document: { schemaVersion: 1, about: 'Keep', items: [item('i1')] } }))
    const deleted = await h.as('PUT', path('collections', 'c1'), { base_revision: 1, deleted: true })
    expect(deleted.body).toEqual({ status: 'ok', revision: 2 })
    const row = h.db.prepare('SELECT revision, deleted_at, name, document FROM collections WHERE id = ?').get('c1') as { revision: number; deleted_at: string; name: string; document: string }
    expect(row.deleted_at).toBe('2026-11-08T10:00:00.000000Z')
    expect(row.name).toBe('My block')
    expect(JSON.parse(row.document).about).toBe('Keep')
    // Deleting twice is a no-op that reports the revision it has; a stale delete of a live one is a conflict.
    expect((await h.as('PUT', path('collections', 'c1'), { base_revision: 2, deleted: true })).body).toEqual({ status: 'ok', revision: 2 })
    await h.as('PUT', path('collections', 'c2'), collection())
    await h.as('PUT', path('collections', 'c2'), collection({ base_revision: 1, name: 'Edited elsewhere' }))
    expect((await h.as('PUT', path('collections', 'c2'), { base_revision: 1, deleted: true })).status).toBe(409)
    expect((await h.as('PUT', path('collections', 'never'), { base_revision: 0, deleted: true })).body).toEqual({ status: 'ok', revision: 0 })
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM collections WHERE id = 'never'").get()).toEqual({ n: 0 })
  })

  it('creates a collection it never had whatever revision the device names, and keeps each rider’s apart', async () => {
    const { h, path } = await setup()
    const ben = await h.rider('Ben')
    expect((await h.as('PUT', path('collections', 'c1'), collection({ base_revision: 5 }))).body).toEqual({ status: 'ok', revision: 1 })
    expect((await h.as('PUT', `/api/profiles/${ben}/collections/c1`, collection({ name: 'Ben’s own' }))).body).toEqual({ status: 'ok', revision: 1 })
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM collections').get()).toEqual({ n: 2 })
  })

  it('stores a document of a newer layout as it came and tells the feed which layout it is', async () => {
    const { h, path } = await setup()
    const newer = { schemaVersion: 2, blocks: [{ anything: true }] }
    expect((await h.as('PUT', path('collections', 'c1'), collection({ document: newer }))).body).toEqual({ status: 'ok', revision: 1 })
    const stale = await h.as('PUT', path('collections', 'c1'), collection({ base_revision: 0 }))
    expect(stale.body.current).toMatchObject({ document: newer })
  })

  it.each([
    ['a name over 60 characters', { name: 'x'.repeat(61) }],
    ['a blank name', { name: '   ' }],
    ['a goal that is not a key', { goal: 'Get Fast!' }],
    ['a document that is a list', { document: [] }],
    ['a document over 1 MB', { document: { schemaVersion: 1, items: [], text: 'x'.repeat(1_100_000) } }],
    ['a layout version that is not a number', { document: { schemaVersion: 'one', items: [] } }],
    ['a layout version below 1', { document: { schemaVersion: 0, items: [] } }],
    ['a document with no items', { document: { schemaVersion: 1, about: '' } }],
    ['a description over 500 characters', { document: { schemaVersion: 1, about: 'x'.repeat(501), items: [] } }],
    ['more than 100 items', { document: { schemaVersion: 1, about: '', items: Array.from({ length: 101 }, (_, index) => item(`i${index}`)) } }],
    ['two items with one id', { document: { schemaVersion: 1, about: '', items: [item('i1'), item('i1')] } }],
    ['an item with no workout copy', { document: { schemaVersion: 1, about: '', items: [{ id: 'i1', source: { kind: 'curated', id: 'sweet-spot' } }] } }],
    ['an item from an unknown kind of source', { document: { schemaVersion: 1, about: '', items: [item('i1', { source: { kind: 'import', id: 'x' } })] } }],
    ['an item whose workout is not a workout', { document: { schemaVersion: 1, about: '', items: [item('i1', { snapshot: { ...sweetSpot, workout: { nope: true } } })] } }],
    ['a base revision that is not a number', { base_revision: '1' }],
  ])('refuses %s', async (_name, change) => {
    const { h, path } = await setup()
    expect([400, 413]).toContain((await h.as('PUT', path('collections', 'c1'), collection(change))).status)
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM collections').get()).toEqual({ n: 0 })
  })

  it('refuses an id with odd characters and a body that is not JSON', async () => {
    const { h, path } = await setup()
    expect((await h.as('PUT', path('collections', 'a b'), collection())).status).toBe(400)
    const raw = await h.app.request(`http://openhammy.test${path('collections', 'c1')}`, { method: 'PUT', headers: { cookie: h.cookie, 'sec-fetch-site': 'same-origin' }, body: '{nope' })
    expect(raw.status).toBe(400)
  })

  it('reaches the changes feed, tombstones included', async () => {
    const { h, rider, path } = await setup()
    await h.as('PUT', path('collections', 'c1'), collection({ document: { schemaVersion: 1, about: 'A', items: [item('i1')] } }))
    await h.as('PUT', path('collections', 'c2'), collection({ name: 'Gone' }))
    await h.as('PUT', path('collections', 'c2'), { base_revision: 1, deleted: true })
    const feed = await h.as('GET', `/api/profiles/${rider}/changes?after=0`)
    const rows = feed.body.changes.filter((change: { kind: string }) => change.kind === 'collection')
    expect(rows.map((row: { id: string; revision: number; deleted_at: string | null }) => [row.id, row.revision, row.deleted_at !== null])).toEqual([
      ['c1', 1, false],
      ['c2', 2, true],
    ])
    expect(rows[0].document.items).toHaveLength(1)
  })
})
