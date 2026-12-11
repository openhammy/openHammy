// Gets finished rides to the server. A ride that ends is encoded once and put in the outbox
// (`rideOutbox.ts`), and this uploads what is in it whenever the server answers: the samples first,
// then the row, as the server requires, one ride after the other. A server that can't be reached is
// "waiting", not a failure: the ride stays, and the next attempt comes after 15 seconds, then 30,
// doubling to an hour. A ride the server refuses for good (a daily limit, a row it can't read) is kept
// as a problem, and tried again the next time the app is opened. Nothing here touches a ride's own
// journal, and nothing is uploaded while a ride is being recorded.
import { RideSyncCodec, type RideSummarizer, summarizeRide } from '@openhammy/ride/codec'
import { HttpError } from '../http/client'
import type { FinishedRide, FinishedRides } from './finishedRides'
import { type OutboxItem, type RideOutbox, type UploadRow } from './rideOutbox'

/** What the server says to an upload: stored, or the rider deleted the ride so nothing was kept. Both finish it. */
export type UploadAnswer = 'ok' | 'deleted'

export interface RideUploadApi {
  putSamples(profileId: string, rideId: string, bytes: Uint8Array, sha256: string): Promise<UploadAnswer>
  putRide(profileId: string, rideId: string, row: UploadRow): Promise<UploadAnswer>
}

export const FIRST_RETRY_MS = 15_000
export const LONGEST_RETRY_MS = 60 * 60_000

/** How long to wait after the `attempts`th failure in a row: 15 s, 30 s, 1 min, … up to an hour. */
export function retryDelay(attempts: number): number {
  return Math.min(FIRST_RETRY_MS * 2 ** Math.max(0, attempts - 1), LONGEST_RETRY_MS)
}

/**
 * Whether a failed attempt is just "not now": no answer, a server error, being asked to slow down or
 * to sign in, or samples the server asks for again. Anything else is the server's refusal of this ride.
 */
export function isTemporary(error: unknown): boolean {
  if (!(error instanceof HttpError)) return false
  return error.status === 0 || error.status >= 500 || error.status === 401 || error.status === 408 || error.status === 429 || error.code === 'samples_missing'
}

/**
 * How eagerly to try. `due`: the items whose wait is over. `now`: every item, whatever its wait (the
 * server may be back: the page came online, a rider signed in, a ride just ended). `launch`: also the
 * items the server refused for good, once per launch.
 */
export type Attempt = 'due' | 'now' | 'launch'
const strength: Record<Attempt, number> = { due: 0, now: 1, launch: 2 }

export interface RideUploaderOptions {
  readonly outbox: RideOutbox
  readonly api: RideUploadApi
  readonly now?: () => number
  readonly setTimer?: (handler: () => void, milliseconds: number) => unknown
  readonly clearTimer?: (handle: unknown) => void
  /** Whether a ride is being recorded: nothing is uploaded meanwhile. */
  readonly hold?: () => boolean
  /** Works out a row's figures; the ride engine's own unless a test hands in fixed ones. */
  readonly summarize?: RideSummarizer
}

/** The rides of one rider that are on this device and not on the server, and why. */
export interface Waiting {
  readonly total: number
  /** Of those, the ones the server refused for good. */
  readonly refused: number
}

export class RideUploader implements FinishedRides {
  private readonly options: RideUploaderOptions
  private readonly listeners = new Set<() => void>()
  private readonly adding = new Set<Promise<void>>()
  private running: Promise<void> | null = null
  private wanted: Attempt | null = null
  private timer: unknown

  constructor(options: RideUploaderOptions) {
    this.options = options
  }

  private now(): number {
    return (this.options.now ?? Date.now)()
  }

  /** Called when a ride is finished and saved on this device: keeps it for the server. */
  add(finished: FinishedRide): void {
    const work = this.keep(finished).finally(() => this.adding.delete(work))
    this.adding.add(work)
  }

  private async keep(finished: FinishedRide): Promise<void> {
    try {
      const encoded = await RideSyncCodec.encode(finished.ride, { account: 'openhammy', profile: finished.riderId, summarize: this.options.summarize ?? summarizeRide })
      // The profile is in the URL and the samples are fetched from the server's own path.
      const { profile_id: _profile, samples_path: _path, ...ridden } = encoded.row
      // The server links the plan entry to the ride as it stores it, which makes the entry Done.
      const row = finished.planEntryId === undefined ? ridden : { ...ridden, plan_entry_id: finished.planEntryId }
      await this.options.outbox.add(
        { profileId: finished.riderId, rideId: encoded.row.id, row, samplesSha256: encoded.row.samples_sha256 ?? null, addedAt: this.now(), attempts: 0, nextAttemptAt: 0, problem: null },
        encoded.samplesObject,
      )
    } catch {
      // The ride is still in this browser's journal; it is not shown as waiting because it isn't.
      return
    }
    this.notify()
    void this.flush('now')
  }

  /** Resolves once every ride handed to `add` has been kept (and its upload started). */
  async kept(): Promise<void> {
    while (this.adding.size > 0) await Promise.all([...this.adding])
  }

  /** Listens for the outbox changing (a ride kept, a ride uploaded); returns the unsubscribe function. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener()
  }

  /** Starts the app's launch: tries everything, refused rides included. */
  start(): Promise<void> {
    return this.flush('launch')
  }

  /** Stops the clock; what is in the outbox stays for the next launch. */
  stop(): void {
    this.clear()
  }

  /** How many of this rider's rides are waiting for the server. */
  async waiting(profileId: string): Promise<Waiting> {
    await this.kept()
    const items = (await this.options.outbox.list()).filter((item) => item.profileId === profileId)
    return { total: items.length, refused: items.filter((item) => item.problem !== null).length }
  }

  /** Uploads what can be uploaded. Calls made while it runs are folded into one more pass. Never rejects. */
  flush(attempt: Attempt = 'due'): Promise<void> {
    if (this.wanted === null || strength[attempt] > strength[this.wanted]) this.wanted = attempt
    if (this.running === null) this.running = this.cycle()
    return this.running
  }

  private async cycle(): Promise<void> {
    for (;;) {
      try {
        while (this.wanted !== null) {
          const attempt = this.wanted
          this.wanted = null
          await this.pass(attempt)
        }
      } catch {
        // The outbox couldn't be read; the next pulse tries again.
      }
      await this.schedule()
      // Nothing asked for another pass while this one was finishing: done. (No await between this
      // check and letting go, so a call can't slip in unseen.)
      if (this.wanted === null) {
        this.running = null
        return
      }
    }
  }

  private async pass(attempt: Attempt): Promise<void> {
    if (this.options.hold?.() === true) return
    const items = await this.options.outbox.list()
    for (const [index, item] of items.entries()) {
      if (item.problem !== null && attempt !== 'launch') continue
      if (item.nextAttemptAt > this.now() && attempt === 'due') continue
      const outcome = await this.upload(item)
      if (outcome === 'temporary') {
        // The server isn't answering: the rest wait for the same time rather than each finding out.
        const failed = await this.options.outbox.list().then((list) => list.find((each) => each.profileId === item.profileId && each.rideId === item.rideId))
        const until = failed?.nextAttemptAt ?? this.now() + FIRST_RETRY_MS
        for (const later of items.slice(index + 1)) {
          if (later.problem === null) await this.options.outbox.update({ ...later, nextAttemptAt: until }).catch(() => undefined)
        }
        return
      }
    }
  }

  private async upload(item: OutboxItem): Promise<'done' | 'temporary' | 'refused'> {
    const { outbox, api } = this.options
    try {
      const samples = await outbox.samples(item)
      if (samples !== null && item.samplesSha256 !== null) await api.putSamples(item.profileId, item.rideId, samples, item.samplesSha256)
      await api.putRide(item.profileId, item.rideId, item.row)
    } catch (error) {
      const attempts = item.attempts + 1
      if (isTemporary(error)) {
        await outbox.update({ ...item, attempts, nextAttemptAt: this.now() + retryDelay(attempts), problem: null }).catch(() => undefined)
        return 'temporary'
      }
      const problem = error instanceof HttpError ? error.code : 'upload_failed'
      await outbox.update({ ...item, attempts, nextAttemptAt: 0, problem }).catch(() => undefined)
      return 'refused'
    }
    // Stored, or the rider had deleted it: either way the server has nothing more to ask of this item.
    await outbox.remove(item).catch(() => undefined)
    this.notify()
    return 'done'
  }

  private clear(): void {
    if (this.timer === undefined) return
    ;(this.options.clearTimer ?? ((handle) => globalThis.clearTimeout(handle as number)))(this.timer)
    this.timer = undefined
  }

  /** Sets the clock for the earliest item that is waiting out a failure. */
  private async schedule(): Promise<void> {
    this.clear()
    let items: OutboxItem[]
    try {
      items = (await this.options.outbox.list()).filter((item) => item.problem === null)
    } catch {
      return
    }
    const holding = this.options.hold?.() === true
    if (items.length === 0 && !holding) return
    // While a ride is on, look again later; otherwise when the earliest wait is over.
    const delay = holding || items.length === 0 ? FIRST_RETRY_MS : Math.max(Math.min(...items.map((item) => item.nextAttemptAt)) - this.now(), 1000)
    const every = this.options.setTimer ?? ((handler, milliseconds) => globalThis.setTimeout(handler, milliseconds))
    this.timer = every(() => {
      this.timer = undefined
      void this.flush('due')
    }, delay)
  }
}
