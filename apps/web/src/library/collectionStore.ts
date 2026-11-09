import { BackendError } from '../auth/backend'
import {
  type CollectionSources,
  type CustomCollection,
  CustomCollectionError,
  collectionDocument,
  collectionFromRow,
  forkedCopy,
  refreshSavedCopies,
  sameCollection,
} from '@openhammy/domain'
import type { CloudCollection, CollectionContent, CollectionPushResult, LibraryBackend } from './backend'

export interface CollectionsState {
  readonly status: 'idle' | 'loading' | 'ready' | 'failed'
  /** The rider's own collections, oldest first (the Library lists newest first). */
  readonly collections: readonly CustomCollection[]
  /** Cloud collections this version of openHammy can't show (a newer layout, or content it can't read). */
  readonly hidden: number
  readonly error: string | null
}

const idleState: CollectionsState = { status: 'idle', collections: [], hidden: 0, error: null }

export type CollectionOutcome<T> =
  | { readonly kind: 'ok'; readonly value: T; readonly notice: string | null }
  | { readonly kind: 'failed'; readonly message: string }

export function collectionMessage(error: unknown): string {
  if (error instanceof CustomCollectionError) return error.message
  if (error instanceof BackendError && error.code === 'network') return "Can't reach openHammy. Check your connection and try again."
  return 'Something went wrong on our side. Try again in a moment.'
}

export const conflictName = (name: string): string => `${name} (conflict copy)`

const contentOf = (collection: CustomCollection): CollectionContent => ({ name: collection.name, goal: collection.goal, document: collectionDocument(collection) })

/** Whether the cloud's row already holds this collection, as sync compares a local and an incoming one. */
function holds(row: CloudCollection, collection: CustomCollection): boolean {
  if (row.deletedAt !== null) return false
  const incoming = collectionFromRow(row)
  return incoming !== null && sameCollection(incoming, collection)
}

export interface CollectionStoreDeps {
  readonly backend: LibraryBackend
  /** The rider whose collections these are. */
  readonly profileId: string
  readonly newId?: () => string
}

/**
 * The rider's own collections, read and written the way the iPhone app does: a collection is one `collections`
 * row, changed only through the compare-and-set push against the revision last seen, a delete is a tombstone,
 * and a collection changed on two devices is kept twice: the account's version keeps the id and this device's
 * edit becomes a new collection named "… (conflict copy)". A collection edited here and deleted elsewhere
 * survives as a copy; one deleted here and edited elsewhere comes back. One store serves one rider; switching
 * rider makes a new one.
 */
export class CollectionStore {
  private state: CollectionsState = idleState
  private readonly listeners = new Set<() => void>()
  private readonly backend: LibraryBackend
  private readonly profileId: string
  private readonly newId: () => string
  /** The revision the account last gave each collection this store holds. */
  private readonly revisions = new Map<string, number>()
  private loadCount = 0
  private writeCount = 0
  /** Writes run one after the other, so two quick changes never see each other half done. */
  private chain: Promise<unknown> = Promise.resolve()

  constructor(deps: CollectionStoreDeps) {
    this.backend = deps.backend
    this.profileId = deps.profileId
    this.newId = deps.newId ?? (() => crypto.randomUUID())
  }

  getState = (): CollectionsState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private set(patch: Partial<CollectionsState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of [...this.listeners]) listener()
  }

  /** The rider's collection with this id. */
  find(id: string): CustomCollection | undefined {
    return this.state.collections.find((collection) => collection.id === id)
  }

  // MARK: Reading

  /** Loads the collections. A reload keeps what is shown while it runs. */
  async load(): Promise<void> {
    const mine = (this.loadCount += 1)
    const writes = this.writeCount
    if (this.state.status !== 'ready') this.set({ status: 'loading', error: null })
    let rows: CloudCollection[]
    try {
      rows = await this.backend.fetchCollections(this.profileId)
    } catch (error) {
      if (mine !== this.loadCount) return
      // A failed refresh keeps the list already shown.
      this.set(this.state.status === 'ready' ? { error: collectionMessage(error) } : { status: 'failed', error: collectionMessage(error) })
      return
    }
    if (mine !== this.loadCount) return
    // A write that finished meanwhile may not be in what was read.
    if (writes !== this.writeCount) return this.load()
    const read = rows.map((row) => ({ row, collection: collectionFromRow(row) }))
    this.revisions.clear()
    for (const { row, collection } of read) if (collection !== null) this.revisions.set(row.id, row.revision)
    this.set({
      status: 'ready',
      error: null,
      collections: read.flatMap(({ collection }) => (collection === null ? [] : [collection])),
      hidden: read.filter(({ collection }) => collection === null).length,
    })
  }

  // MARK: Writing

  /**
   * Applies `change` to the rider's collections and sends what it changed. With `sources`, every collection the
   * change touched saves the workouts as they are now into its items' copies. If `change` throws, nothing is
   * written; if a send fails, the collections are read again so the screen never keeps a change the account lacks.
   */
  mutate<T>(change: (collections: readonly CustomCollection[]) => { collections: readonly CustomCollection[]; value: T }, sources?: CollectionSources): Promise<CollectionOutcome<T>> {
    const run = this.chain.then(
      () => this.apply(change, sources),
      () => this.apply(change, sources),
    )
    this.chain = run.catch(() => undefined)
    return run
  }

  private async apply<T>(change: (collections: readonly CustomCollection[]) => { collections: readonly CustomCollection[]; value: T }, sources: CollectionSources | undefined): Promise<CollectionOutcome<T>> {
    if (this.state.status !== 'ready') return { kind: 'failed', message: "Your collections aren't loaded yet." }
    const before = this.state.collections
    let result: { collections: readonly CustomCollection[]; value: T }
    try {
      result = change(before)
      if (new Set(result.collections.map((collection) => collection.id)).size !== result.collections.length) throw new CustomCollectionError('duplicateIDs')
    } catch (error) {
      return { kind: 'failed', message: collectionMessage(error) }
    }
    const after =
      sources === undefined
        ? result.collections
        : result.collections.map((collection) => {
            const was = before.find((candidate) => candidate.id === collection.id)
            return was !== undefined && sameCollection(was, collection) ? collection : refreshSavedCopies(collection, sources)
          })
    this.writeCount += 1
    try {
      const notices: string[] = []
      let next = [...before]
      // What went away is deleted first, then what is new or changed is sent, in the order the list has them.
      for (const was of before) {
        if (after.some((collection) => collection.id === was.id)) continue
        const kept = await this.sendDelete(was, notices)
        if (kept !== null) next = next.map((candidate) => (candidate.id === was.id ? kept : candidate))
        else next = next.filter((candidate) => candidate.id !== was.id)
      }
      for (const collection of after) {
        const was = before.find((candidate) => candidate.id === collection.id)
        if (was !== undefined && sameCollection(was, collection)) continue
        next = await this.sendChange(next, collection, was !== undefined, notices)
      }
      // Keep the order the change gave, then what the account's version added.
      const order = new Map(after.map((collection, index) => [collection.id, index]))
      next.sort((a, b) => (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.id) ?? Number.MAX_SAFE_INTEGER))
      this.set({ collections: next, error: null })
      return { kind: 'ok', value: result.value, notice: notices.length === 0 ? null : notices.join(' ') }
    } catch (error) {
      this.writeCount += 1
      await this.load()
      return { kind: 'failed', message: collectionMessage(error) }
    }
  }

  private async push(id: string, content: CollectionContent | null): Promise<CollectionPushResult> {
    const result = await this.backend.pushCollection(this.profileId, id, this.revisions.get(id) ?? 0, content)
    this.writeCount += 1
    if (result.status === 'ok') {
      if (content === null) this.revisions.delete(id)
      else this.revisions.set(id, result.revision)
    }
    return result
  }

  /** Sends a new or changed collection; returns the list with the account's answer taken in. */
  private async sendChange(list: CustomCollection[], collection: CustomCollection, existed: boolean, notices: string[]): Promise<CustomCollection[]> {
    const put = (replacing: string, ...with_: CustomCollection[]): CustomCollection[] => {
      const at = list.findIndex((candidate) => candidate.id === replacing)
      if (at === -1) return [...list, ...with_]
      return [...list.slice(0, at), ...with_, ...list.slice(at + 1)]
    }
    const result = await this.push(collection.id, contentOf(collection))
    if (result.status === 'ok') return put(collection.id, collection)
    const current = result.current
    if (holds(current, collection)) {
      this.revisions.set(collection.id, current.revision)
      return put(collection.id, collection)
    }
    // Someone changed it first (or deleted it): both are kept. The account's version keeps the id and this
    // device's edit becomes a new collection.
    const copy = forkedCopy(collection, conflictName, { collection: this.newId(), item: this.newId })
    const sent = await this.push(copy.id, contentOf(copy))
    if (sent.status !== 'ok') throw new BackendError('collection_push_failed')
    const incoming = current.deletedAt === null ? collectionFromRow(current) : null
    if (incoming !== null) this.revisions.set(collection.id, current.revision)
    else this.revisions.delete(collection.id)
    notices.push(
      existed
        ? current.deletedAt === null
          ? `'${collection.name}' was changed on another device first, so your edit is saved as '${copy.name}'.`
          : `'${collection.name}' was deleted on another device, so your edit is saved as '${copy.name}'.`
        : `'${collection.name}' couldn't be saved as it was, so it is saved as '${copy.name}'.`,
    )
    return put(collection.id, ...(incoming === null ? [] : [incoming]), copy).filter((candidate, at, all) => all.findIndex((other) => other.id === candidate.id) === at)
  }

  /** Sends a delete (a tombstone). A collection edited elsewhere meanwhile comes back: the edit wins. Returns that version, or null when it is gone. */
  private async sendDelete(collection: CustomCollection, notices: string[]): Promise<CustomCollection | null> {
    if (!this.revisions.has(collection.id)) return null
    const result = await this.push(collection.id, null)
    if (result.status === 'ok' || result.current.deletedAt !== null) {
      this.revisions.delete(collection.id)
      return null
    }
    const incoming = collectionFromRow(result.current)
    if (incoming === null) return null
    this.revisions.set(collection.id, result.current.revision)
    notices.push(`'${collection.name}' was changed on another device, so it was kept.`)
    return incoming
  }
}
