// The engine records a ride synchronously (a sample every second, an event the moment it happens),
// and storage is asynchronous. This is the bridge: the ride is kept in memory as it is recorded, and
// each write is queued to the real `RideJournal` in order. Input is checked on the spot, with the
// journal's own rules, so a bad sample still fails the call that gave it. A write that fails in
// storage can only be reported afterwards: the next call throws `writerFailed`, `failure` holds the
// error, and `flush()` rejects with it. The browser may lose queued writes if the tab dies before
// they land; that is the same boundary the journal documents, one second wide.
import {
  RideJournal,
  type RideEvent,
  type StoredRide,
  RideJournalError,
  type RideSample,
  normalizeId,
  validateContext,
  validateEvent,
  validateFtp,
  validateSample,
} from './journal'
import type { JournalStorage } from './journalStorage'
import type { RecordingJournal, RideContext, RideEventEntry, RideJournalStore, RideSampleEntry } from './recorder'

const seconds = (date: Date): number => date.getTime() / 1000

/** One ride's journal, as the engine's recorder writes it, over a `RideJournal` in storage. */
export class JournalRecording implements RecordingJournal {
  readonly id: string
  outcome: 'finalized' | 'discarded' | undefined
  private readonly samples: RideSample[] = []
  private readonly events: RideEvent[] = []
  private readonly journal: Promise<RideJournal>
  private queue: Promise<void>
  private failed: unknown
  private hasFailed = false
  private readonly startedAt: number
  private readonly ftpWatts: number | null
  private readonly context: RideContext

  constructor(storage: JournalStorage, startedAt: Date, ftpWatts: number | null, context: RideContext, id: string) {
    const ride = normalizeId(id)
    if (ride === undefined) throw new RideJournalError('invalidHeader')
    validateFtp(ftpWatts, context)
    validateContext(context)
    if (!Number.isFinite(startedAt.getTime())) throw new RideJournalError('invalidTimestamp')
    this.id = ride
    this.startedAt = seconds(startedAt)
    this.ftpWatts = ftpWatts
    this.context = context
    this.journal = RideJournal.create(storage, { id: ride, startedAt: this.startedAt, ftpWatts, context })
    this.queue = this.journal.then(
      () => undefined,
      (error: unknown) => this.fail(error),
    )
  }

  /** The error of the first write that failed in storage, once it has. */
  get failure(): unknown {
    return this.failed
  }

  recordSample(entry: RideSampleEntry): void {
    this.ensureOpen()
    const sample: RideSample = {
      t: seconds(entry.t),
      power: entry.power ?? null,
      targetPower: entry.targetPower ?? null,
      cadence: entry.cadence ?? null,
      heartRate: entry.heartRate ?? null,
      speed: entry.speed ?? null,
      elapsed: entry.elapsed ?? null,
    }
    validateSample(sample)
    this.samples.push(sample)
    this.enqueue((journal) => journal.recordSample(sample))
  }

  recordEvent(entry: RideEventEntry): void {
    this.ensureOpen()
    const event: RideEvent = { t: seconds(entry.t), kind: entry.kind, value: entry.value ?? null, elapsed: entry.elapsed ?? null }
    validateEvent(event)
    this.events.push(event)
    this.enqueue((journal) => journal.recordEvent(event))
  }

  finalize(): void {
    this.ensureOpen()
    this.outcome = 'finalized'
    this.enqueue((journal) => journal.finalize())
  }

  discard(): void {
    this.ensureOpen()
    this.outcome = 'discarded'
    this.enqueue((journal) => journal.discard(true))
  }

  /** What has been recorded so far. */
  load(): StoredRide {
    return {
      id: this.id,
      startedAt: this.startedAt,
      ftpWatts: this.ftpWatts,
      context: this.context,
      samples: [...this.samples],
      events: [...this.events],
      outcome: this.outcome ?? null,
    }
  }

  /** Resolves once every write so far is in storage; rejects with the error of the first one that failed. */
  async flush(): Promise<void> {
    await this.queue
    if (this.hasFailed) throw this.failed
  }

  private ensureOpen(): void {
    if (this.outcome !== undefined) throw new RideJournalError('closedRide')
    if (this.hasFailed) throw new RideJournalError('writerFailed')
  }

  private fail(error: unknown): void {
    if (this.hasFailed) return
    this.hasFailed = true
    this.failed = error
  }

  private enqueue(operation: (journal: RideJournal) => Promise<void>): void {
    this.queue = this.queue.then(async () => {
      if (this.hasFailed) return
      try {
        await operation(await this.journal)
      } catch (error) {
        this.fail(error)
      }
    })
  }
}

/** Where the engine's rides are journalled: a `RideJournal` in this storage, one per ride. */
export class StorageJournalStore implements RideJournalStore {
  private readonly recordings: JournalRecording[] = []

  constructor(
    private readonly storage: JournalStorage,
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  create(startedAt: Date, ftpWatts: number | null, context: RideContext): JournalRecording {
    const recording = new JournalRecording(this.storage, startedAt, ftpWatts, context, this.newId())
    this.recordings.push(recording)
    return recording
  }

  /** Resolves once every ride's writes so far are in storage; rejects with the first failure. */
  async flush(): Promise<void> {
    await Promise.all(this.recordings.map((recording) => recording.flush()))
  }
}
