// The ride journal's files in the browser's IndexedDB. A file is a row in `files` (its name and how
// many chunks it has) and its bytes in `chunks`, one chunk per append, so appending a second of ride
// writes a few hundred bytes rather than the whole file again. Every operation is one transaction
// over both stores: it happens completely or not at all, which is what `create`, `replace` and
// `rename` promise. Writes ask for a strict transaction, the closest IndexedDB gets to Swift's
// flush-to-disk after each frame.
//
// This file takes the `indexedDB` object as an argument and describes the small part of the API it
// uses, so the package needs no DOM types and the tests need no browser.
import { type JournalStorage, StorageError, concatBytes } from './journalStorage'

type Handler = ((event: never) => unknown) | null

export interface IdbRequest<Result> {
  readonly result: Result
  readonly error: unknown
  onsuccess: Handler
  onerror: Handler
}

export interface IdbObjectStore {
  get(key: unknown): IdbRequest<unknown>
  put(value: unknown): IdbRequest<unknown>
  delete(key: unknown): IdbRequest<unknown>
  getAllKeys(): IdbRequest<unknown[]>
}

export interface IdbTransaction {
  readonly error: unknown
  oncomplete: Handler
  onerror: Handler
  onabort: Handler
  objectStore(name: string): IdbObjectStore
  abort(): void
}

export interface IdbDatabase {
  transaction(stores: string[], mode: 'readonly' | 'readwrite', options?: { durability?: 'strict' | 'relaxed' | 'default' }): IdbTransaction
  createObjectStore(name: string, options?: { keyPath?: string | string[] }): unknown
  close(): void
}

export interface IdbOpenRequest extends IdbRequest<IdbDatabase> {
  onupgradeneeded: Handler
}

/** The `indexedDB` object (an `IDBFactory`). */
export interface IdbFactory {
  open(name: string, version?: number): IdbOpenRequest
}

interface FileRow {
  readonly name: string
  readonly chunks: number
  readonly size: number
}

interface ChunkRow {
  readonly name: string
  readonly seq: number
  readonly bytes: Uint8Array
}

const filesStore = 'files'
const chunksStore = 'chunks'

function request<Result>(source: IdbRequest<Result>): Promise<Result> {
  return new Promise((resolve, reject) => {
    source.onsuccess = () => resolve(source.result)
    source.onerror = () => reject(new StorageError('EIO', String(source.error)))
  })
}

/** What a transaction body works on: both stores, with the rows read and written typed. */
interface Stores {
  file(name: string): Promise<FileRow | undefined>
  chunk(name: string, seq: number): Promise<ChunkRow | undefined>
  /** The file's bytes, all chunks joined. */
  bytes(file: FileRow): Promise<Uint8Array>
  putFile(row: FileRow): void
  putChunk(row: ChunkRow): void
  /** Removes the file's row and its chunks. */
  removeFile(file: FileRow): void
}

export class IndexedDbStorage implements JournalStorage {
  private readonly opened: Promise<IdbDatabase>

  constructor(
    factory: IdbFactory,
    databaseName = 'openhammy-rides',
  ) {
    this.opened = new Promise((resolve, reject) => {
      const opening = factory.open(databaseName, 1)
      opening.onupgradeneeded = () => {
        const database = opening.result
        database.createObjectStore(filesStore, { keyPath: 'name' })
        database.createObjectStore(chunksStore, { keyPath: ['name', 'seq'] })
      }
      opening.onsuccess = () => resolve(opening.result)
      opening.onerror = () => reject(new StorageError('EIO', String(opening.error)))
    })
  }

  /** Closes the database; a later call fails. */
  async close(): Promise<void> {
    ;(await this.opened).close()
  }

  async list(): Promise<string[]> {
    return this.run('readonly', async (_stores, files) => (await request(files.getAllKeys())).map(String))
  }

  async exists(name: string): Promise<boolean> {
    return this.run('readonly', async (stores) => (await stores.file(name)) !== undefined)
  }

  async read(name: string): Promise<Uint8Array | undefined> {
    return this.run('readonly', async (stores) => {
      const file = await stores.file(name)
      return file === undefined ? undefined : stores.bytes(file)
    })
  }

  async tail(name: string, length: number): Promise<Uint8Array | undefined> {
    return this.run('readonly', async (stores) => {
      const file = await stores.file(name)
      if (file === undefined) return undefined
      // From the last chunk back, until enough bytes are in hand.
      const parts: Uint8Array[] = []
      let have = 0
      for (let seq = file.chunks - 1; seq >= 0 && have < length; seq -= 1) {
        const chunk = await stores.chunk(name, seq)
        if (chunk === undefined) throw new StorageError('EIO', `${name} is missing chunk ${seq}`)
        parts.unshift(chunk.bytes)
        have += chunk.bytes.length
      }
      const joined = concatBytes(...parts)
      return joined.slice(Math.max(0, joined.length - length))
    })
  }

  async create(name: string, bytes: Uint8Array): Promise<void> {
    await this.run('readwrite', async (stores) => {
      if ((await stores.file(name)) !== undefined) throw new StorageError('EEXIST')
      stores.putFile({ name, chunks: 1, size: bytes.length })
      stores.putChunk({ name, seq: 0, bytes: bytes.slice() })
    })
  }

  async append(name: string, bytes: Uint8Array): Promise<void> {
    await this.run('readwrite', async (stores) => {
      const file = await stores.file(name)
      if (file === undefined) throw new StorageError('ENOENT')
      stores.putChunk({ name, seq: file.chunks, bytes: bytes.slice() })
      stores.putFile({ name, chunks: file.chunks + 1, size: file.size + bytes.length })
    })
  }

  async truncate(name: string, length: number): Promise<void> {
    await this.run('readwrite', async (stores) => {
      const file = await stores.file(name)
      if (file === undefined) throw new StorageError('ENOENT')
      const kept = (await stores.bytes(file)).slice(0, length)
      stores.removeFile(file)
      stores.putFile({ name, chunks: 1, size: kept.length })
      stores.putChunk({ name, seq: 0, bytes: kept })
    })
  }

  async replace(name: string, bytes: Uint8Array): Promise<void> {
    await this.run('readwrite', async (stores) => {
      const file = await stores.file(name)
      if (file !== undefined) stores.removeFile(file)
      stores.putFile({ name, chunks: 1, size: bytes.length })
      stores.putChunk({ name, seq: 0, bytes: bytes.slice() })
    })
  }

  async rename(from: string, to: string): Promise<void> {
    await this.run('readwrite', async (stores) => {
      const file = await stores.file(from)
      if (file === undefined) throw new StorageError('ENOENT')
      const bytes = await stores.bytes(file)
      stores.removeFile(file)
      const taken = await stores.file(to)
      if (taken !== undefined) stores.removeFile(taken)
      stores.putFile({ name: to, chunks: 1, size: bytes.length })
      stores.putChunk({ name: to, seq: 0, bytes })
    })
  }

  async remove(name: string): Promise<void> {
    await this.run('readwrite', async (stores) => {
      const file = await stores.file(name)
      if (file !== undefined) stores.removeFile(file)
    })
  }

  /** One transaction: `body` runs inside it, and the call returns once the transaction has committed. */
  private async run<Result>(mode: 'readonly' | 'readwrite', body: (stores: Stores, files: IdbObjectStore) => Promise<Result>): Promise<Result> {
    const database = await this.opened
    const transaction = database.transaction([filesStore, chunksStore], mode, mode === 'readwrite' ? { durability: 'strict' } : undefined)
    const committed = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(new StorageError('EIO', String(transaction.error)))
      transaction.onabort = () => reject(new StorageError('EIO', String(transaction.error ?? 'aborted')))
    })
    const files = transaction.objectStore(filesStore)
    const chunks = transaction.objectStore(chunksStore)
    const stores: Stores = {
      file: async (name) => (await request(files.get(name))) as FileRow | undefined,
      chunk: async (name, seq) => (await request(chunks.get([name, seq]))) as ChunkRow | undefined,
      bytes: async (file) => {
        const rows = await Promise.all(Array.from({ length: file.chunks }, (_, seq) => stores.chunk(file.name, seq)))
        return concatBytes(
          ...rows.map((row, seq) => {
            if (row === undefined) throw new StorageError('EIO', `${file.name} is missing chunk ${seq}`)
            return row.bytes
          }),
        )
      },
      putFile: (row) => void files.put(row),
      putChunk: (row) => void chunks.put(row),
      removeFile: (file) => {
        files.delete(file.name)
        for (let seq = 0; seq < file.chunks; seq += 1) chunks.delete([file.name, seq])
      },
    }
    let result: Result
    try {
      result = await body(stores, files)
    } catch (error) {
      // Whatever the body queued is not kept. A transaction already finished has nothing to undo.
      try {
        transaction.abort()
      } catch {
        // Already finished.
      }
      committed.catch(() => undefined)
      throw error
    }
    await committed
    return result
  }
}
