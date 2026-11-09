// A scripted clock for tests and for the simulated trainer: timers run when time is moved on.
// No DOM, no real timers. A journal in memory for the ride engine's tests.

import type { CapabilityStorage } from './ftms'
import type { RecordingJournal, RideContext, RideEventEntry, RideJournalStore, RideSampleEntry } from './recorder'

export class ScriptedTimers {
  private now = 0
  private due: { at: number; action: () => void }[] = []

  /** Seconds on the scripted clock. */
  get seconds(): number {
    return this.now
  }

  /** Runs `action` after `seconds` of scripted time; usable as a `Schedule`. */
  schedule = (seconds: number, action: () => void): void => {
    this.due.push({ at: this.now + seconds, action })
  }

  /** Moves time on, running every timer that comes due, earliest first (first scheduled on a tie). */
  advance(seconds: number): void {
    const end = this.now + seconds
    for (;;) {
      let next = -1
      for (const [index, entry] of this.due.entries()) {
        if (entry.at <= end && (next === -1 || entry.at < (this.due[next] as { at: number }).at)) next = index
      }
      if (next === -1) break
      const [entry] = this.due.splice(next, 1) as [{ at: number; action: () => void }]
      this.now = entry.at
      entry.action()
    }
    this.now = end
  }
}

/** Where paired devices and trainer capabilities are kept, in memory (IndexedDB in the app). */
export class MemoryCapabilityStorage implements CapabilityStorage {
  readonly values = new Map<string, string>()

  async get(key: string): Promise<string | undefined> {
    return this.values.get(key)
  }
  async set(key: string, value: string): Promise<void> {
    this.values.set(key, value)
  }
  async remove(key: string): Promise<void> {
    this.values.delete(key)
  }
}

/** A monotonic clock a test sets by hand, as a `MonotonicTimeSource`. */
export class TestClock {
  time = 0

  get source(): { readonly now: () => number } {
    return { now: () => this.time }
  }
}

/** Swift's `#expect(throws: Kind.case)`: the action throws this error class with this `kind`. */
export function expectKind<Kind extends string>(
  action: () => unknown,
  errorClass: new (kind: never) => Error & { kind: Kind },
  kind: Kind,
): void {
  let caught: unknown
  try {
    action()
  } catch (error) {
    caught = error
  }
  if (!(caught instanceof errorClass)) throw new Error(`Expected a ${errorClass.name} (${kind}), got ${String(caught)}`)
  if (caught.kind !== kind) throw new Error(`Expected ${errorClass.name} ${kind}, got ${caught.kind}`)
}

// MARK: A journal in memory

/** The ride a `MemoryJournal` holds, with the figures `RideRecord` derives from it. */
export interface MemoryRide {
  readonly id: string
  readonly startedAt: Date
  readonly context: RideContext
  readonly ftpWatts: number | null
  readonly samples: readonly RideSampleEntry[]
  readonly events: readonly RideEventEntry[]
  /** `RideRecord.ending`: completed, ended early, or interrupted (neither was recorded). */
  readonly ending: 'completed' | 'endedEarly' | 'interrupted'
  readonly averagePower: number | undefined
  readonly averageHeartRate: number | undefined
  readonly averageCadence: number | undefined
  /** The latest workout second a sample carries. */
  readonly recordedSeconds: number | undefined
}

/** `RideRecord.average`: the arithmetic mean of received readings only, as a running mean. */
function average(readings: readonly number[]): number | undefined {
  if (readings.length === 0) return undefined
  let mean = 0
  readings.forEach((reading, index) => {
    mean += (reading - mean) / (index + 1)
  })
  return mean
}

const defined = (values: readonly (number | undefined)[]): number[] => values.filter((value): value is number => value !== undefined)

export class MemoryJournal implements RecordingJournal {
  readonly id: string
  outcome: 'finalized' | 'discarded' | undefined
  readonly samples: RideSampleEntry[] = []
  readonly events: RideEventEntry[] = []
  private readonly context: RideContext
  private readonly ftpWatts: number | null
  private readonly startedAt: Date

  constructor(id: string, startedAt: Date, ftpWatts: number | null, context: RideContext) {
    this.id = id
    this.startedAt = startedAt
    this.ftpWatts = ftpWatts
    this.context = context
  }

  recordEvent(event: RideEventEntry): void {
    this.events.push(event)
  }

  recordSample(sample: RideSampleEntry): void {
    this.samples.push(sample)
  }

  finalize(): void {
    this.outcome = 'finalized'
  }

  discard(): void {
    this.outcome = 'discarded'
  }

  load(): MemoryRide {
    return this.ride
  }

  get ride(): MemoryRide {
    const elapsed = defined(this.samples.map((sample) => sample.elapsed))
    return {
      id: this.id,
      startedAt: this.startedAt,
      context: this.context,
      ftpWatts: this.ftpWatts,
      samples: [...this.samples],
      events: [...this.events],
      ending: this.events.some((event) => event.kind === 'workoutCompleted')
        ? 'completed'
        : this.events.some((event) => event.kind === 'ended')
          ? 'endedEarly'
          : 'interrupted',
      averagePower: average(defined(this.samples.map((sample) => sample.power))),
      averageHeartRate: average(defined(this.samples.map((sample) => sample.heartRate))),
      averageCadence: average(defined(this.samples.map((sample) => sample.cadence))),
      recordedSeconds: elapsed.length === 0 ? undefined : Math.max(...elapsed),
    }
  }
}

/** Where a test's rides are journalled: in memory, standing in for the rider's rides folder. */
export class MemoryJournalStore implements RideJournalStore {
  readonly journals: MemoryJournal[] = []
  /** Set to make the next `create` fail, as a missing folder would. */
  failure: Error | undefined

  create(startedAt: Date, ftpWatts: number | null, context: RideContext): RecordingJournal {
    if (this.failure !== undefined) throw this.failure
    const journal = new MemoryJournal(`ride-${this.journals.length + 1}`, startedAt, ftpWatts, context)
    this.journals.push(journal)
    return journal
  }

  /** `RideJournal.saved(in:)`: the rides that were finalized. */
  saved(): MemoryRide[] {
    return this.journals.filter((journal) => journal.outcome === 'finalized').map((journal) => journal.ride)
  }

  /** `RideJournal.unfinished(in:)`: the rides neither saved nor discarded, offered for recovery. */
  unfinished(): MemoryRide[] {
    return this.journals.filter((journal) => journal.outcome === undefined).map((journal) => journal.ride)
  }
}
