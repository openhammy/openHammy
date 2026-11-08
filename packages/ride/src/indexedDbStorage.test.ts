// The ride journal's storage contract, run against memory and against IndexedDB (a small fake of the
// part of its API the storage uses, with the behaviour that matters here: a transaction commits when
// it has no request left, and an aborted one changes nothing). Then the journal itself over IndexedDB.
import { describe, expect, it } from 'vitest'
import {
  type IdbDatabase,
  type IdbFactory,
  type IdbObjectStore,
  type IdbOpenRequest,
  type IdbRequest,
  type IdbTransaction,
  IndexedDbStorage,
} from './indexedDbStorage'
import { RideJournal, rideEvent, rideSample } from './journal'
import { type JournalStorage, MemoryJournalStorage } from './journalStorage'

type Rows = Map<string, unknown>

class FakeDatabase implements IdbDatabase {
  readonly stores = new Map<string, { keyPath: string | string[]; rows: Rows }>()
  /** The number of transactions that committed, to check that one operation is one transaction. */
  commits = 0

  createObjectStore(name: string, options: { keyPath?: string | string[] } = {}): unknown {
    this.stores.set(name, { keyPath: options.keyPath ?? 'key', rows: new Map() })
    return undefined
  }

  close(): void {}

  transaction(names: string[], mode: 'readonly' | 'readwrite'): IdbTransaction {
    return new FakeTransaction(this, names, mode)
  }
}

class FakeTransaction implements IdbTransaction {
  error: unknown = null
  oncomplete: IdbTransaction['oncomplete'] = null
  onerror: IdbTransaction['onerror'] = null
  onabort: IdbTransaction['onabort'] = null
  private readonly working = new Map<string, Rows>()
  private pending = 0
  private finished = false

  constructor(
    private readonly database: FakeDatabase,
    names: string[],
    private readonly mode: string,
  ) {
    for (const name of names) this.working.set(name, new Map(database.stores.get(name)!.rows))
    this.settle()
  }

  objectStore(name: string): IdbObjectStore {
    const rows = this.working.get(name)!
    const { keyPath } = this.database.stores.get(name)!
    const keyOf = (value: unknown): string => JSON.stringify(Array.isArray(keyPath) ? keyPath.map((part) => (value as Record<string, unknown>)[part]) : (value as Record<string, unknown>)[keyPath])
    const run = <Result>(action: () => Result): IdbRequest<Result> => {
      if (this.finished) throw new Error('The transaction has finished')
      this.pending += 1
      const request = { result: undefined as Result, error: null, onsuccess: null as IdbRequest<Result>['onsuccess'], onerror: null as IdbRequest<Result>['onerror'] }
      queueMicrotask(() => {
        if (this.finished) return
        ;(request as { result: Result }).result = action()
        this.pending -= 1
        ;(request.onsuccess as (() => void) | null)?.()
        this.settle()
      })
      return request
    }
    return {
      get: (key) => run(() => rows.get(JSON.stringify(key))),
      put: (value) => {
        if (this.mode !== 'readwrite') throw new Error('read only')
        return run(() => void rows.set(keyOf(value), value))
      },
      delete: (key) => run(() => void rows.delete(JSON.stringify(key))),
      getAllKeys: () => run(() => [...rows.values()].map((row) => (row as Record<string, unknown>)[keyPath as string])),
    }
  }

  abort(): void {
    if (this.finished) throw new Error('The transaction has finished')
    this.finished = true
    this.error = 'aborted'
    setTimeout(() => (this.onabort as (() => void) | null)?.(), 0)
  }

  /** Commits when no request is left once the callbacks (and the awaits that follow them) have run. */
  private settle(): void {
    setTimeout(() => {
      if (this.finished || this.pending > 0) return
      this.finished = true
      if (this.mode === 'readwrite') {
        for (const [name, rows] of this.working) this.database.stores.get(name)!.rows = rows
        this.database.commits += 1
      }
      ;(this.oncomplete as (() => void) | null)?.()
    }, 0)
  }
}

function fakeIndexedDb(): { factory: IdbFactory; database: FakeDatabase } {
  const database = new FakeDatabase()
  const factory: IdbFactory = {
    open: () => {
      const request = { result: database, error: null, onsuccess: null, onerror: null, onupgradeneeded: null } as IdbOpenRequest
      setTimeout(() => {
        if (database.stores.size === 0) (request.onupgradeneeded as (() => void) | null)?.() // only a new database is upgraded
        ;(request.onsuccess as (() => void) | null)?.()
      }, 0)
      return request
    },
  }
  return { factory, database }
}

const bytes = (...values: number[]): Uint8Array => new Uint8Array(values)

const backends: [string, () => JournalStorage][] = [
  ['memory', () => new MemoryJournalStorage()],
  ['IndexedDB', () => new IndexedDbStorage(fakeIndexedDb().factory)],
]

describe.each(backends)('the journal storage contract (%s)', (_name, make) => {
  it('creates a file once and never over another', async () => {
    const storage = make()
    await storage.create('a', bytes(1, 2, 3))
    expect(await storage.read('a')).toEqual(bytes(1, 2, 3))
    await expect(storage.create('a', bytes(9))).rejects.toMatchObject({ code: 'EEXIST' })
    expect(await storage.read('a')).toEqual(bytes(1, 2, 3))
  })

  it('reads nothing from a file that is not there, and says so when asked to change one', async () => {
    const storage = make()
    expect(await storage.read('none')).toBeUndefined()
    expect(await storage.tail('none', 4)).toBeUndefined()
    expect(await storage.exists('none')).toBe(false)
    await expect(storage.append('none', bytes(1))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(storage.truncate('none', 0)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(storage.rename('none', 'other')).rejects.toMatchObject({ code: 'ENOENT' })
    await storage.remove('none') // not an error
    expect(await storage.list()).toEqual([])
  })

  it('appends in order and reads the whole file or its tail', async () => {
    const storage = make()
    await storage.create('a', bytes(1, 2))
    for (let value = 3; value <= 40; value += 1) await storage.append('a', bytes(value, value + 100))
    const whole = await storage.read('a')
    expect(whole).toHaveLength(2 + 38 * 2)
    expect([...whole!.subarray(0, 4)]).toEqual([1, 2, 3, 103])
    expect(await storage.tail('a', 5)).toEqual(whole!.slice(-5))
    expect(await storage.tail('a', 1_000)).toEqual(whole)
    expect(await storage.tail('a', 0)).toEqual(bytes())
  })

  it('truncates, replaces, renames over a name and removes', async () => {
    const storage = make()
    await storage.create('a', bytes(1, 2, 3, 4))
    await storage.append('a', bytes(5, 6))
    await storage.truncate('a', 3)
    expect(await storage.read('a')).toEqual(bytes(1, 2, 3))
    await storage.append('a', bytes(7))
    expect(await storage.read('a')).toEqual(bytes(1, 2, 3, 7))
    await storage.replace('a', bytes(9))
    await storage.replace('b', bytes(8, 8))
    expect(await storage.read('a')).toEqual(bytes(9))
    await storage.rename('a', 'b')
    expect(await storage.read('b')).toEqual(bytes(9))
    expect(await storage.exists('a')).toBe(false)
    expect(await storage.list()).toEqual(['b'])
    await storage.remove('b')
    expect(await storage.list()).toEqual([])
  })

  it('keeps the files of one name apart from another that starts the same', async () => {
    const storage = make()
    await storage.create('ride', bytes(1))
    await storage.create('ride.2', bytes(2))
    await storage.append('ride', bytes(3))
    expect(await storage.read('ride')).toEqual(bytes(1, 3))
    expect(await storage.read('ride.2')).toEqual(bytes(2))
    expect((await storage.list()).sort()).toEqual(['ride', 'ride.2'])
  })
})

describe('IndexedDB specifics', () => {
  it('does one operation in one transaction, and a failed one changes nothing', async () => {
    const { factory, database } = fakeIndexedDb()
    const storage = new IndexedDbStorage(factory)
    await storage.create('a', bytes(1))
    const before = database.commits
    await storage.append('a', bytes(2))
    expect(database.commits).toBe(before + 1)
    await expect(storage.create('a', bytes(3))).rejects.toMatchObject({ code: 'EEXIST' })
    await expect(storage.append('missing', bytes(3))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(database.commits).toBe(before + 1)
    expect(await storage.read('a')).toEqual(bytes(1, 2))
    expect(await storage.list()).toEqual(['a'])
  })

  it('stores an append as a chunk of its own, not as the whole file again', async () => {
    const { factory, database } = fakeIndexedDb()
    const storage = new IndexedDbStorage(factory)
    await storage.create('a', new Uint8Array(1_000))
    await storage.append('a', bytes(1))
    await storage.append('a', bytes(2))
    expect([...database.stores.get('chunks')!.rows.values()].map((row) => (row as { bytes: Uint8Array }).bytes.length)).toEqual([1_000, 1, 1])
  })

  it('keeps a ride journal: recorded, recovered after a restart, finished and listed', async () => {
    const { factory } = fakeIndexedDb()
    const first = new IndexedDbStorage(factory)
    const journal = await RideJournal.create(first, { startedAt: 1_000, ftpWatts: 250 })
    for (let second = 0; second < 25; second += 1) await journal.recordSample(rideSample(1_000 + second, { power: 150 + second, elapsed: second }))
    await journal.recordEvent(rideEvent(1_010, 'paused', { elapsed: 10 }))

    // The page reloads: a new storage object over the same database.
    const reopened = new IndexedDbStorage(factory)
    const pending = (await RideJournal.unfinished(reopened)).rides
    expect(pending.map((ride) => ride.id)).toEqual([journal.id])
    expect(pending[0]!.samples).toHaveLength(25)
    const resumed = await RideJournal.reopen(reopened, journal.name)
    await resumed.recordSample(rideSample(1_030, { power: 200, elapsed: 30 }))
    await resumed.finalize()
    expect((await RideJournal.unfinished(reopened)).rides).toEqual([])
    const saved = (await RideJournal.saved(reopened)).rides
    expect(saved.map((ride) => [ride.id, ride.samples.length, ride.outcome])).toEqual([[journal.id, 26, 'finalized']])
    expect(await RideJournal.savedRideCount(reopened)).toBe(1)
  })
})
