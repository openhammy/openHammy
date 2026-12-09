// The ride journal, ported from the Swift RideJournal (and the stored fields of its RideRecord, and the
// RideDeletion tombstones the saved-ride count reads). One journal file per ride: an append-only
// run of framed JSON records, each a 4-byte big-endian length, the JSON, and an 8-byte FNV-1a
// checksum. A torn final frame is ignored when the journal is read and cut off before anything more
// is appended. Swift writes the files with POSIX calls; here they go through a `JournalStorage`
// (IndexedDB in the browser, memory in tests), so every operation that touches storage is async.
//
// Files in the folder: `<id>.ridejournal` while the ride is recorded, `<id>.ride` once it is saved
// or discarded, `<id>.ridedeleted` for a deleted ride's tombstone.
//
// Differences from Swift, all forced by the platform: times are Unix seconds as plain numbers (a
// JS `Date` keeps milliseconds, the journal keeps what Swift's `Date` does), ids are lowercase,
// and the storage makes `create` and `replace` atomic itself, so there are no staging files.
// Frames carry times as seconds since 2001-01-01 (Foundation's reference date), like Swift's.
import { freeRideId } from '@openhammy/domain/libraryWorkout'
import { type RideSample, referenceDateOffset } from '@openhammy/domain/rideSamples'
import { FtpTest } from './ftpTest'
import { type JournalStorage, StorageError, concatBytes } from './journalStorage'
import type { RideContext, RideEventKind } from './recorder'
import { type RideRecord, stepIndex } from './summary'

export type { RideSample }

// MARK: Events

/** The raw value Swift writes for each kind (`RideEvent.Kind`), which is what frames and rows carry. */
const kindRawValues = {
  ergReleased: 'erg_released',
  ergResumed: 'erg_resumed',
  dropout: 'dropout',
  reconnect: 'reconnect',
  paused: 'paused',
  resumed: 'resumed',
  stepSkipped: 'step_skipped',
  stepExtended: 'step_extended',
  biasChanged: 'bias_changed',
  intervalExtended: 'interval_extended',
  workoutCompleted: 'workout_completed',
  ended: 'ended',
  stepEntered: 'step_entered',
  stepExited: 'step_exited',
  spinningUp: 'spinning_up',
  heldOff: 'held_off',
  manualErgResume: 'manual_erg_resume',
  controlGranted: 'control_granted',
  controlLost: 'control_lost',
  commandFailed: 'command_failed',
  freeEffortReleased: 'free_effort_released',
  freeEffortReleaseFailed: 'free_effort_release_failed',
  ergHeldOff: 'erg_held_off',
} as const satisfies Record<RideEventKind, string>

const kindsByRawValue = new Map<string, RideEventKind>(
  (Object.entries(kindRawValues) as [RideEventKind, string][]).map(([kind, raw]) => [raw, kind]),
)

/** `stepEntered` is written `step_entered`. */
export function rideEventRawValue(kind: RideEventKind): string {
  return kindRawValues[kind]
}

/** The kind a raw value names, or undefined for one this build does not know. */
export function rideEventKind(raw: string): RideEventKind | undefined {
  return kindsByRawValue.get(raw)
}

/**
 * One transition the caller maps from the runtime or trainer into wall-clock time. `value` holds the
 * new bias or extension seconds where applicable; `elapsed` is the runtime workout seconds at this
 * transition, excluding pauses (null in older journals).
 */
export interface RideEvent {
  readonly t: number
  readonly kind: RideEventKind
  readonly value: number | null
  readonly elapsed: number | null
}

export function rideEvent(t: number, kind: RideEventKind, extra: { value?: number | null; elapsed?: number | null } = {}): RideEvent {
  return { t, kind, value: extra.value ?? null, elapsed: extra.elapsed ?? null }
}

/** A sample with only the readings given; the rest are missing, never filled in. */
export function rideSample(t: number, readings: Partial<Omit<RideSample, 't'>> = {}): RideSample {
  return {
    t,
    power: readings.power ?? null,
    targetPower: readings.targetPower ?? null,
    cadence: readings.cadence ?? null,
    heartRate: readings.heartRate ?? null,
    speed: readings.speed ?? null,
    elapsed: readings.elapsed ?? null,
  }
}

// MARK: The ride

export type RideOutcome = 'finalized' | 'discarded'

/** One ride as its journal file holds it (the Swift `RideRecord`'s stored fields). The figures derived from it are the summary's (`summary.ts`), read through `rideRecord`. */
export interface StoredRide {
  readonly id: string
  /** Unix seconds. */
  readonly startedAt: number
  /** Explicitly entered, real ride-time FTP. Null only for a ride without one (the Ramp Test ridden before an FTP was entered, or a free ride): never a guess. */
  readonly ftpWatts: number | null
  readonly context: RideContext | null
  readonly samples: readonly RideSample[]
  readonly events: readonly RideEvent[]
  /** Null while the ride is unfinished. */
  readonly outcome: RideOutcome | null
}

const date = (seconds: number): Date => new Date(seconds * 1000)

/** The readings that were recorded; a missing one is left out, never filled in. */
function recorded<Key extends string>(readings: Readonly<Record<Key, number | null>>): Partial<Record<Key, number>> {
  return Object.fromEntries(Object.entries(readings).filter(([, value]) => value !== null)) as Partial<Record<Key, number>>
}

/** The stored ride as the summary reads it: times as dates, missing readings absent. */
export function rideRecord(ride: StoredRide): RideRecord {
  return {
    id: ride.id,
    startedAt: date(ride.startedAt),
    ftpWatts: ride.ftpWatts,
    ...(ride.context === null ? {} : { context: ride.context }),
    samples: ride.samples.map(({ t, ...readings }) => ({ t: date(t), ...recorded(readings) })),
    events: ride.events.map(({ t, kind, ...readings }) => ({ t: date(t), kind, ...recorded(readings) })),
  }
}

/** The arithmetic mean as a running mean, in the order the readings came. */
function average(readings: readonly number[]): number | null {
  if (readings.length === 0) return null
  let mean = 0
  readings.forEach((reading, index) => {
    mean += (reading - mean) / (index + 1)
  })
  return mean
}

const received = (values: readonly (number | null)[]): number[] => values.filter((value): value is number => value !== null)

/** Arithmetic mean of observed 1 Hz readings only; targets and missing samples do not count. */
export function averagePower(ride: StoredRide): number | null {
  return average(received(ride.samples.map((sample) => sample.power)))
}

export function averageHeartRate(ride: StoredRide): number | null {
  return average(received(ride.samples.map((sample) => sample.heartRate)))
}

export function averageCadence(ride: StoredRide): number | null {
  return average(received(ride.samples.map((sample) => sample.cadence)))
}

// MARK: Errors

export class RideJournalError extends Error {
  /**
   * `invalidFTP`, `invalidReading`, `invalidTimestamp`, `invalidEvent`, `invalidHeader`: what was
   * given or read is not a valid ride. `corruptRecord`: a frame is damaged. `unsupportedVersion`:
   * written by a newer build. `closedRide`: the ride is finished. `unconfirmedDiscard`: discard
   * without the rider's choice. `writerFailed`: an earlier write failed, so none is safe.
   */
  readonly kind: RideJournalErrorKind

  constructor(kind: RideJournalErrorKind) {
    super(kind)
    this.name = 'RideJournalError'
    this.kind = kind
  }
}

export type RideJournalErrorKind =
  | 'invalidFTP'
  | 'invalidReading'
  | 'invalidTimestamp'
  | 'invalidEvent'
  | 'invalidHeader'
  | 'corruptRecord'
  | 'unsupportedVersion'
  | 'closedRide'
  | 'unconfirmedDiscard'
  | 'writerFailed'

// MARK: Validation

/** The header version of a ride without an FTP. Apps from before it can't read such a ride. */
const noFtpHeaderVersion = 2

/** Workouts ridden without an FTP: the Ramp Test (`FTPTest.ridesWithoutFTP`) and a free ride, which has no target to scale. */
const ridesWithoutFtp = (workoutId: string): boolean => workoutId === freeRideId || FtpTest.withWorkoutId(workoutId)?.ridesWithoutFtp === true

/** A ride needs a real, positive FTP, except the Ramp Test and a free ride, which may have none. */
export function validateFtp(ftpWatts: number | null, context: RideContext | null | undefined): void {
  if (ftpWatts !== null) {
    if (!(Number.isFinite(ftpWatts) && ftpWatts > 0)) throw new RideJournalError('invalidFTP')
  } else if (context === null || context === undefined || !ridesWithoutFtp(context.workoutId)) {
    throw new RideJournalError('invalidFTP')
  }
}

const nonNegative = (value: number | null | undefined): boolean => value === null || value === undefined || (Number.isFinite(value) && value >= 0)

export function validateSample(sample: RideSample): void {
  if (!Number.isFinite(sample.t)) throw new RideJournalError('invalidTimestamp')
  const readings = [sample.power, sample.targetPower, sample.cadence, sample.heartRate, sample.speed, sample.elapsed]
  if (!readings.every(nonNegative)) throw new RideJournalError('invalidReading')
}

export function validateContext(context: RideContext): void {
  if (!(Number.isFinite(context.plannedSeconds) && context.plannedSeconds >= 0) || !nonNegative(context.tolerance)) {
    throw new RideJournalError('invalidHeader')
  }
  // The plan entry is a UUID in Swift; a string that is not one cannot be written back.
  if (context.planEntryId !== undefined && normalizeId(context.planEntryId) === undefined) throw new RideJournalError('invalidHeader')
}

export function validateEvent(event: RideEvent): void {
  if (!Number.isFinite(event.t)) throw new RideJournalError('invalidTimestamp')
  if (!nonNegative(event.elapsed)) throw new RideJournalError('invalidEvent')
  switch (event.kind) {
    case 'stepEntered':
    case 'stepExited':
      if (event.value === null || stepIndex(event.value) === undefined || event.elapsed === null) throw new RideJournalError('invalidEvent')
      break
    case 'stepExtended':
    case 'biasChanged':
    case 'intervalExtended':
      if (event.value === null || !(Number.isFinite(event.value) && event.value > 0)) throw new RideJournalError('invalidEvent')
      break
    default:
      if (!nonNegative(event.value)) throw new RideJournalError('invalidEvent')
  }
}

// MARK: Ids and names

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The id in the one form the journal uses (lowercase); undefined when it is not a UUID. */
export function normalizeId(id: string): string | undefined {
  const lower = id.toLowerCase()
  return uuidPattern.test(lower) ? lower : undefined
}

const journalExtension = 'ridejournal'
const rideExtension = 'ride'
const tombstoneExtension = 'ridedeleted'

/** The active file of an unfinished ride (`journalURL(for:in:)`). */
export function journalName(id: string): string {
  return `${id}.${journalExtension}`
}

/** The file a saved or discarded ride ends up in. */
export function rideFileName(id: string): string {
  return `${id}.${rideExtension}`
}

function tombstoneName(id: string): string {
  return `${id}.${tombstoneExtension}`
}

/** The part of a file name before its last dot when what follows is `extension`; undefined otherwise. */
function stemOf(name: string, extension: string): string | undefined {
  const suffix = `.${extension}`
  return name.length > suffix.length && name.endsWith(suffix) ? name.slice(0, -suffix.length) : undefined
}

// MARK: Frames

const encoder = new TextEncoder()

/** FNV-1a over 64 bits, in two 32-bit halves: `(hash ^ byte) * 1099511628211` for each byte. */
function checksum(bytes: Uint8Array): Uint8Array {
  let high = 0xcbf29ce4
  let low = 0x84222325
  for (const byte of bytes) {
    low = (low ^ byte) >>> 0
    // Multiplying by 2^40 + 0x1b3: the 0x1b3 part carries from low into high, the 2^40 part adds low << 8 to high.
    const product = low * 0x1b3
    const carry = Math.floor(product / 0x100000000)
    const newLow = product % 0x100000000
    high = (high * 0x1b3 + carry + (low & 0x00ffffff) * 0x100) % 0x100000000
    low = newLow
  }
  const out = new Uint8Array(8)
  const view = new DataView(out.buffer)
  view.setUint32(0, high)
  view.setUint32(4, low)
  return out
}

type Entry =
  | { readonly type: 'header'; readonly id: string; readonly startedAt: number; readonly ftpWatts: number | null; readonly version: number; readonly context: RideContext | null }
  | { readonly type: 'sample'; readonly sample: RideSample }
  | { readonly type: 'event'; readonly event: RideEvent }
  | { readonly type: 'outcome'; readonly outcome: RideOutcome }

const orUndefined = (value: number | null | undefined): number | undefined => value ?? undefined

/** Swift's synthesized `Codable` for the journal's entry enum: one key naming the case, then its values. */
function entryJson(entry: Entry): unknown {
  switch (entry.type) {
    case 'header':
      return {
        header: {
          id: entry.id,
          startedAt: entry.startedAt - referenceDateOffset,
          ftpWatts: orUndefined(entry.ftpWatts),
          version: entry.version,
          context:
            entry.context === null
              ? undefined
              : {
                  workoutID: entry.context.workoutId,
                  workoutName: entry.context.workoutName,
                  plannedSeconds: entry.context.plannedSeconds,
                  source: entry.context.source,
                  tolerance: entry.context.tolerance,
                  planEntryID: entry.context.planEntryId === undefined ? undefined : normalizeId(entry.context.planEntryId),
                },
        },
      }
    case 'sample': {
      const { sample } = entry
      return {
        sample: {
          _0: {
            t: sample.t - referenceDateOffset,
            power: orUndefined(sample.power),
            targetPower: orUndefined(sample.targetPower),
            cadence: orUndefined(sample.cadence),
            heartRate: orUndefined(sample.heartRate),
            speed: orUndefined(sample.speed),
            elapsed: orUndefined(sample.elapsed),
          },
        },
      }
    }
    case 'event': {
      const { event } = entry
      return {
        event: {
          _0: { t: event.t - referenceDateOffset, kind: rideEventRawValue(event.kind), value: orUndefined(event.value), elapsed: orUndefined(event.elapsed) },
        },
      }
    }
    case 'outcome':
      return { outcome: { _0: entry.outcome } }
  }
}

/** One record as written to the file: length, payload, checksum. */
function frame(entry: Entry): Uint8Array {
  const payload = encoder.encode(JSON.stringify(entryJson(entry)))
  const length = new Uint8Array(4)
  new DataView(length.buffer).setUint32(0, payload.length)
  return concatBytes(length, payload, checksum(payload))
}

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const corrupt = (): RideJournalError => new RideJournalError('corruptRecord')

function required(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw corrupt()
  return value
}

/** A `Double?` key: absent or null is nil. */
function optional(value: unknown): number | null {
  return value === undefined || value === null ? null : required(value)
}

function text(value: unknown): string {
  if (typeof value !== 'string') throw corrupt()
  return value
}

function idOf(value: unknown): string {
  const id = normalizeId(text(value))
  if (id === undefined) throw corrupt()
  return id
}

function contextOf(value: unknown): RideContext {
  if (!isObject(value)) throw corrupt()
  const source = value['source']
  if (source !== 'simulated' && source !== 'trainer') throw corrupt()
  const tolerance = optional(value['tolerance'])
  const planEntryId = value['planEntryID']
  return {
    workoutId: text(value['workoutID']),
    workoutName: text(value['workoutName']),
    plannedSeconds: required(value['plannedSeconds']),
    source,
    ...(tolerance === null ? {} : { tolerance }),
    ...(planEntryId === undefined || planEntryId === null ? {} : { planEntryId: idOf(planEntryId) }),
  }
}

function decodeEntry(payload: Uint8Array): Entry {
  let json: unknown
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload))
  } catch {
    throw corrupt()
  }
  if (!isObject(json)) throw corrupt()
  const keys = Object.keys(json)
  const key = keys[0]
  if (keys.length !== 1 || key === undefined) throw corrupt()
  const body = json[key]
  if (!isObject(body)) throw corrupt()
  switch (key) {
    case 'header': {
      const context = body['context']
      return {
        type: 'header',
        id: idOf(body['id']),
        startedAt: required(body['startedAt']) + referenceDateOffset,
        ftpWatts: optional(body['ftpWatts']),
        version: required(body['version']),
        context: context === undefined || context === null ? null : contextOf(context),
      }
    }
    case 'sample': {
      const sample = body['_0']
      if (!isObject(sample)) throw corrupt()
      return {
        type: 'sample',
        sample: {
          t: required(sample['t']) + referenceDateOffset,
          power: optional(sample['power']),
          targetPower: optional(sample['targetPower']),
          cadence: optional(sample['cadence']),
          heartRate: optional(sample['heartRate']),
          speed: optional(sample['speed']),
          elapsed: optional(sample['elapsed']),
        },
      }
    }
    case 'event': {
      const event = body['_0']
      if (!isObject(event)) throw corrupt()
      const kind = rideEventKind(text(event['kind']))
      if (kind === undefined) throw corrupt()
      return { type: 'event', event: { t: required(event['t']) + referenceDateOffset, kind, value: optional(event['value']), elapsed: optional(event['elapsed']) } }
    }
    case 'outcome': {
      const outcome = body['_0']
      if (outcome !== 'finalized' && outcome !== 'discarded') throw corrupt()
      return { type: 'outcome', outcome }
    }
    default:
      throw corrupt()
  }
}

function headerEntry(id: string, startedAt: number, ftpWatts: number | null, context: RideContext | null): Entry {
  return { type: 'header', id, startedAt, ftpWatts, version: ftpWatts === null ? noFtpHeaderVersion : 1, context }
}

/** The frames of a ride read back from bytes: the ride, and how many bytes of them are complete. */
function replayBytes(data: Uint8Array): { ride: StoredRide; committedLength: number } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let offset = 0
  let header: { id: string; startedAt: number; ftpWatts: number | null; context: RideContext | null } | undefined
  const samples: RideSample[] = []
  const events: RideEvent[] = []
  let outcome: RideOutcome | null = null
  while (data.length - offset >= 4) {
    const length = view.getUint32(offset)
    const remaining = data.length - offset - 4
    if (length + 8 > remaining) break // torn final frame
    const start = offset + 4
    const end = start + length
    try {
      const payload = data.subarray(start, end)
      if (!bytesEqual(checksum(payload), data.subarray(end, end + 8))) throw corrupt()
      const entry = decodeEntry(payload)
      switch (entry.type) {
        case 'header':
          if (header !== undefined) throw new RideJournalError('invalidHeader')
          if (entry.version !== 1 && entry.version !== noFtpHeaderVersion) throw new RideJournalError('unsupportedVersion')
          if (entry.version === 1 && entry.ftpWatts === null) throw new RideJournalError('invalidFTP')
          validateFtp(entry.ftpWatts, entry.context)
          if (!Number.isFinite(entry.startedAt)) throw new RideJournalError('invalidTimestamp')
          if (entry.context !== null) validateContext(entry.context)
          header = { id: entry.id, startedAt: entry.startedAt, ftpWatts: entry.ftpWatts, context: entry.context }
          break
        case 'sample':
          if (header === undefined || outcome !== null) throw corrupt()
          validateSample(entry.sample)
          samples.push(entry.sample)
          break
        case 'event':
          if (header === undefined || outcome !== null) throw corrupt()
          validateEvent(entry.event)
          events.push(entry.event)
          break
        case 'outcome':
          if (header === undefined || outcome !== null) throw corrupt()
          outcome = entry.outcome
          break
      }
    } catch (error) {
      // Only the last write can be unsynced: a bad final frame or zero-filled tail is uncommitted.
      if (!(end + 8 === data.length || data.subarray(offset).every((byte) => byte === 0))) throw error
      break
    }
    offset = end + 8
  }
  if (header === undefined) throw new RideJournalError('invalidHeader')
  // A terminal marker followed by a torn write cannot turn a completed ride into unfinished.
  return { ride: { ...header, samples, events, outcome }, committedLength: offset }
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((byte, index) => byte === right[index])
}

/** A finished or discarded ride as the frames of its file, validated. */
function finishedData(ride: StoredRide): Uint8Array {
  if (ride.outcome === null) throw corrupt()
  validateFtp(ride.ftpWatts, ride.context)
  if (!Number.isFinite(ride.startedAt)) throw new RideJournalError('invalidTimestamp')
  if (ride.context !== null) validateContext(ride.context)
  ride.samples.forEach(validateSample)
  ride.events.forEach(validateEvent)
  const id = normalizeId(ride.id)
  if (id === undefined) throw new RideJournalError('invalidHeader')
  return concatBytes(
    frame(headerEntry(id, ride.startedAt, ride.ftpWatts, ride.context)),
    ...ride.samples.map((sample) => frame({ type: 'sample', sample })),
    ...ride.events.map((event) => frame({ type: 'event', event })),
    frame({ type: 'outcome', outcome: ride.outcome }),
  )
}

const byName = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0)

// MARK: Deleting a saved ride

export class RideDeletionError extends Error {
  /** `unfinished`: the ride is still being recorded or waits to be recovered: it is not a saved ride yet. */
  readonly kind = 'unfinished'

  constructor() {
    super('unfinished')
    this.name = 'RideDeletionError'
  }
}

/**
 * Deleting a saved ride. The rider's choice is written first, as a small tombstone next to the
 * rides (`<id>.ridedeleted`), and only then is the ride's file removed, so an interruption between
 * the two is finished by the next delete and a deleted ride never comes back. Tombstones are kept.
 */
export const RideDeletion = {
  /**
   * Removes a saved ride and records its tombstone. Idempotent: deleting a ride that is already
   * deleted, or that this device never had, leaves (or adds) only the tombstone.
   * @returns true when a ride file was removed.
   */
  async delete(storage: JournalStorage, id: string, at: Date = new Date()): Promise<boolean> {
    const ride = normalizeId(id)
    if (ride === undefined) throw new RideJournalError('invalidHeader')
    if (await storage.exists(journalName(ride))) throw new RideDeletionError()
    if (!(await storage.exists(tombstoneName(ride)))) {
      const deletedAt = at.toISOString().replace(/\.\d{3}Z$/u, 'Z')
      await storage.replace(tombstoneName(ride), encoder.encode(JSON.stringify({ id: ride, deletedAt })))
    }
    return RideDeletion.removeRideFile(storage, ride)
  },

  async isDeleted(storage: JournalStorage, id: string): Promise<boolean> {
    return storage.exists(tombstoneName(id.toLowerCase()))
  },

  /** Every ride deleted on this device. */
  async deletedIds(storage: JournalStorage): Promise<Set<string>> {
    const deleted = new Set<string>()
    for (const name of await storage.list()) {
      const stem = stemOf(name, tombstoneExtension)
      const id = stem === undefined ? undefined : normalizeId(stem)
      if (id !== undefined) deleted.add(id)
    }
    return deleted
  },

  /** Removes the ride file of a tombstoned ride, finishing a delete an interruption left half done. */
  async removeRideFile(storage: JournalStorage, id: string): Promise<boolean> {
    const name = rideFileName(id)
    if (!(await storage.exists(name))) return false
    await storage.remove(name)
    return true
  },
}

// MARK: The journal

/**
 * Append-only per-ride journal: one framed JSON record per write. A torn final frame is ignored on
 * replay and cut off before any further append. This is a local durability boundary, not a
 * guarantee against storage failure or the browser discarding site data. Operations on one journal
 * run in the order they were called, whether or not the caller waits for each; do not open two
 * writers for one ride.
 *
 * Header versions: 1 always carries `ftpWatts`; 2 is written only for a ride without an FTP, which
 * leaves it out. A ride with an FTP is still written as version 1, so older apps keep reading it.
 */
export class RideJournal {
  readonly id: string
  readonly startedAt: number
  readonly ftpWatts: number | null
  readonly context: RideContext | null
  /** The file the ride is in now: `<id>.ridejournal`, and `<id>.ride` once it is finished. */
  name: string
  outcome: RideOutcome | null
  private writerFailed = false
  private pending: Promise<unknown> = Promise.resolve()

  private constructor(
    private readonly storage: JournalStorage,
    name: string,
    ride: StoredRide,
  ) {
    this.name = name
    this.id = ride.id
    this.startedAt = ride.startedAt
    this.ftpWatts = ride.ftpWatts
    this.context = ride.context
    this.outcome = ride.outcome
  }

  /** Starts a ride's journal. Never overwrites a ride: a taken id fails with `EEXIST`. */
  static async create(
    storage: JournalStorage,
    options: { id?: string; startedAt: number; ftpWatts: number | null; context?: RideContext | null },
  ): Promise<RideJournal> {
    const context = options.context ?? null
    validateFtp(options.ftpWatts, context)
    if (context !== null) validateContext(context)
    if (!Number.isFinite(options.startedAt)) throw new RideJournalError('invalidTimestamp')
    const id = normalizeId(options.id ?? crypto.randomUUID())
    if (id === undefined) throw new RideJournalError('invalidHeader')
    // A finished ride no longer holds `<id>.ridejournal`, so also refuse its retired name.
    if (await storage.exists(rideFileName(id))) throw new StorageError('EEXIST')
    const ride: StoredRide = { id, startedAt: options.startedAt, ftpWatts: options.ftpWatts, context, samples: [], events: [], outcome: null }
    // Published with its committed header in one step, and never over a prior ride.
    await storage.create(journalName(id), frame(headerEntry(id, options.startedAt, options.ftpWatts, context)))
    return new RideJournal(storage, journalName(id), ride)
  }

  /** Reopen an unfinished ride after launch, trimming only an incomplete or unreadable final frame. */
  static async reopen(storage: JournalStorage, name: string): Promise<RideJournal> {
    const { ride, committedLength } = await RideJournal.replay(storage, name)
    if (ride.outcome !== null) throw new RideJournalError('closedRide')
    await storage.truncate(name, committedLength)
    return new RideJournal(storage, name, ride)
  }

  /**
   * Lists only unfinished rides; callers explicitly offer finalize or confirmed discard. Finished
   * journals are renamed out of the scan set, so launch cost does not grow with history. A corrupt
   * journal is reported in `unreadable` (`load` reports why), not silently skipped, and never hides
   * other rides.
   */
  static async unfinished(storage: JournalStorage): Promise<{ rides: StoredRide[]; unreadable: string[] }> {
    const rides: StoredRide[] = []
    const unreadable: string[] = []
    for (const name of await storage.list()) {
      if (stemOf(name, journalExtension) === undefined) continue
      let ride: StoredRide
      try {
        ride = (await RideJournal.replay(storage, name)).ride
      } catch {
        unreadable.push(name)
        continue
      }
      if (ride.outcome === null) rides.push(ride)
      else await RideJournal.retire(storage, name)
    }
    return { rides: rides.sort((left, right) => left.startedAt - right.startedAt), unreadable: unreadable.sort(byName) }
  }

  static async load(storage: JournalStorage, name: string): Promise<StoredRide> {
    return (await RideJournal.replay(storage, name)).ride
  }

  /**
   * Finalized rides, newest first. Discarded rides stay in storage but are not listed; a corrupt
   * `.ride` file is reported in `unreadable` and never hides other rides. Rides whose id is in
   * `excluding` are not replayed.
   */
  static async saved(storage: JournalStorage, excluding: ReadonlySet<string> = new Set()): Promise<{ rides: StoredRide[]; unreadable: string[] }> {
    const skipped = new Set([...excluding].map((id) => id.toLowerCase()))
    const rides: StoredRide[] = []
    const unreadable: string[] = []
    for (const name of await storage.list()) {
      const stem = stemOf(name, rideExtension)
      if (stem === undefined || skipped.has(stem.toLowerCase())) continue
      try {
        const { ride } = await RideJournal.replay(storage, name)
        if (ride.outcome === 'finalized') rides.push(ride)
      } catch {
        unreadable.push(name)
      }
    }
    return { rides: rides.sort((left, right) => right.startedAt - left.startedAt), unreadable: unreadable.sort(byName) }
  }

  /**
   * How many rides `saved` would list, without replaying them, so a rider whose history isn't on
   * screen can still be shown with a ride count. A saved ride ends with its outcome frame, so only
   * that frame is read; a file ending any other way (a torn write after the outcome) is replayed. A
   * ride whose delete was interrupted before its file went is not counted. Unlike `saved`, a file
   * damaged before its last frame is counted, not reported.
   */
  static async savedRideCount(storage: JournalStorage): Promise<number> {
    const deleted = await RideDeletion.deletedIds(storage)
    const finalized = frame({ type: 'outcome', outcome: 'finalized' })
    const discarded = frame({ type: 'outcome', outcome: 'discarded' })
    let count = 0
    for (const name of await storage.list()) {
      const stem = stemOf(name, rideExtension)
      if (stem === undefined || deleted.has(stem.toLowerCase())) continue
      const tail = await storage.tail(name, Math.max(finalized.length, discarded.length))
      if (tail !== undefined && endsWith(tail, finalized)) {
        count += 1
      } else if (tail !== undefined && endsWith(tail, discarded)) {
        // A discarded ride is not a saved one.
      } else {
        try {
          if ((await RideJournal.replay(storage, name)).ride.outcome === 'finalized') count += 1
        } catch {
          // Unreadable, and not told apart from a ride that is simply not saved.
        }
      }
    }
    return count
  }

  /**
   * Writes a finished ride recorded elsewhere (another device, through sync) as `<id>.ride`, in the
   * same file format a local ride ends up in. It is published in one step, never under the
   * `.ridejournal` name, so an interrupted import can never look like a ride to recover; a ride that
   * already exists locally is never overwritten (`EEXIST`).
   */
  static async importFinalized(storage: JournalStorage, ride: StoredRide): Promise<void> {
    if (ride.outcome !== 'finalized') throw corrupt()
    const data = finishedData(ride)
    const id = normalizeId(ride.id) as string
    if ((await storage.exists(rideFileName(id))) || (await storage.exists(journalName(id)))) throw new StorageError('EEXIST')
    await storage.create(rideFileName(id), data)
    // What was written reads back as the same ride, or it is not kept.
    let same = false
    try {
      same = bytesEqual(finishedData((await RideJournal.replay(storage, rideFileName(id))).ride), data)
    } catch {
      same = false
    }
    if (!same) {
      await storage.remove(rideFileName(id))
      throw corrupt()
    }
  }

  /** Moves a terminal journal to `<id>.ride`; on failure the next launch scan retries. Returns the name the ride is in. */
  private static async retire(storage: JournalStorage, name: string): Promise<string> {
    const stem = stemOf(name, journalExtension)
    if (stem === undefined) return name
    const closed = rideFileName(stem)
    try {
      if (await storage.exists(closed)) return name
      await storage.rename(name, closed)
      return closed
    } catch {
      return name
    }
  }

  private static async replay(storage: JournalStorage, name: string): Promise<{ ride: StoredRide; committedLength: number }> {
    const data = await storage.read(name)
    if (data === undefined) throw new StorageError('ENOENT')
    return replayBytes(data)
  }

  recordSample(sample: RideSample): Promise<void> {
    return this.serially(async () => {
      this.ensureOpen()
      validateSample(sample)
      await this.append({ type: 'sample', sample })
    })
  }

  recordEvent(event: RideEvent): Promise<void> {
    return this.serially(async () => {
      this.ensureOpen()
      validateEvent(event)
      await this.append({ type: 'event', event })
    })
  }

  finalize(): Promise<void> {
    return this.finish('finalized')
  }

  /**
   * Confirmation must be supplied by the caller's explicit user choice, never by recovery. Discard
   * is a durable terminal marker, not a removal; data remains inspectable.
   */
  discard(confirmed: boolean): Promise<void> {
    if (!confirmed) return Promise.reject(new RideJournalError('unconfirmedDiscard'))
    return this.finish('discarded')
  }

  private finish(outcome: RideOutcome): Promise<void> {
    return this.serially(async () => {
      this.ensureOpen()
      await this.append({ type: 'outcome', outcome })
      this.outcome = outcome
      this.name = await RideJournal.retire(this.storage, this.name)
    })
  }

  private ensureOpen(): void {
    if (this.outcome !== null) throw new RideJournalError('closedRide')
    if (this.writerFailed) throw new RideJournalError('writerFailed')
  }

  private async append(entry: Entry): Promise<void> {
    const bytes = frame(entry)
    try {
      await this.storage.append(this.name, bytes)
    } catch (error) {
      // A partial write or failed flush is not safe to retry on this journal.
      this.writerFailed = true
      throw error
    }
  }

  /** Runs `operation` after every earlier one on this journal, even one that failed. */
  private serially(operation: () => Promise<void>): Promise<void> {
    const run = this.pending.then(operation, operation)
    this.pending = run.catch(() => undefined)
    return run
  }
}

function endsWith(bytes: Uint8Array, suffix: Uint8Array): boolean {
  return bytes.length >= suffix.length && bytesEqual(bytes.subarray(bytes.length - suffix.length), suffix)
}
