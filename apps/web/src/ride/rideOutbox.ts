// The rides waiting to reach the server, kept in the browser so a closed tab, a reload or a server
// that is down changes nothing. A ride is encoded once, when it is finished (its row and its gzip
// samples object), and the bytes wait here until the server has taken them, so every attempt sends
// the same bytes and the server's "same id, same hash" rule makes a retry harmless.
//
// An item is two files in a `JournalStorage` (IndexedDB in the browser, memory in tests): the
// samples object, then a small JSON record that makes it an item. A crash between the two leaves
// bytes with no record, which the first listing of the next launch removes (later listings leave
// bytes alone, as an add may be between its two writes); a record is never there without its bytes.
import { type IdbFactory, IndexedDbStorage } from '@openhammy/ride/indexedDbStorage'
import { type JournalStorage, MemoryJournalStorage, StorageError } from '@openhammy/ride/journalStorage'

/** The row `PUT …/rides/:id` takes: what the codec makes, minus the fields the URL and the server own, plus the plan entry it was ridden from. */
export type UploadRow = Record<string, unknown>

/** One ride waiting to be uploaded, and how its uploading has gone. */
export interface OutboxItem {
  /** The rider (profile) who rode it. */
  readonly profileId: string
  readonly rideId: string
  readonly row: UploadRow
  /** The SHA-256 of the samples object, null for a ride with no samples. */
  readonly samplesSha256: string | null
  /** When the ride was finished, in epoch milliseconds: items go in this order. */
  readonly addedAt: number
  /** How many attempts have failed since the last success; the backoff grows with it. */
  readonly attempts: number
  /** Epoch milliseconds before which the item is not tried again (0: now). */
  readonly nextAttemptAt: number
  /** Why the server refused it for good, or null. A problem is tried again at the next launch, not before. */
  readonly problem: string | null
}

const VERSION = 1
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

const recordName = (profileId: string, rideId: string): string => `${profileId}.${rideId}.upload`
const samplesName = (profileId: string, rideId: string): string => `${profileId}.${rideId}.samples`

function isItem(value: unknown): value is OutboxItem & { version: number } {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>
  return (
    item['version'] === VERSION &&
    typeof item['profileId'] === 'string' &&
    typeof item['rideId'] === 'string' &&
    typeof item['row'] === 'object' &&
    item['row'] !== null &&
    (item['samplesSha256'] === null || typeof item['samplesSha256'] === 'string') &&
    typeof item['addedAt'] === 'number' &&
    typeof item['attempts'] === 'number' &&
    typeof item['nextAttemptAt'] === 'number' &&
    (item['problem'] === null || typeof item['problem'] === 'string')
  )
}

export class RideOutbox {
  private swept = false

  constructor(private readonly storage: JournalStorage) {}

  /**
   * Keeps a finished ride for uploading. The same ride again changes nothing (an item already
   * waiting keeps its attempts). Throws when the browser can't store it; the caller says so.
   */
  async add(item: OutboxItem, samples: Uint8Array | null): Promise<void> {
    if (await this.storage.exists(recordName(item.profileId, item.rideId))) return
    if (samples !== null) await this.storage.replace(samplesName(item.profileId, item.rideId), samples)
    await this.storage.replace(recordName(item.profileId, item.rideId), encoder.encode(JSON.stringify({ version: VERSION, ...item })))
  }

  /** Every item, oldest ride first. A record that can't be read is dropped with its bytes. */
  async list(): Promise<OutboxItem[]> {
    const names = await this.storage.list()
    const items: OutboxItem[] = []
    for (const name of names.filter((each) => each.endsWith('.upload'))) {
      let parsed: unknown
      try {
        const bytes = await this.storage.read(name)
        parsed = bytes === undefined ? undefined : JSON.parse(decoder.decode(bytes))
      } catch {
        parsed = undefined
      }
      if (!isItem(parsed)) {
        await this.storage.remove(name).catch(() => undefined)
        continue
      }
      const { version: _version, ...item } = parsed
      items.push(item)
    }
    if (!this.swept) {
      this.swept = true
      const recorded = new Set(items.map((item) => samplesName(item.profileId, item.rideId)))
      for (const name of names.filter((each) => each.endsWith('.samples') && !recorded.has(each))) await this.storage.remove(name).catch(() => undefined)
    }
    return items.sort((a, b) => a.addedAt - b.addedAt || (a.rideId < b.rideId ? -1 : 1))
  }

  /** The samples object of an item, or null when it has none; throws when the bytes are gone. */
  async samples(item: OutboxItem): Promise<Uint8Array | null> {
    if (item.samplesSha256 === null) return null
    const bytes = await this.storage.read(samplesName(item.profileId, item.rideId))
    if (bytes === undefined) throw new StorageError('ENOENT')
    return bytes
  }

  /** Writes the item's state (its attempts and when it is tried next); an item no longer there stays gone. */
  async update(item: OutboxItem): Promise<void> {
    if (!(await this.storage.exists(recordName(item.profileId, item.rideId)))) return
    await this.storage.replace(recordName(item.profileId, item.rideId), encoder.encode(JSON.stringify({ version: VERSION, ...item })))
  }

  /** Forgets an item: the server has the ride (or the rider deleted it). */
  async remove(item: Pick<OutboxItem, 'profileId' | 'rideId'>): Promise<void> {
    await this.storage.remove(recordName(item.profileId, item.rideId))
    await this.storage.remove(samplesName(item.profileId, item.rideId))
  }
}

/**
 * The browser's outbox folder: one IndexedDB database for the whole device. A browser without
 * IndexedDB (some private windows) keeps it in memory, so a ride waits until the page is closed.
 */
export function browserOutboxStorage(factory: IdbFactory | undefined = (globalThis as { indexedDB?: IdbFactory }).indexedDB): JournalStorage {
  return factory === undefined ? new MemoryJournalStorage() : new IndexedDbStorage(factory, 'openhammy-outbox')
}
