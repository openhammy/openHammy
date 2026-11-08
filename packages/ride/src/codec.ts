// How a finished ride travels, ported from the Swift RideSyncCodec: a metadata row (summary,
// interval results, events) plus one immutable gzip object holding the 1 Hz samples. Nothing here
// touches the network or storage. Swift's Compression and CryptoKit become the browser's
// `CompressionStream`/`DecompressionStream` and `crypto.subtle`, which makes encoding and hashing
// async. Reading the samples object reuses the reader in `@openhammy/domain/rideSamples`.
//
// The summary and the interval results of a row are the ride summary module's (`summarizeRide`);
// `encode` takes the function that computes them, so a test can hand it fixed figures.
import type { IntervalResults, RideSummary } from '@openhammy/domain/rideRows'
import { SamplesError, parseSamplesDocument, referenceDateOffset, sha256Hex } from '@openhammy/domain/rideSamples'
import { RideJournalError, type RideEvent, type StoredRide, type RideSample, normalizeId, rideEventKind, rideEventRawValue, rideRecord, validateFtp } from './journal'
import type { RideContext, RideEventKind } from './recorder'
import { RideIntervalResults, RideSummaryMetrics, endingOf, figureValue } from './summary'

// MARK: Gzip

export class GzipError extends Error {
  /** `notGzip`: not what `compress` writes. `corrupt`: the data or its checksum or length is damaged. */
  readonly kind: 'notGzip' | 'corrupt'

  constructor(kind: GzipError['kind']) {
    super(kind)
    this.name = 'GzipError'
    this.kind = kind
  }
}

const gzipHeader = [0x1f, 0x8b, 0x08, 0x00, 0, 0, 0, 0, 0x00, 0xff]

async function throughStream(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const piped = new Response(bytes as ConstructorParameters<typeof Response>[0]).body!.pipeThrough(stream)
  return new Uint8Array(await new Response(piped).arrayBuffer())
}

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1
  return value >>> 0
})

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (crcTable[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * RFC 1952 gzip around raw DEFLATE, so `gunzip` and any server tool can open a ride's samples. The
 * header carries no timestamp, so identical input gives identical bytes. (The DEFLATE data itself is
 * the browser's, so its bytes are not Apple's; the same ride still always makes the same object.)
 */
export const Gzip = {
  async compress(data: Uint8Array): Promise<Uint8Array> {
    const deflated = await throughStream(data, new CompressionStream('deflate-raw'))
    const out = new Uint8Array(gzipHeader.length + deflated.length + 8)
    out.set(gzipHeader)
    out.set(deflated, gzipHeader.length)
    const trailer = new DataView(out.buffer, gzipHeader.length + deflated.length)
    trailer.setUint32(0, crc32(data), true)
    trailer.setUint32(4, data.length >>> 0, true)
    return out
  },

  async decompress(data: Uint8Array): Promise<Uint8Array> {
    // Only what `compress` writes: no optional header fields.
    if (data.length <= gzipHeader.length + 8 || !gzipHeader.slice(0, 4).every((byte, index) => data[index] === byte)) throw new GzipError('notGzip')
    const trailer = new DataView(data.buffer, data.byteOffset + data.length - 8, 8)
    const expectedCrc = trailer.getUint32(0, true)
    const expectedSize = trailer.getUint32(4, true)
    let inflated: Uint8Array
    try {
      inflated = await throughStream(data.subarray(gzipHeader.length, data.length - 8), new DecompressionStream('deflate-raw'))
    } catch {
      throw new GzipError('corrupt')
    }
    if (crc32(inflated) !== expectedCrc || inflated.length >>> 0 !== expectedSize) throw new GzipError('corrupt')
    return inflated
  },
}

export const SyncHash = { sha256Hex }

// MARK: Dates

const isoPattern = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})$/u

/** Timestamps on the wire are ISO 8601 with microseconds, the precision Postgres keeps. */
export const SyncDate = {
  /** Unix seconds to `2026-10-08T12:00:00.123456Z`. */
  string(seconds: number): string {
    let whole = Math.floor(seconds)
    let micros = Math.round((seconds - whole) * 1_000_000)
    if (micros >= 1_000_000) {
      whole += 1
      micros = 0
    }
    // "2026-10-08T12:00:00.000Z" -> "2026-10-08T12:00:00.123456Z"
    return `${new Date(whole * 1000).toISOString().slice(0, 19)}.${String(micros).padStart(6, '0')}Z`
  },

  /** Accepts what Postgres prints (`…:00.123456+00:00`, `…:00+00:00`) and plain `Z` forms; undefined for anything else. */
  parse(text: string): number | undefined {
    const match = isoPattern.exec(text)
    if (match === null) return undefined
    const [, year, month, day, hour, minute, second, fraction, zone] = match as unknown as [string, string, string, string, string, string, string, string | undefined, string]
    const sign = zone.startsWith('-') ? -1 : 1
    const offsetMinutes = zone === 'Z' ? 0 : sign * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)))
    const fields = [Number(year), Number(month), Number(day), Number(hour), Number(minute), Number(second)] as const
    const local = Date.UTC(fields[0], fields[1] - 1, fields[2], fields[3], fields[4], fields[5])
    // The date must be one that exists: February 30th is not rolled into March, nor 24:00 into the next day.
    const check = new Date(local)
    const same = [check.getUTCFullYear(), check.getUTCMonth() + 1, check.getUTCDate(), check.getUTCHours(), check.getUTCMinutes(), check.getUTCSeconds()]
    if (!same.every((value, index) => value === fields[index])) return undefined
    return (local - offsetMinutes * 60_000) / 1000 + (fraction === undefined ? 0 : Number(`0.${fraction}`))
  },
}

// MARK: Samples object

type Column = (number | null)[]

/** The samples of one ride in columns: far smaller once compressed than a row per second, and lossless. A column no sample filled is left out. */
export interface RideSamplesDocument {
  version: number
  count: number
  t: number[]
  power?: Column
  targetPower?: Column
  cadence?: Column
  heartRate?: Column
  speed?: Column
  elapsed?: Column
}

const documentVersion = 1

export function samplesDocument(samples: readonly RideSample[]): RideSamplesDocument {
  const document: RideSamplesDocument = { version: documentVersion, count: samples.length, t: samples.map((sample) => sample.t - referenceDateOffset) }
  for (const name of ['power', 'targetPower', 'cadence', 'heartRate', 'speed', 'elapsed'] as const) {
    const values = samples.map((sample) => sample[name])
    if (values.some((value) => value !== null)) document[name] = values
  }
  return document
}

/** JSON the way Swift's `.sortedKeys` writes it: object keys in code point order, no spaces. */
export function sortedJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => sortedJson(item)).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${sortedJson(item)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

// MARK: Wire rows

/** A ride event as stored in the `events` column. Times are seconds since 2001-01-01. */
export interface WireRideEvent {
  t: number
  kind: string
  detail?: string
  value?: number
  elapsed?: number
}

/** What an app from before `kind` existed reads it as. */
function readableKind(kind: RideEventKind): RideEventKind {
  return kind === 'ergHeldOff' ? 'heldOff' : kind
}

/**
 * `kind` only ever holds a kind every syncing app can read, since an unknown one makes an older app
 * skip the whole ride: a newer kind travels as its nearest older kind, with the exact one in
 * `detail`, which older apps ignore and newer apps prefer whenever they know it.
 */
export function wireRideEvent(event: RideEvent): WireRideEvent {
  const kind = readableKind(event.kind)
  return {
    t: event.t - referenceDateOffset,
    kind: rideEventRawValue(kind),
    ...(kind === event.kind ? {} : { detail: rideEventRawValue(event.kind) }),
    ...(event.value === null ? {} : { value: event.value }),
    ...(event.elapsed === null ? {} : { elapsed: event.elapsed }),
  }
}

export class RowFormatError extends Error {
  constructor() {
    super('A rides row that does not read as one')
    this.name = 'RowFormatError'
  }
}

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

function numberOf(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new RowFormatError()
  return value
}

function optionalNumber(value: unknown): number | null {
  return value === undefined || value === null ? null : numberOf(value)
}

function optionalText(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new RowFormatError()
  return value
}

/** A wire event read back. A `detail` this build does not know falls back to the kind. */
export function decodeWireEvent(value: unknown): RideEvent {
  if (!isObject(value)) throw new RowFormatError()
  if (typeof value['kind'] !== 'string') throw new RowFormatError()
  const kind = rideEventKind(value['kind'])
  if (kind === undefined) throw new RowFormatError()
  const detail = optionalText(value['detail'])
  return {
    t: numberOf(value['t']) + referenceDateOffset,
    kind: (detail === null ? undefined : rideEventKind(detail)) ?? kind,
    value: optionalNumber(value['value']),
    elapsed: optionalNumber(value['elapsed']),
  }
}

/** Absent figures are left out of the row, never zero. */
function withoutNulls<Value extends object>(value: Value): Value {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== null && item !== undefined)) as Value
}

/** The row inserted into `rides`. A ride without an FTP leaves `ftp_watts` out. */
export interface RideUploadRow {
  profile_id: string
  id: string
  started_at: string
  ftp_watts?: number
  workout_id?: string
  workout_name?: string
  source?: string
  planned_seconds?: number
  tolerance?: number
  ending: 'completed' | 'ended_early' | 'interrupted'
  duration_seconds: number
  summary: Partial<RideSummary>
  step_results: {
    tolerance: number
    controlledResistance: boolean
    steps: Partial<IntervalResults['steps'][number]>[]
    spans: IntervalResults['spans'][number][]
  }
  events: WireRideEvent[]
  sample_count: number
  samples_path?: string
  samples_sha256?: string
  samples_bytes?: number
  schema_version: number
  calc_version: number
}

/**
 * A `rides` row as pulled. Summary and interval results are not read back: the device derives them
 * from the ride itself, so a newer calculation never needs the stored ones.
 */
export interface RemoteRide {
  readonly id: string
  readonly startedAt: number
  readonly ftpWatts: number | null
  readonly workoutId: string | null
  readonly workoutName: string | null
  readonly source: 'simulated' | 'trainer' | null
  readonly plannedSeconds: number | null
  readonly tolerance: number | null
  readonly events: readonly RideEvent[]
  readonly sampleCount: number
  readonly samplesPath: string | null
  readonly samplesSha256: string | null
  readonly samplesBytes: number | null
  readonly schemaVersion: number
  /** Set once any client has taken the heart rate out of this ride; the samples object then no longer carries it. */
  readonly heartRateErasedAt: number | null
}

/** Reads a row as the Data API returns it (snake_case keys, timestamps as text). Throws `RowFormatError` for anything else. */
export function parseRemoteRide(row: unknown): RemoteRide {
  if (!isObject(row)) throw new RowFormatError()
  const id = typeof row['id'] === 'string' ? normalizeId(row['id']) : undefined
  const startedAt = typeof row['started_at'] === 'string' ? SyncDate.parse(row['started_at']) : undefined
  if (id === undefined || startedAt === undefined || !Array.isArray(row['events'])) throw new RowFormatError()
  const source = row['source']
  if (source !== undefined && source !== null && source !== 'simulated' && source !== 'trainer') throw new RowFormatError()
  const erased = optionalText(row['heart_rate_erased_at'])
  const erasedAt = erased === null ? null : (SyncDate.parse(erased) ?? null)
  if (erased !== null && erasedAt === null) throw new RowFormatError()
  return {
    id,
    startedAt,
    ftpWatts: optionalNumber(row['ftp_watts']),
    workoutId: optionalText(row['workout_id']),
    workoutName: optionalText(row['workout_name']),
    source: source ?? null,
    plannedSeconds: optionalNumber(row['planned_seconds']),
    tolerance: optionalNumber(row['tolerance']),
    events: row['events'].map(decodeWireEvent),
    sampleCount: numberOf(row['sample_count']),
    samplesPath: optionalText(row['samples_path']),
    samplesSha256: optionalText(row['samples_sha256']),
    samplesBytes: optionalNumber(row['samples_bytes']),
    schemaVersion: numberOf(row['schema_version']),
    heartRateErasedAt: erasedAt,
  }
}

// MARK: Codec

export class RideSyncError extends Error {
  /** `notFinished`: only a finalized ride travels. `unsupportedVersion`: a newer row format. `malformed`: not a ride this build can rebuild. `checksumMismatch`: the object is not the bytes the row names. */
  readonly kind: 'notFinished' | 'unsupportedVersion' | 'malformed' | 'checksumMismatch'

  constructor(kind: RideSyncError['kind']) {
    super(kind)
    this.name = 'RideSyncError'
    this.kind = kind
  }
}

/** What the ride summary module works out for a row: the ride's figures and its interval results. */
export type RideSummarizer = (ride: StoredRide) => { summary: RideSummary; stepResults: IntervalResults }

/** The row's figures from `RideSummaryMetrics` and `RideIntervalResults`; a figure the ride cannot support is null. */
export const summarizeRide: RideSummarizer = (ride) => {
  const record = rideRecord(ride)
  const metrics = new RideSummaryMetrics(record)
  const intervals = new RideIntervalResults(record)
  return {
    summary: {
      duration: metrics.duration,
      powerCoverage: metrics.powerCoverage ?? null,
      ftpWatts: metrics.ftpWatts,
      averagePower: metrics.averagePower ?? null,
      normalizedPower: figureValue(metrics.normalizedPower) ?? null,
      intensityFactor: figureValue(metrics.intensityFactor) ?? null,
      trainingStressScore: figureValue(metrics.trainingStressScore) ?? null,
      workKilojoules: figureValue(metrics.workKilojoules) ?? null,
      averageHeartRate: metrics.averageHeartRate ?? null,
      maximumHeartRate: metrics.maximumHeartRate ?? null,
      averageCadence: metrics.averageCadence ?? null,
      maximumCadence: metrics.maximumCadence ?? null,
    },
    stepResults: {
      tolerance: intervals.tolerance,
      controlledResistance: intervals.controlledResistance,
      steps: intervals.steps.map((step) => ({
        index: step.index,
        status: step.status,
        startSeconds: step.startSeconds,
        endSeconds: step.endSeconds,
        extendedSeconds: step.extendedSeconds,
        targetStartWatts: step.targetStartWatts ?? null,
        targetEndWatts: step.targetEndWatts ?? null,
        recordedPowerSeconds: step.recordedPowerSeconds,
        averagePower: step.averagePower ?? null,
        normalizedPower: step.normalizedPower ?? null,
        timeInBand: step.timeInBand ?? null,
        releasedSeconds: step.releasedSeconds ?? null,
      })),
      spans: intervals.spans.map((span) => ({
        kind: span.kind === 'ergReleased' ? 'erg_released' : 'sensor_dropout',
        startSeconds: span.startSeconds,
        endSeconds: span.endSeconds,
        isOpen: span.isOpen,
      })),
    },
  }
}

export interface Encoded {
  readonly row: RideUploadRow
  /** The gzip object to store at `row.samples_path`; null for a ride without samples. */
  readonly samplesObject: Uint8Array | null
}

/**
 * The newest row format this app reads. 2 is a ride without an FTP (`ftp_watts` null), which apps
 * from before it skip as unreadable; every other ride is still sent as 1, so they keep reading it.
 */
const schemaVersion = 2
const noFtpSchemaVersion = 2
/** Bump when the summary or interval formulas change; stored with each row. */
const calculationVersion = 1

/** `<account id>/<profile id>/<ride id>-<sha256>.json.gz`. The hash is of the stored bytes, so a name fixes its content and a retry can only ever send identical bytes to the same name. */
function samplesPath(account: string, profile: string, ride: string, sha256: string): string {
  return `${account.toLowerCase()}/${profile.toLowerCase()}/${ride.toLowerCase()}-${sha256}.json.gz`
}

async function encode(ride: StoredRide, options: { account: string; profile: string; summarize: RideSummarizer }): Promise<Encoded> {
  if (ride.outcome !== 'finalized') throw new RideSyncError('notFinished')
  const { summary, stepResults } = options.summarize(ride)
  let samplesObject: Uint8Array | null = null
  let path: string | undefined
  let sha: string | undefined
  if (ride.samples.length > 0) {
    samplesObject = await Gzip.compress(new TextEncoder().encode(sortedJson(samplesDocument(ride.samples))))
    sha = await sha256Hex(samplesObject)
    path = samplesPath(options.account, options.profile, ride.id, sha)
  }
  const { context } = ride
  const row: RideUploadRow = {
    profile_id: options.profile.toLowerCase(),
    id: ride.id.toLowerCase(),
    started_at: SyncDate.string(ride.startedAt),
    ...(ride.ftpWatts === null ? {} : { ftp_watts: ride.ftpWatts }),
    ...(context === null ? {} : { workout_id: context.workoutId, workout_name: context.workoutName, source: context.source, planned_seconds: context.plannedSeconds }),
    ...(context?.tolerance === undefined ? {} : { tolerance: context.tolerance }),
    ending: { completed: 'completed', endedEarly: 'ended_early', interrupted: 'interrupted' }[endingOf(rideRecord(ride))] as RideUploadRow['ending'],
    duration_seconds: summary.duration,
    summary: withoutNulls(summary),
    step_results: {
      tolerance: stepResults.tolerance,
      controlledResistance: stepResults.controlledResistance,
      steps: stepResults.steps.map((step) => withoutNulls(step)),
      spans: stepResults.spans.map((span) => ({ ...span })),
    },
    events: ride.events.map(wireRideEvent),
    sample_count: ride.samples.length,
    ...(path === undefined || sha === undefined || samplesObject === null ? {} : { samples_path: path, samples_sha256: sha, samples_bytes: samplesObject.length }),
    schema_version: ride.ftpWatts === null ? noFtpSchemaVersion : 1,
    calc_version: calculationVersion,
  }
  return { row, samplesObject }
}

/** Rebuilds the ride from its row and (when it has samples) the object bytes. The bytes are checked against the row's hash first. */
async function decode(row: RemoteRide, samplesObject: Uint8Array | null | undefined): Promise<StoredRide> {
  if (row.schemaVersion > schemaVersion) throw new RideSyncError('unsupportedVersion')
  if (row.ftpWatts === null && row.schemaVersion < noFtpSchemaVersion) throw new RideSyncError('malformed')
  let samples: RideSample[] = []
  if (row.sampleCount > 0) {
    if (samplesObject === null || samplesObject === undefined || row.samplesSha256 === null) throw new RideSyncError('malformed')
    if ((await sha256Hex(samplesObject)) !== row.samplesSha256) throw new RideSyncError('checksumMismatch')
    let json: Uint8Array
    try {
      json = await Gzip.decompress(samplesObject)
    } catch {
      throw new RideSyncError('malformed')
    }
    try {
      samples = parseSamplesDocument(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json)))
    } catch (error) {
      throw new RideSyncError(error instanceof SamplesError && error.kind === 'unsupportedVersion' ? 'unsupportedVersion' : 'malformed')
    }
    if (samples.length !== row.sampleCount) throw new RideSyncError('malformed')
  }
  let context: RideContext | null = null
  if (row.workoutId !== null && row.workoutName !== null && row.plannedSeconds !== null && row.source !== null) {
    context = {
      workoutId: row.workoutId,
      workoutName: row.workoutName,
      plannedSeconds: row.plannedSeconds,
      source: row.source,
      ...(row.tolerance === null ? {} : { tolerance: row.tolerance }),
    }
  }
  try {
    validateFtp(row.ftpWatts, context)
  } catch (error) {
    if (error instanceof RideJournalError) throw new RideSyncError('malformed')
    throw error
  }
  return { id: row.id, startedAt: row.startedAt, ftpWatts: row.ftpWatts, context, samples, events: [...row.events], outcome: 'finalized' }
}

export const RideSyncCodec = { schemaVersion, calculationVersion, samplesPath, encode, decode }
