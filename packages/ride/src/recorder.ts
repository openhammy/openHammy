// Writes one ride's runtime events and 1 Hz samples to its journal as they happen. Ported from the
// Swift RideRecorder. The journal itself (file format, atomic writes, recovery) is `journal.ts`: the
// recorder writes through the small `RecordingJournal` port below, and a journal store implements it
// (`StorageJournalStore` for the real journal, `MemoryJournalStore` in the engine's tests).
// Samples carry the target and workout clock plus only received sensor observations.

import type { RuntimeEvent, RuntimeState } from './runtime'
import type { SensorReadings } from './sensors'

/** What the journal records about a ride (`RideEvent.Kind`), under the Swift case names. */
export type RideEventKind =
  | 'ergReleased'
  | 'ergResumed'
  | 'dropout'
  | 'reconnect'
  | 'paused'
  | 'resumed'
  | 'stepSkipped'
  | 'stepExtended'
  | 'biasChanged'
  | 'intervalExtended'
  /** The workout reached its end, or the rider ended it early. */
  | 'workoutCompleted'
  | 'ended'
  | 'stepEntered'
  | 'stepExited'
  | 'spinningUp'
  /** Legacy: written only by an early build that had a held-off state and a Resume ERG button. */
  | 'heldOff'
  | 'manualErgResume'
  | 'controlGranted'
  | 'controlLost'
  | 'commandFailed'
  /** The trainer acknowledged leaving ERG for a free effort, or did not. */
  | 'freeEffortReleased'
  | 'freeEffortReleaseFailed'
  /** The rider shifted a virtual gear; `value` is the new gear. Kept in the journal only, never in the FIT file. */
  | 'gearChanged'
  /** A second release within the held-off window: ERG waits for steady pedalling before the target returns. */
  | 'ergHeldOff'

export type RideSource = 'trainer' | 'simulated'

/** What was ridden and where the data came from; stored once in the journal header. */
export interface RideContext {
  readonly workoutId: string
  readonly workoutName: string
  readonly plannedSeconds: number
  /** `simulated` rides carry no sensor readings. */
  readonly source: RideSource
  /** The workout's tolerance band (a fraction of the target); absent for a ride recorded before it was. */
  readonly tolerance?: number
  /** The plan entry the ride was started from (Today or Plan); linked to the ride once it is saved. */
  readonly planEntryId?: string
}

export interface RideEventEntry {
  readonly t: Date
  readonly kind: RideEventKind
  /** The new bias or extension seconds where applicable. */
  readonly value?: number
  /** Runtime workout seconds at this transition, excluding pauses. */
  readonly elapsed?: number
}

export interface RideSampleEntry {
  readonly t: Date
  readonly power?: number
  readonly targetPower?: number
  readonly cadence?: number
  readonly heartRate?: number
  readonly speed?: number
  /** The runtime's workout elapsed seconds when the sample was taken; it excludes paused time. */
  readonly elapsed?: number
}

/** One ride's journal, as the recorder writes it. A write that fails throws. */
export interface RecordingJournal {
  readonly id: string
  /** Set once the ride was saved or thrown away. */
  readonly outcome: 'finalized' | 'discarded' | undefined
  recordEvent(event: RideEventEntry): void
  recordSample(sample: RideSampleEntry): void
  /** Saves the ride. */
  finalize(): void
  discard(): void
  /** What has been recorded so far, read back (the shape is the journal slice's). */
  load(): unknown
}

/** Where rides are journalled: creates the journal of a ride that starts. Throws when it cannot. */
export interface RideJournalStore {
  create(startedAt: Date, ftpWatts: number | null, context: RideContext): RecordingJournal
}

const describeError = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** `error.localizedDescription`: the message of a thrown error. */
export { describeError }

export interface RideRecorderOptions {
  /** The simulated write failure of debug builds: the first write fails as a full disk would. */
  readonly failsRecording?: boolean
  readonly wallDate?: () => Date
}

export class RideRecorder {
  private readonly journal: RecordingJournal | null = null
  private handledEvents = 0
  private message: string | null = null
  private readonly failsRecording: boolean
  private readonly wallDate: () => Date

  constructor(context: RideContext, ftpWatts: number | null, store: RideJournalStore, options: RideRecorderOptions = {}) {
    this.failsRecording = options.failsRecording ?? false
    this.wallDate = options.wallDate ?? (() => new Date())
    try {
      this.journal = store.create(this.wallDate(), ftpWatts, context)
    } catch (error) {
      this.message = `Recording unavailable: ${describeError(error)}`
    }
  }

  /** Why recording stopped or never began. */
  get failure(): string | null {
    return this.message
  }

  get rideID(): string | undefined {
    return this.journal?.id
  }

  get isRecording(): boolean {
    return this.journal !== null && this.journal.outcome === undefined && this.message === null
  }

  get isSaved(): boolean {
    return this.journal?.outcome === 'finalized'
  }

  /** A write failed after the journal was created; what it holds is offered for recovery. */
  get keepsUnfinishedRide(): boolean {
    return this.journal !== null && this.journal.outcome === undefined && this.message !== null
  }

  /** Writes the runtime events not yet written, in order. */
  record(events: readonly RuntimeEvent[]): void {
    if (!this.isRecording || !(events.length > this.handledEvents)) return
    for (const event of events.slice(this.handledEvents)) {
      let kind: RideEventKind
      let value: number | undefined
      switch (event.kind.type) {
        case 'paused':
          kind = 'paused'
          break
        case 'resumed':
          kind = 'resumed'
          break
        case 'skipped':
          kind = 'stepSkipped'
          break
        case 'extended':
          kind = 'stepExtended'
          value = event.kind.seconds
          break
        case 'biasChanged':
          kind = 'biasChanged'
          value = event.kind.multiplier
          break
        case 'workoutCompleted':
          kind = 'workoutCompleted'
          break
        case 'stepEntered':
          kind = 'stepEntered'
          value = event.kind.index
          break
        case 'stepExited':
          kind = 'stepExited'
          value = event.kind.index
          break
      }
      this.write((journal) =>
        journal.recordEvent({ t: this.wallDate(), kind, ...(value === undefined ? {} : { value }), elapsed: event.elapsedSeconds }),
      )
    }
    this.handledEvents = events.length
  }

  sample(state: RuntimeState, readings: SensorReadings = {}): void {
    if (!this.isRecording) return
    const target = state.paused ? undefined : state.currentTarget?.watts
    this.write((journal) =>
      journal.recordSample({
        t: this.wallDate(),
        ...(readings.power === undefined ? {} : { power: readings.power }),
        ...(target === undefined ? {} : { targetPower: target }),
        ...(readings.cadence === undefined ? {} : { cadence: readings.cadence }),
        ...(readings.heartRate === undefined ? {} : { heartRate: readings.heartRate }),
        elapsed: state.elapsedSeconds,
      }),
    )
  }

  controlEvent(kind: RideEventKind, elapsed: number | undefined, at?: Date): void {
    if (!this.isRecording) return
    const t = at ?? this.wallDate()
    this.write((journal) => journal.recordEvent({ t, kind, ...(elapsed === undefined ? {} : { elapsed }) }))
  }

  gearChanged(gear: number, elapsed: number | undefined): void {
    if (!this.isRecording) return
    this.write((journal) =>
      journal.recordEvent({ t: this.wallDate(), kind: 'gearChanged', value: gear, ...(elapsed === undefined ? {} : { elapsed }) }),
    )
  }

  connectionChanged(connected: boolean, elapsed: number | undefined): void {
    if (!this.isRecording) return
    this.write((journal) =>
      journal.recordEvent({ t: this.wallDate(), kind: connected ? 'reconnect' : 'dropout', ...(elapsed === undefined ? {} : { elapsed }) }),
    )
  }

  /** Saves the ride to History; `endedEarly` marks a rider-ended partial ride. */
  finish(endedEarly: boolean, elapsed?: number): void {
    if (!this.isRecording) return
    if (endedEarly) {
      this.write((journal) => journal.recordEvent({ t: this.wallDate(), kind: 'ended', ...(elapsed === undefined ? {} : { elapsed }) }))
    }
    this.write((journal) => journal.finalize())
  }

  /**
   * What has been recorded so far, read back from the journal, for figures such as the End sheet's
   * TSS so far. Undefined when there is no readable journal.
   */
  soFar(): unknown {
    if (this.journal === null) return undefined
    try {
      return this.journal.load()
    } catch {
      return undefined
    }
  }

  discard(): void {
    if (!this.isRecording) return
    this.write((journal) => journal.discard())
  }

  private write(operation: (journal: RecordingJournal) => void): void {
    if (this.journal === null || this.message !== null) return
    if (this.failsRecording) {
      this.message = 'Recording stopped: simulated write failure'
      return
    }
    try {
      operation(this.journal)
    } catch (error) {
      this.message = `Recording stopped: ${describeError(error)}`
    }
  }
}
