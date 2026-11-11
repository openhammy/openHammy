import { beforeEach, describe, expect, it } from 'vitest'
import { BackendError } from '../auth/backend'
import {
  type CollectionSources,
  type CustomCollection,
  addItem,
  collectionDocument,
  curatedSource,
  createCollection,
  deleteCollection,
  editCollection,
  makeSources,
  maximumNameLength,
  renameCollection,
  setCollectionGoal,
} from '@openhammy/domain'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { CollectionStore, conflictName } from './collectionStore'
import { FakeLibrary } from './fakeLibrary'

// A rider's own collections through the store: pushed and pulled like saved workouts, each one a single
// record whose edit on two devices is kept twice (a "(conflict copy)"), a delete reaches every device, and a
// collection this version can't read is counted and left alone. Ports of the scenarios of the iPhone app's
// `CollectionSyncTests` that a request-and-response client has.

const profile = 'rider-a'
let backend: FakeLibrary
let counter: number
const sources: CollectionSources = makeSources({ curated: catalog.library })
const curated = (): string => catalog.library[0]!.id

const id = (number: number): string => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const newId = (): string => id(++counter)

/** A device: a store of its own on the shared account. */
function device(): CollectionStore {
  return new CollectionStore({ backend, profileId: profile, newId })
}

async function loaded(store = device()): Promise<CollectionStore> {
  await store.load()
  return store
}

/** Makes a collection of `items` copies of a curated workout, the way the Library does. */
async function create(store: CollectionStore, name: string, goal: string | null = 'raise_ftp', items = 1): Promise<CustomCollection> {
  const outcome = await store.mutate((list) => {
    let { collections, collection } = createCollection(list, { name, about: 'Six weeks.', goal, id: newId() })
    for (let index = 0; index < items; index += 1) {
      const added = addItem(collection, curatedSource(curated()), sources, { id: newId() })
      collection = added.collection
    }
    collections = collections.map((candidate) => (candidate.id === collection.id ? collection : candidate))
    return { collections, value: collection }
  }, sources)
  if (outcome.kind !== 'ok') throw new Error(outcome.message)
  return outcome.value
}

const rename = (store: CollectionStore, collectionId: string, name: string) =>
  store.mutate((list) => ({ collections: editCollection(list, collectionId, (collection) => renameCollection(collection, name)), value: undefined }), sources)

const names = (store: CollectionStore): string[] => store.getState().collections.map((collection) => collection.name).sort()

beforeEach(() => {
  backend = new FakeLibrary()
  counter = 0
})

describe('a collection an AI app made', () => {
  it('stays marked through a rename and a reload, and a collection made by hand has no mark', async () => {
    backend.seedCollection(profile, { id: 'from-ai', name: 'From an AI', madeBy: 'ai' })
    backend.seedCollection(profile, { id: 'by-hand', name: 'By hand', madeBy: null })
    const store = await loaded()
    expect(store.getState().collections.map((collection) => [collection.id, collection.madeBy])).toEqual([
      ['from-ai', 'ai'],
      ['by-hand', undefined],
    ])
    expect((await rename(store, 'from-ai', 'Renamed')).kind).toBe('ok')
    expect(store.find('from-ai')).toMatchObject({ name: 'Renamed', madeBy: 'ai' })
    // The account still says who began it, so another device sees the mark too.
    expect(backend.collectionRow(profile, 'from-ai')).toMatchObject({ revision: 2, madeBy: 'ai' })
    expect((await loaded()).find('from-ai')?.madeBy).toBe('ai')
  })
})

describe('reaching other devices', () => {
  it('a collection reaches another device and then stays quiet', async () => {
    const a = await loaded()
    const made = await create(a, 'Build FTP', 'raise_ftp', 3)
    expect(backend.collectionRow(profile, made.id)?.revision).toBe(1)
    expect((backend.collectionRow(profile, made.id)?.document as { items: unknown[] }).items).toHaveLength(3)

    const b = await loaded()
    // Every field came through, items included.
    expect(b.getState().collections).toEqual([made])
    expect(b.getState().hidden).toBe(0)

    backend.calls = []
    await a.load()
    await b.load()
    expect(backend.calls.filter((call) => call.startsWith('pushCollection'))).toEqual([])
  })

  it('an edit on one device reaches the other and is not a copy', async () => {
    const a = await loaded()
    const made = await create(a, 'Build FTP')
    const b = await loaded()
    await rename(a, made.id, 'Build FTP v2')
    await a.mutate((list) => ({ collections: editCollection(list, made.id, (collection) => setCollectionGoal(collection, null)), value: undefined }), sources)
    expect(backend.collectionRow(profile, made.id)?.revision).toBe(3)
    expect(backend.collectionRow(profile, made.id)?.goal).toBeNull()

    await b.load()
    expect(b.getState().collections.map((collection) => collection.name)).toEqual(['Build FTP v2'])
    expect(b.getState().collections[0]?.goal).toBeNull() // a cleared goal travels too
    expect(backend.collectionRows.size).toBe(1)
  })

  it('a collection already here with the same content is not added or copied again', async () => {
    const a = await loaded()
    const made = await create(a, 'Build FTP')
    const again = await loaded(device())
    expect(again.getState().collections).toEqual([made])
    // A store that lost what it remembered meets the same content: no conflict, no copy.
    const outcome = await again.mutate((list) => ({ collections: list.map((collection) => ({ ...collection })), value: undefined }), sources)
    expect(outcome.kind).toBe('ok')
    expect(backend.collectionRows.size).toBe(1)
  })

  it('refreshes the saved copies of the collections a change touched', async () => {
    const a = await loaded()
    const made = await create(a, 'Build FTP')
    const stale = { ...made, items: made.items.map((item) => ({ ...item, snapshot: { ...item.snapshot, name: 'Old name' } })) }
    await a.mutate((list) => ({ collections: list.map((collection) => (collection.id === made.id ? stale : collection)), value: undefined }), sources)
    const row = backend.collectionRow(profile, made.id)!
    expect(JSON.stringify(row.document)).not.toContain('Old name')
  })
})

describe('both devices edit: keep both', () => {
  it('the same collection edited on two devices is kept twice', async () => {
    const a = await loaded()
    const made = await create(a, 'Build FTP')
    const b = await loaded()

    await rename(a, made.id, 'Build FTP (A)')
    const conflict = await rename(b, made.id, 'Build FTP (B)')
    expect(conflict.kind === 'ok' && conflict.notice).toContain("'Build FTP (B)' was changed on another device first, so your edit is saved as 'Build FTP (B) (conflict copy)'")
    await a.load()

    const expected = ['Build FTP (A)', 'Build FTP (B) (conflict copy)']
    expect(names(a)).toEqual(expected)
    expect(names(b)).toEqual(expected)
    // The account's version kept the id; B's edit is a new collection that syncs like any other.
    const onA = a.getState().collections
    expect(onA.find((collection) => collection.id === made.id)?.name).toBe('Build FTP (A)')
    const copy = onA.find((collection) => collection.name.endsWith('(conflict copy)'))!
    expect(copy.id).not.toBe(made.id)
    const original = onA.find((collection) => collection.id === made.id)!
    expect(new Set(copy.items.map((item) => item.id)).size).toBe(copy.items.length)
    expect(copy.items.some((item) => original.items.some((other) => other.id === item.id))).toBe(false)
    expect(backend.collectionRows.size).toBe(2)
    backend.calls = []
    await a.load()
    await b.load()
    expect(backend.calls.filter((call) => call.startsWith('pushCollection'))).toEqual([])
  })

  it('a long name still gets the conflict copy suffix within the name limit', async () => {
    const a = await loaded()
    const long = 'x'.repeat(maximumNameLength)
    const made = await create(a, long)
    const b = await loaded()
    await rename(a, made.id, `${long.slice(0, -1)}A`)
    const conflict = await rename(b, made.id, `${long.slice(0, -1)}B`)
    expect(conflict.kind).toBe('ok')
    const copy = b.getState().collections.find((collection) => collection.name.endsWith('(conflict copy)'))!
    expect([...copy.name].length).toBeLessThanOrEqual(maximumNameLength)
    expect(copy.name).toBe(conflictName(`${long.slice(0, -1)}B`.slice(0, maximumNameLength - ' (conflict copy)'.length)))
  })

  it('a collection edited here and deleted there survives as a copy', async () => {
    const a = await loaded()
    const made = await create(a, 'Build FTP')
    const b = await loaded()
    await a.mutate((list) => ({ collections: deleteCollection(list, made.id), value: undefined }), sources)
    const outcome = await rename(b, made.id, 'Build FTP edited')
    expect(outcome.kind === 'ok' && outcome.notice).toContain('was deleted on another device')
    expect(b.getState().collections.map((collection) => collection.name)).toEqual(['Build FTP edited (conflict copy)'])
    await a.load()
    expect(names(a)).toEqual(['Build FTP edited (conflict copy)'])
  })

  it('a collection deleted here and edited there comes back', async () => {
    const a = await loaded()
    const made = await create(a, 'Build FTP')
    const b = await loaded()
    await rename(b, made.id, 'Build FTP v2')
    const outcome = await a.mutate((list) => ({ collections: deleteCollection(list, made.id), value: undefined }), sources) // the delete meets B's newer edit: the edit wins
    expect(outcome.kind === 'ok' && outcome.notice).toContain('was changed on another device, so it was kept')
    expect(names(a)).toEqual(['Build FTP v2'])
    expect(backend.collectionRow(profile, made.id)?.deletedAt).toBeNull()
  })
})

describe('deleting', () => {
  it('a delete is a tombstone that the other device follows', async () => {
    const a = await loaded()
    const gone = await create(a, 'Delete me')
    const keep = await create(a, 'Keep me')
    const b = await loaded()
    expect(names(b)).toEqual(['Delete me', 'Keep me'])

    await a.mutate((list) => ({ collections: deleteCollection(list, gone.id), value: undefined }), sources)
    // The row stays, with its last content, so a device that was offline learns of it.
    expect(backend.collectionRow(profile, gone.id)?.deletedAt).not.toBeNull()
    expect(backend.collectionRow(profile, gone.id)?.name).toBe('Delete me')

    await b.load()
    expect(b.getState().collections.map((collection) => collection.id)).toEqual([keep.id])
    // Nothing goes back up, and a second look changes nothing.
    backend.calls = []
    await b.load()
    expect(backend.calls.filter((call) => call.startsWith('pushCollection'))).toEqual([])
  })

  it('deleting a collection the account never saw sends nothing', async () => {
    const a = await loaded()
    const made = await create(a, 'Short-lived')
    // It never reached the account: forget the revision as a store that lost the answer would.
    backend.collectionRows.clear()
    await a.load()
    expect(a.getState().collections).toEqual([])
    backend.calls = []
    const outcome = await a.mutate((list) => ({ collections: list, value: made.id }), sources)
    expect(outcome.kind).toBe('ok')
    expect(backend.calls.filter((call) => call.startsWith('pushCollection'))).toEqual([])
  })

  it('a refresh that read the account before a write finished does not undo it', async () => {
    const a = await loaded()
    const made = await create(a, 'Build FTP')
    const push = backend.pushCollection.bind(backend)
    const fetch = backend.fetchCollections.bind(backend)
    let renaming: Promise<unknown> = Promise.resolve()
    let refresh: Promise<void> = Promise.resolve()
    // The refresh starts while the rename is being sent and reads the account before the rename lands; its
    // answer arrives only after the rename has finished.
    backend.pushCollection = (...args) => {
      backend.pushCollection = push
      backend.fetchCollections = async (profileId) => {
        backend.fetchCollections = fetch
        const rows = (await fetch(profileId)).map((row) => ({ ...row }))
        await renaming
        return rows
      }
      refresh = a.load()
      return push(...args)
    }
    renaming = rename(a, made.id, 'Renamed')
    expect(((await renaming) as { kind: string }).kind).toBe('ok')
    await refresh
    expect(names(a)).toEqual(['Renamed'])
    expect((await rename(a, made.id, 'Again')).kind).toBe('ok')
    expect(names(a)).toEqual(['Again'])
    expect(backend.collectionRow(profile, made.id)?.name).toBe('Again')
  })
})

describe('failing', () => {
  it('a failed push says why, writes nothing and shows what the account has', async () => {
    const a = await loaded()
    const made = await create(a, 'Build FTP')
    backend.failNext.set('pushCollection', new BackendError('network'))
    const outcome = await rename(a, made.id, 'Renamed')
    expect(outcome).toEqual({ kind: 'failed', message: "Can't reach openHammy. Check your connection and try again." })
    expect(a.getState().collections.map((collection) => collection.name)).toEqual(['Build FTP'])
    expect(backend.collectionRow(profile, made.id)?.name).toBe('Build FTP')
  })

  it('a change that is not allowed is refused before anything is sent', async () => {
    const a = await loaded()
    backend.calls = []
    const outcome = await a.mutate((list) => ({ collections: createCollection(list, { name: '   ' }).collections, value: undefined }), sources)
    expect(outcome).toEqual({ kind: 'failed', message: 'A collection needs a name of up to 60 characters.' })
    expect(backend.calls).toEqual([])
  })

  it('says so when the collections cannot be read, and keeps the list on a failed refresh', async () => {
    backend.failNext.set('fetchCollections', new BackendError('network'))
    const a = device()
    await a.load()
    expect(a.getState().status).toBe('failed')
    await create(await loaded(), 'Build FTP')
    await a.load()
    expect(a.getState().status).toBe('ready')
    backend.failNext.set('fetchCollections', new BackendError('network'))
    await a.load()
    expect(a.getState().status).toBe('ready')
    expect(a.getState().error).toContain("Can't reach openHammy")
    expect(a.getState().collections).toHaveLength(1)
  })

  it('waits for the collections to load before it changes any', async () => {
    const a = device()
    const outcome = await rename(a, id(1), 'Too early')
    expect(outcome).toEqual({ kind: 'failed', message: "Your collections aren't loaded yet." })
  })
})

describe('what this version cannot keep', () => {
  it('a collection from a newer layout, or one it cannot read, is counted and left alone', async () => {
    const a = await loaded()
    const made = await create(a, 'Build FTP')
    backend.seedCollection(profile, { id: 'newer', name: 'From the future', document: { schemaVersion: 2, blocks: [] } })
    // The name is blank: a version with other rules wrote it.
    backend.seedCollection(profile, { id: 'blank', name: '   ', revision: 3, document: collectionDocument(made) })
    backend.seedCollection(profile, { id: 'gone', name: 'Gone', document: collectionDocument(made), deletedAt: '2026-10-02T00:00:00Z' })
    await a.load()
    expect(a.getState().collections.map((collection) => collection.id)).toEqual([made.id])
    expect(a.getState().hidden).toBe(2)
    // Not a delete, and nothing is sent about it.
    expect(backend.collectionRow(profile, 'blank')?.revision).toBe(3)
    expect(backend.collectionRow(profile, 'newer')?.deletedAt).toBeNull()
  })

  it('keeps each rider’s collections apart', async () => {
    const a = await loaded()
    await create(a, 'Mine')
    const other = new CollectionStore({ backend, profileId: 'rider-b', newId })
    await other.load()
    expect(other.getState().collections).toEqual([])
  })
})
