// Where the ride journal's files live. Swift writes them to the rides folder with POSIX calls; here
// the journal talks to this small interface, so it runs the same on IndexedDB in the browser
// (`indexedDbStorage.ts`) and in memory in tests (`MemoryJournalStorage`). A "file" is a name and
// its bytes, and the operations are the ones the journal needs from a folder: nothing more.

/** A storage failure the journal passes on, named like the POSIX error Swift would throw. */
export class StorageError extends Error {
  /** `EEXIST`: the name is taken. `ENOENT`: there is no such file. `EIO`: anything else. */
  readonly code: 'EEXIST' | 'ENOENT' | 'EIO'

  constructor(code: StorageError['code'], message?: string) {
    super(message ?? code)
    this.name = 'StorageError'
    this.code = code
  }
}

export interface JournalStorage {
  /** The name of every file. */
  list(): Promise<string[]>
  exists(name: string): Promise<boolean>
  /** The file's bytes, or undefined when there is no such file. */
  read(name: string): Promise<Uint8Array | undefined>
  /** The last `length` bytes of the file, or all of a shorter one; undefined when there is no such file. */
  tail(name: string, length: number): Promise<Uint8Array | undefined>
  /** Creates the file with these bytes in one step, never over an existing one (`EEXIST`). */
  create(name: string, bytes: Uint8Array): Promise<void>
  /** Adds bytes to the end of an existing file (`ENOENT` when there is none). */
  append(name: string, bytes: Uint8Array): Promise<void>
  /** Keeps only the first `length` bytes of an existing file (`ENOENT` when there is none). */
  truncate(name: string, length: number): Promise<void>
  /** Replaces the file's bytes in one step, so a crash leaves the old file or the new one, never a mix. */
  replace(name: string, bytes: Uint8Array): Promise<void>
  /** Moves a file to a new name, replacing what was there (`ENOENT` when there is no such file). */
  rename(from: string, to: string): Promise<void>
  /** Removes the file; a file that is not there is not an error. */
  remove(name: string): Promise<void>
}

/** Joins byte arrays into one. */
export function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/** Files in memory, for tests: the folder a test's rides are journalled in. */
export class MemoryJournalStorage implements JournalStorage {
  private readonly files = new Map<string, Uint8Array>()

  async list(): Promise<string[]> {
    return [...this.files.keys()]
  }

  async exists(name: string): Promise<boolean> {
    return this.files.has(name)
  }

  async read(name: string): Promise<Uint8Array | undefined> {
    const bytes = this.files.get(name)
    return bytes === undefined ? undefined : bytes.slice()
  }

  async tail(name: string, length: number): Promise<Uint8Array | undefined> {
    const bytes = this.files.get(name)
    return bytes === undefined ? undefined : bytes.slice(Math.max(0, bytes.length - length))
  }

  async create(name: string, bytes: Uint8Array): Promise<void> {
    if (this.files.has(name)) throw new StorageError('EEXIST')
    this.files.set(name, bytes.slice())
  }

  async append(name: string, bytes: Uint8Array): Promise<void> {
    this.files.set(name, concatBytes(this.existing(name), bytes))
  }

  async truncate(name: string, length: number): Promise<void> {
    this.files.set(name, this.existing(name).slice(0, length))
  }

  async replace(name: string, bytes: Uint8Array): Promise<void> {
    this.files.set(name, bytes.slice())
  }

  async rename(from: string, to: string): Promise<void> {
    const bytes = this.existing(from)
    this.files.delete(from)
    this.files.set(to, bytes)
  }

  async remove(name: string): Promise<void> {
    this.files.delete(name)
  }

  private existing(name: string): Uint8Array {
    const bytes = this.files.get(name)
    if (bytes === undefined) throw new StorageError('ENOENT')
    return bytes
  }
}
