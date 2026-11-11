// The rider's accept or dismiss for each FTP test ride's suggestion, kept in the account. The rules are
// the ride package's `FtpSuggestionStore` (one answer per ride, the first stands; accepting adds a dated
// entry through the profile and is the only way a suggestion reaches the FTP); this file connects it to
// the account's `ftp_test_decisions` and to the screens (the Swift `FTPSuggestionModel`).
//
// The account is the store's file: an answer is sent to it as soon as it is final (a dismissal at once,
// an acceptance once its FTP entry exists), so an acceptance whose entry failed to save leaves nothing
// behind. An acceptance the account didn't get is kept in this browser, counts as answered, and is sent
// again when the app opens and on every pull. Answers other devices recorded are adopted when the profile
// loads and on every pull.

import { type Timestamp, dateOf } from '@openhammy/domain'
import {
  type FtpDecisionStorage,
  type FtpProfileWriter,
  type FtpSuggestionDecision,
  FtpSuggestionError,
  FtpSuggestionStore,
} from '@openhammy/ride/ftpTest'
import type { AiFtpSuggestion, DecisionRow, ProfileBackend } from './backend'
import { describeProfileError } from './errors'

const toDecision = (row: DecisionRow): FtpSuggestionDecision => ({ rideId: row.rideId, choice: row.choice, watts: row.watts, date: dateOf(row.decidedAt), entryId: row.entryId })

interface StoredDecisions {
  readonly decisions: readonly { rideId: string; choice: 'accepted' | 'dismissed'; watts: number; date: Timestamp; entryId: string | null }[]
}

type LocalStorage = Pick<Storage, 'getItem' | 'setItem'>

const unsentKey = (profileId: string): string => `openhammy.ftp-test-unsent.${profileId}`

function isUnsentRow(raw: unknown): raw is DecisionRow {
  if (typeof raw !== 'object' || raw === null) return false
  const row = raw as Partial<Record<keyof DecisionRow, unknown>>
  return typeof row.rideId === 'string' && row.choice === 'accepted' && typeof row.watts === 'number' && typeof row.decidedAt === 'string' && typeof row.entryId === 'string'
}

/**
 * Keeps the store's text in memory and sends each answer that is final to the account. A write fails
 * (and the store records nothing) when the account can't be reached, or when another device answered the
 * ride the other way first.
 */
export class AccountDecisionStorage implements FtpDecisionStorage {
  private text: string | undefined
  /** The answers the account holds, by ride. */
  private readonly held = new Map<string, DecisionRow>()

  constructor(
    private readonly backend: ProfileBackend,
    private readonly profileId: string,
    private readonly local: LocalStorage | undefined,
  ) {}

  read(): Promise<string | undefined> {
    return Promise.resolve(this.text)
  }

  async write(text: string): Promise<void> {
    const { decisions } = JSON.parse(text) as StoredDecisions
    for (const stored of decisions) {
      // An acceptance whose entry isn't saved yet is not final: it may still be withdrawn.
      if (stored.choice === 'accepted' && stored.entryId === null) continue
      const known = this.held.get(stored.rideId)
      if (known !== undefined && !(known.choice === 'accepted' && known.entryId === null && stored.entryId !== null)) continue
      const decision: DecisionRow = { rideId: stored.rideId, choice: stored.choice, watts: stored.watts, decidedAt: stored.date, entryId: stored.entryId }
      let row: DecisionRow
      try {
        row = await this.backend.pushDecision(this.profileId, decision)
      } catch (error) {
        if (stored.choice === 'dismissed') throw error
        this.keepUnsent(decision)
        continue
      }
      this.settle(row)
      if (row.choice !== stored.choice && stored.choice === 'dismissed') throw new FtpSuggestionError('alreadyDecided')
    }
    this.text = text
  }

  /** The acceptances kept in this browser that the account didn't get yet. */
  unsent(): DecisionRow[] {
    try {
      const text = this.local?.getItem(unsentKey(this.profileId))
      const rows: unknown = text === null || text === undefined ? [] : JSON.parse(text)
      return Array.isArray(rows) ? rows.filter(isUnsentRow) : []
    } catch {
      return []
    }
  }

  private keepUnsent(row: DecisionRow): void {
    this.saveUnsent([...this.unsent().filter((kept) => kept.rideId !== row.rideId), row])
  }

  private settle(row: DecisionRow): void {
    this.held.set(row.rideId, row)
    const unsent = this.unsent()
    if (unsent.some((kept) => kept.rideId === row.rideId)) this.saveUnsent(unsent.filter((kept) => kept.rideId !== row.rideId))
  }

  private saveUnsent(rows: readonly DecisionRow[]): void {
    try {
      this.local?.setItem(unsentKey(this.profileId), JSON.stringify(rows))
    } catch {
      // Without storage an unsent acceptance is still sent again while the app stays open.
    }
  }

  /** Sends the answers the account doesn't hold yet. */
  resend(): Promise<void> {
    return this.text === undefined ? Promise.resolve() : this.write(this.text)
  }

  /** Notes the answers the account already holds, so they are not sent again. */
  know(rows: readonly DecisionRow[]): void {
    for (const row of rows) this.settle(row)
  }
}

export interface SuggestionsState {
  /** `unavailable`: the answers can't be read or the FTP history can't be changed, so a result can't be accepted. */
  readonly status: 'loading' | 'ready' | 'unavailable'
  /** Why the answers can't be recorded, when `status` is `unavailable`. */
  readonly error: string | null
  readonly decisions: ReadonlyMap<string, FtpSuggestionDecision>
  /** The FTPs an AI app suggested for the rider, answered or not: a suggestion is waiting while `decisions` has no answer under its id. */
  readonly aiSuggestions: readonly AiFtpSuggestion[]
  /** Why the last accept or dismiss of a ride failed. */
  readonly failures: ReadonlyMap<string, string>
  /** Rides whose answer is being saved. */
  readonly saving: ReadonlySet<string>
}

export interface SuggestionsDeps {
  readonly backend: ProfileBackend
  readonly profileId: string
  /** Adds an accepted FTP to the history. */
  readonly profile: FtpProfileWriter
  readonly now?: () => Date
  /** Where acceptances the account didn't get are kept until they are sent; the browser's by default. */
  readonly local?: LocalStorage
}

export class FtpSuggestions {
  private state: SuggestionsState = { status: 'loading', error: null, decisions: new Map(), aiSuggestions: [], failures: new Map(), saving: new Set() }
  private readonly listeners = new Set<() => void>()
  private readonly storage: AccountDecisionStorage
  private store: FtpSuggestionStore | null = null
  private opening: Promise<void> | null = null
  private readonly now: () => Date

  constructor(private readonly deps: SuggestionsDeps) {
    this.storage = new AccountDecisionStorage(deps.backend, deps.profileId, deps.local ?? browserStorage())
    this.now = deps.now ?? (() => new Date())
  }

  /** The rider these answers belong to. */
  get profileId(): string {
    return this.deps.profileId
  }

  getState = (): SuggestionsState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private set(patch: Partial<SuggestionsState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of [...this.listeners]) listener()
  }

  /** Reads the account's answers; tries again after a failure. */
  open(): Promise<void> {
    this.opening ??= this.openNow().finally(() => {
      this.opening = null
    })
    return this.opening
  }

  private async openNow(): Promise<void> {
    try {
      const rows = await this.deps.backend.fetchDecisions(this.deps.profileId)
      // An AI app's suggestions are a courtesy: where they can't be read, the test results still work.
      const aiSuggestions = await this.deps.backend.fetchAiSuggestions(this.deps.profileId).catch(() => this.state.aiSuggestions)
      this.storage.know(rows)
      await this.storage.resend().catch(() => undefined)
      const store = this.store ?? (await FtpSuggestionStore.open(this.storage, this.deps.profile))
      await store.adopt([...rows, ...this.storage.unsent()].map(toDecision))
      this.store = store
      this.set({ status: 'ready', error: null, decisions: decisionsOf(store), aiSuggestions })
    } catch (error) {
      if (this.store === null) {
        this.set({ status: 'unavailable', error: `Earlier FTP test decisions couldn't be read, so test results can't be accepted: ${describeProfileError(error)}` })
      }
      // A refresh that fails keeps what is shown; the next pull tries again.
    }
  }

  /** Pulls what other devices decided; the same as opening it again. */
  refresh(): Promise<void> {
    return this.open()
  }

  /** The answer to a ride, if the rider gave one. */
  decision(rideId: string): FtpSuggestionDecision | undefined {
    return this.state.decisions.get(rideId)
  }

  /** Adds `suggestion` to the FTP history, dated now. `rideId` is the test ride, or the id of a suggestion an AI app made. Never throws: a failure is `failures` of the ride. */
  accept<Suggestion extends { readonly watts: number }>(suggestion: Suggestion, rideId: string): Promise<void> {
    return this.decide(rideId, (store) => store.accept(suggestion, rideId, this.now()).then(() => undefined), "FTP wasn't updated")
  }

  /** Leaves the FTP as it is and does not offer the suggestion again. */
  dismiss<Suggestion extends { readonly watts: number }>(suggestion: Suggestion, rideId: string): Promise<void> {
    return this.decide(rideId, (store) => store.dismiss(suggestion, rideId, this.now()), "The decision wasn't saved")
  }

  private async decide(rideId: string, act: (store: FtpSuggestionStore) => Promise<void>, failure: string): Promise<void> {
    if (this.state.saving.has(rideId)) return
    this.set({ saving: new Set(this.state.saving).add(rideId), failures: without(this.state.failures, rideId) })
    let failed: string | null = null
    try {
      // What another device answered since is read first, so a ride answered there is not answered again here.
      await this.open()
      const store = this.store
      if (store === null) failed = this.state.error ?? `${failure}.`
      else if (store.decision(rideId) === undefined) await act(store)
    } catch (error) {
      failed = error instanceof FtpSuggestionError && error.kind === 'alreadyDecided' ? null : `${failure}: ${describeProfileError(error)}`
    }
    const saving = new Set(this.state.saving)
    saving.delete(rideId)
    const decisions = this.store === null ? this.state.decisions : decisionsOf(this.store)
    this.set({ saving, decisions, failures: failed === null ? this.state.failures : new Map(this.state.failures).set(rideId, failed) })
  }
}

function decisionsOf(store: FtpSuggestionStore): ReadonlyMap<string, FtpSuggestionDecision> {
  return new Map(store.all().map((decision) => [decision.rideId, decision]))
}

function without<T>(map: ReadonlyMap<string, T>, key: string): ReadonlyMap<string, T> {
  const next = new Map(map)
  next.delete(key)
  return next
}

function browserStorage(): Storage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}
