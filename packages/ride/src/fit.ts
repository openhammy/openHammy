// Encodes a saved ride as a FIT activity file that Strava and other tools accept. Ported from the
// Swift FITActivityEncoder and FITWriter; written by hand, with no FIT SDK, and byte for byte what
// the Swift encoder writes (the frozen rides in `fixtures/ride-engine` carry its files) when given
// the Swift product name. The default product name is openHammy's own, so the parity tests pass the
// Swift one explicitly.
//
// Only recorded readings are written. A sample's missing power, heart rate or cadence is left out
// of its record rather than written as 0, and speed and distance are never written: a trainer ride
// has no GPS and the journal records no measured speed, so nothing is synthesised. Totals (average,
// maximum, work, normalised power, TSS) are omitted when the recording cannot support them, exactly
// as the ride summary does.
//
// The file holds, in time order: `file_id`, `device_info`, `file_creator` (when the app's version
// is known), timer start/stop `event`s (stopping at every pause), one `record` per ridden sample,
// one `lap` per recorded workout step, then the `session` and `activity`. As in the ride summary,
// a sample that does not advance the workout clock was taken while paused and is not a record.

import type { RideEventEntry, RideSampleEntry } from './recorder'
import { type RideRecord, RideSummaryMetrics, figureValue } from './summary'

// MARK: Writer

/** The FIT base types the encoder writes: the type byte of a field definition. `z` types treat zero as invalid, the others their maximum. */
const baseType = {
  enumeration: 0x00,
  uint8: 0x02,
  string: 0x07,
  uint16: 0x84,
  uint32: 0x86,
  uint32z: 0x8c,
} as const

type BaseType = (typeof baseType)[keyof typeof baseType]

/**
 * One field of a message: its number in the FIT profile, its base type and its little-endian
 * bytes. Builders return undefined for a missing value so absent readings are omitted, never encoded.
 */
export interface FitField {
  readonly number: number
  readonly type: BaseType
  readonly bytes: readonly number[]
}

function littleEndian(value: number, size: number): number[] {
  return Array.from({ length: size }, (_, index) => Math.floor(value / 2 ** (8 * index)) % 256)
}

const present = (value: number | undefined | null): value is number => value !== undefined && value !== null

const field = {
  enumeration: (number: number, value: number | undefined): FitField | undefined => (present(value) ? { number, type: baseType.enumeration, bytes: [value] } : undefined),
  uint8: (number: number, value: number | undefined): FitField | undefined => (present(value) ? { number, type: baseType.uint8, bytes: [value] } : undefined),
  uint16: (number: number, value: number | undefined): FitField | undefined => (present(value) ? { number, type: baseType.uint16, bytes: littleEndian(value, 2) } : undefined),
  uint32: (number: number, value: number | undefined): FitField | undefined => (present(value) ? { number, type: baseType.uint32, bytes: littleEndian(value, 4) } : undefined),
  uint32z: (number: number, value: number | undefined): FitField | undefined => (present(value) ? { number, type: baseType.uint32z, bytes: littleEndian(value, 4) } : undefined),
  /** A NUL-terminated UTF-8 string, cut at a character boundary to at most `maximumBytes` including the terminator. */
  string(number: number, value: string, maximumBytes = 32): FitField {
    const bytes: number[] = []
    for (const character of characters(value)) {
      const encoded = [...new TextEncoder().encode(character)]
      if (!(bytes.length + encoded.length < maximumBytes)) break
      bytes.push(...encoded)
    }
    return { number, type: baseType.string, bytes: [...bytes, 0] }
  },
}

/** The field builders, for the other FIT files this package writes (the workout file). */
export const fitField = field

/** The characters of a string as a reader sees them (extended grapheme clusters), as Swift's `Character`s. */
function characters(value: string): string[] {
  return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)].map((part) => part.segment)
}

const crcTable = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400] as const

/** CRC-16 as the FIT protocol defines it (CRC-16/ARC: reflected polynomial 0xA001, zero seed), computed a nibble at a time from the reference table in the FIT SDK. */
export function fitChecksum(bytes: Iterable<number>, seed = 0): number {
  let crc = seed
  for (const byte of bytes) {
    let temporary = crcTable[crc & 0xf] as number
    crc = (crc >> 4) & 0x0fff
    crc = crc ^ temporary ^ (crcTable[byte & 0xf] as number)
    temporary = crcTable[crc & 0xf] as number
    crc = (crc >> 4) & 0x0fff
    crc = crc ^ temporary ^ (crcTable[(byte >> 4) & 0xf] as number)
  }
  return crc
}

interface Layout {
  readonly global: number
  readonly fields: readonly { readonly number: number; readonly type: BaseType; readonly size: number }[]
}

const layoutKey = (layout: Layout): string => `${layout.global}:${layout.fields.map((entry) => `${entry.number}.${entry.type}.${entry.size}`).join(',')}`

/**
 * Writes the records of a FIT file and wraps them in the 14-byte header and trailing CRC.
 *
 * Each distinct message layout (global message number plus its exact field list) gets one of the
 * 16 local message types and a definition message the first time it is used, so a record that
 * lacks heart rate simply uses a layout without that field. When more than 16 layouts are live the
 * least recently assigned slot is redefined.
 */
export class FitWriter {
  static readonly protocolVersion = 0x20
  /** Profile version 21.00 (scale 100). */
  static readonly profileVersion = 2_100
  static readonly headerSize = 14

  private readonly records: number[] = []
  private readonly slots: (string | undefined)[] = Array.from({ length: 16 }, () => undefined)
  private readonly slotByLayout = new Map<string, number>()
  private nextEviction = 0

  append(global: number, fields: readonly (FitField | undefined)[]): void {
    const used = fields.filter((candidate): candidate is FitField => candidate !== undefined)
    const layout: Layout = { global, fields: used.map((entry) => ({ number: entry.number, type: entry.type, size: entry.bytes.length })) }
    const key = layoutKey(layout)
    const known = this.slotByLayout.get(key)
    let slot: number
    if (known !== undefined && this.slots[known] === key) {
      slot = known
    } else {
      const free = this.slots.findIndex((candidate) => candidate === undefined)
      slot = free >= 0 ? free : this.evictNext()
      this.slots[slot] = key
      this.slotByLayout.set(key, slot)
      this.records.push(0x40 | slot) // definition message for this local type
      this.records.push(0) // reserved
      this.records.push(0) // architecture: little-endian
      this.records.push(...littleEndian(global, 2))
      this.records.push(layout.fields.length)
      for (const entry of layout.fields) this.records.push(entry.number, entry.size, entry.type)
    }
    this.records.push(slot) // data message header
    for (const entry of used) this.records.push(...entry.bytes)
  }

  private evictNext(): number {
    const slot = this.nextEviction
    this.nextEviction = (this.nextEviction + 1) % this.slots.length
    return slot
  }

  /** The complete file: header with its own CRC, the records, then the CRC of all of those bytes. */
  finish(): Uint8Array {
    const header = [FitWriter.headerSize, FitWriter.protocolVersion, ...littleEndian(FitWriter.profileVersion, 2), ...littleEndian(this.records.length, 4), ...new TextEncoder().encode('.FIT')]
    header.push(...littleEndian(fitChecksum(header), 2))
    const body = [...header, ...this.records]
    return Uint8Array.from([...body, ...littleEndian(fitChecksum(body), 2)])
  }
}

// MARK: Encoder

export type FitFailureKind =
  /** A ride with no samples has nothing to export. */
  | 'noSamples'
  /** FIT timestamps run from 1989 and values below 1998 mean "time since power-on". */
  | 'timestampOutOfRange'

export class FitFailure extends Error {
  readonly kind: FitFailureKind

  constructor(kind: FitFailureKind) {
    super(fitFailureText(kind))
    this.name = 'FitFailure'
    this.kind = kind
  }
}

/** What a rider reads when a ride cannot be exported. */
export function fitFailureText(kind: FitFailureKind): string {
  switch (kind) {
    case 'noSamples':
      return 'No samples were recorded'
    case 'timestampOutOfRange':
      return 'The ride’s dates cannot be stored in a FIT file'
  }
}

/**
 * FIT's manufacturer id for products that are not registered with a manufacturer. openHammy has no id
 * of its own and must never borrow another vendor's: the file names the app
 * through the product name, `file_creator` and the software version instead.
 */
export const developmentManufacturer = 255
export const productID = 1
/** Seconds from the Unix epoch to the FIT epoch, 1989-12-31 00:00:00 UTC. */
const epochOffset = 631_065_600
/** FIT treats timestamps below this as time since power-on, not UTC. */
const minimumTimestamp = 0x1000_0000
const maxUint32 = 4_294_967_295

/** Why a ride cannot be exported, or undefined when it can. */
export function fitBlocker(ride: Pick<RideRecord, 'samples'>): FitFailureKind | undefined {
  return ride.samples.length === 0 ? 'noSamples' : undefined
}

/** `<date>-<workout>.fit`, the date being the ride's start in `timeZone` (an IANA name such as `Europe/Berlin`). */
export function fitFileName(ride: Pick<RideRecord, 'startedAt' | 'context'>, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(ride.startedAt)
  const number = (type: string): number => Number(parts.find((part) => part.type === type)?.value ?? 0)
  const date = `${String(number('year')).padStart(4, '0')}-${String(number('month')).padStart(2, '0')}-${String(number('day')).padStart(2, '0')}`
  const kept: string[] = []
  for (const character of characters(ride.context?.workoutName ?? 'Ride')) {
    if (/^[\p{Alphabetic}\p{N}]/u.test(character)) kept.push(character)
    else if (kept.at(-1) !== '-') kept.push('-')
  }
  const name = kept.slice(0, 60).join('').replace(/^-+|-+$/gu, '')
  return `${date}-${name === '' ? 'Ride' : name}.fit`
}

/**
 * A version such as "1.4.2" as FIT's `software_version` (scale 100: the major plus the minor as
 * hundredths, so 1.04; the patch is dropped). Undefined when it is not `major.minor[.patch]` or does
 * not fit.
 */
export function fitSoftwareVersion(marketingVersion: string | undefined | null): number | undefined {
  if (marketingVersion === undefined || marketingVersion === null) return undefined
  const parts = marketingVersion.split('.')
  if (parts.length < 1 || parts.length > 3) return undefined
  if (!parts.every((part) => /^[0-9]{1,4}$/u.test(part))) return undefined
  const major = Number(parts[0])
  const minor = parts.length > 1 ? Number(parts[1]) : 0
  if (major > 654 || minor > 99) return undefined
  return major * 100 + minor
}

export interface FitOptions {
  /** Shown by tools as the recording device; simulated rides get " (simulated)". */
  readonly productName?: string
  /** The rider's offset from UTC at the start, for the activity's local time; omitted from the file when undefined. */
  readonly utcOffsetSeconds?: number
  /** The app's version in FIT's `software_version` form (`fitSoftwareVersion`), written to `file_creator` and `device_info`; omitted when undefined. */
  readonly softwareVersion?: number | undefined
}

/** The FIT activity file of a saved ride. Throws a `FitFailure` for a ride that cannot be exported. */
export function encodeFitActivity(ride: RideRecord, options: FitOptions = {}): Uint8Array {
  const productName = options.productName ?? 'openHammy'
  return new Builder(ride, options.utcOffsetSeconds).data(ride.context?.source === 'simulated' ? `${productName} (simulated)` : productName, options.softwareVersion)
}

// MARK: Message layout

/** Global message numbers and field numbers from the FIT profile that this encoder writes. */
const message = {
  fileID: 0,
  session: 18,
  lap: 19,
  record: 20,
  event: 21,
  deviceInfo: 23,
  activity: 34,
  fileCreator: 49,
  timestamp: 253,
  messageIndex: 254,
  // Enum values.
  fileTypeActivity: 4,
  eventTimer: 0,
  eventSession: 8,
  eventLap: 9,
  eventActivity: 26,
  eventStart: 0,
  eventStop: 1,
  eventStopAll: 4,
  sportCycling: 2,
  subSportIndoorCycling: 6,
  lapTriggerManual: 0,
  lapTriggerSessionEnd: 7,
  activityManual: 0,
} as const

// MARK: Conversions

/** Swift's `rounded()`: halves away from zero. */
const roundAway = (value: number): number => Math.sign(value) * Math.round(Math.abs(value))

function whole8(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined
  const rounded = roundAway(value)
  return rounded >= 0 && rounded <= 254 ? Math.abs(rounded) : undefined // 255 means invalid
}

function whole16(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined
  const rounded = roundAway(value)
  return rounded >= 0 && rounded <= 65_534 ? Math.abs(rounded) : undefined // 65535 means invalid
}

function whole32(value: number): number | undefined {
  if (!Number.isFinite(value)) return undefined
  const rounded = roundAway(value)
  return rounded >= 0 && rounded <= 4_294_967_294 ? Math.abs(rounded) : undefined
}

const milliseconds = (seconds: number): number | undefined => whole32(seconds * 1_000)

/** Whole seconds since the FIT epoch; the ride's dates must be representable as UTC timestamps. */
function fitSeconds(date: Date): number {
  const unix = date.getTime() / 1000
  if (!Number.isFinite(unix) || !(unix < 4_000_000_000_000)) throw new FitFailure('timestampOutOfRange')
  const seconds = Math.floor(unix) - epochOffset
  if (seconds < minimumTimestamp || seconds > maxUint32 - 1) throw new FitFailure('timestampOutOfRange')
  return seconds
}

/** For event times already known to lie in range of the samples; out of range saturates. */
function fitSecondsClamped(date: Date): number {
  try {
    return Math.min(Math.max(fitSeconds(date), 0), maxUint32)
  } catch {
    return 0
  }
}

/** A stable id for the rider's ride: its UUID folded into 32 bits (0 means invalid in FIT). */
function serial(id: string): number {
  const hex = id.replace(/-/gu, '')
  const bytes = /^[0-9a-f]{32}$/iu.test(hex) ? Array.from({ length: 16 }, (_, index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)) : [...new TextEncoder().encode(id)]
  const lanes = [0, 0, 0, 0]
  bytes.forEach((byte, index) => {
    lanes[index % 4] = (lanes[index % 4] as number) ^ byte
  })
  const folded = lanes.reduce((total, lane, index) => total + lane * 2 ** (8 * index), 0)
  return folded === 0 ? 1 : folded
}

/** Time between each `paused` and the next `resumed` (or the end), for rides with no workout clock. */
function pausedSeconds(events: readonly RideEventEntry[], endingAt: Date): number {
  let pausedAt: Date | undefined
  let total = 0
  for (const event of events) {
    if (event.kind === 'paused' && pausedAt === undefined) {
      pausedAt = event.t
    } else if (event.kind === 'resumed' && pausedAt !== undefined) {
      total += Math.max(0, (event.t.getTime() - pausedAt.getTime()) / 1000)
      pausedAt = undefined
    }
  }
  if (pausedAt !== undefined) total += Math.max(0, (endingAt.getTime() - pausedAt.getTime()) / 1000)
  return total
}

// MARK: Builder

/** A ridden sample and the whole-second FIT timestamp it is written at. */
interface Reading {
  readonly sample: RideSampleEntry
  readonly timestamp: number
}

/** A workout step as recorded by the journal's step events. */
interface Lap {
  readonly startElapsed: number
  readonly endElapsed: number
  readonly start: number
  readonly end: number
  /** A ride with no step events is one lap holding every record. */
  readonly coversRide: boolean
}

interface Entry {
  readonly timestamp: number
  /** Orders messages sharing a second: timer start, record, lap, timer stop. */
  readonly priority: number
  readonly global: number
  readonly fields: readonly (FitField | undefined)[]
}

const mean = (readings: readonly number[]): number | undefined => (readings.length === 0 ? undefined : readings.reduce((total, reading) => total + reading, 0) / readings.length)

const largest = (readings: readonly number[]): number | undefined => {
  let result: number | undefined
  for (const reading of readings) if (result === undefined || reading > result) result = reading
  return result
}

const defined = (values: readonly (number | undefined)[]): number[] => values.filter((value): value is number => value !== undefined)

/** Averages and maxima over the readings that were actually recorded. */
class Stats {
  readonly averagePower: number | undefined
  readonly maximumPower: number | undefined
  readonly averageHeartRate: number | undefined
  readonly maximumHeartRate: number | undefined
  readonly averageCadence: number | undefined
  readonly maximumCadence: number | undefined

  constructor(samples: readonly RideSampleEntry[]) {
    const power = defined(samples.map((sample) => sample.power))
    const heartRate = defined(samples.map((sample) => sample.heartRate))
    const cadence = defined(samples.map((sample) => sample.cadence))
    this.averagePower = whole16(mean(power))
    this.maximumPower = whole16(largest(power))
    this.averageHeartRate = whole8(mean(heartRate))
    this.maximumHeartRate = whole8(largest(heartRate))
    this.averageCadence = whole8(mean(cadence))
    this.maximumCadence = whole8(largest(cadence))
  }
}

class Builder {
  private readonly ride: RideRecord
  private readonly utcOffsetSeconds: number | undefined
  private readonly readings: Reading[]
  private readonly metrics: RideSummaryMetrics
  /** FIT timestamps of the first record and of the end of the ride. */
  private readonly start: number
  private readonly end: number
  /** Wall-clock seconds from the first sample to the end of the ride. */
  private readonly wallSeconds: number
  /** Workout seconds with pauses excluded. */
  private readonly timerSeconds: number

  constructor(ride: RideRecord, utcOffsetSeconds: number | undefined) {
    const blocker = fitBlocker(ride)
    if (blocker !== undefined) throw new FitFailure(blocker)
    this.ride = ride
    this.utcOffsetSeconds = utcOffsetSeconds
    this.metrics = new RideSummaryMetrics(ride)

    // Same selection as the ride summary: a sample that does not advance the workout clock was
    // taken while paused. Timestamps are whole seconds and strictly increasing, so a wall clock
    // that stepped back or two samples within one second never reorder or collide records.
    const readings: Reading[] = []
    let previousElapsed: number | undefined
    let previousTimestamp: number | undefined
    for (const sample of ride.samples) {
      if (sample.elapsed !== undefined) {
        if (previousElapsed !== undefined && sample.elapsed <= previousElapsed) continue
        previousElapsed = sample.elapsed
      }
      let seconds = fitSeconds(sample.t)
      if (previousTimestamp !== undefined && seconds <= previousTimestamp) seconds = previousTimestamp + 1
      previousTimestamp = seconds
      readings.push({ sample, timestamp: seconds })
    }
    this.readings = readings

    const first = readings[0] as Reading
    const lastRecord = (readings.at(-1) as Reading).timestamp
    const lastEvent = ride.events.map((event) => fitSeconds(event.t)).reduce((latest, seconds) => Math.max(latest, seconds), 0)
    this.start = first.timestamp
    this.end = Math.max(lastRecord, Math.min(lastEvent, maxUint32))
    const lastSampleTime = (readings.at(-1) as Reading).sample.t
    const endTime = ride.events.reduce((latest, event) => (event.t.getTime() > latest.getTime() ? event.t : latest), lastSampleTime)
    const wall = (endTime.getTime() - first.sample.t.getTime()) / 1000

    if (ride.samples.some((sample) => sample.elapsed !== undefined)) {
      this.timerSeconds = this.metrics.duration
    } else {
      // Older journals have no workout clock: subtract the recorded pauses from the wall time.
      this.timerSeconds = Math.max(0, wall - pausedSeconds(ride.events, endTime))
    }
    this.wallSeconds = Math.max(wall, this.timerSeconds)
  }

  data(productName: string, softwareVersion: number | undefined): Uint8Array {
    const writer = new FitWriter()
    const serialNumber = serial(this.ride.id)

    writer.append(message.fileID, [
      field.enumeration(0, message.fileTypeActivity),
      field.uint16(1, developmentManufacturer),
      field.uint16(2, productID),
      field.uint32z(3, serialNumber),
      field.uint32(4, this.start),
      field.string(8, productName),
    ])
    writer.append(message.deviceInfo, [
      field.uint32(message.timestamp, this.start),
      field.uint8(0, 0), // device_index: the recording device itself
      field.uint16(2, developmentManufacturer),
      field.uint32z(3, serialNumber),
      field.uint16(4, productID),
      field.uint16(5, softwareVersion),
      field.string(27, productName),
    ])
    if (softwareVersion !== undefined) writer.append(message.fileCreator, [field.uint16(0, softwareVersion)])

    const entries = this.timerEntries()
    for (const reading of this.readings) {
      const { sample } = reading
      entries.push({
        timestamp: reading.timestamp,
        priority: 1,
        global: message.record,
        fields: [field.uint32(message.timestamp, reading.timestamp), field.uint8(3, whole8(sample.heartRate)), field.uint8(4, whole8(sample.cadence)), field.uint16(7, whole16(sample.power))],
      })
    }
    const laps = this.laps()
    laps.forEach((lap, index) => entries.push(this.lapEntry(lap, index, index === laps.length - 1)))
    // Time order; messages sharing a second keep their priority, then the order they were added in.
    const ordered = entries.map((entry, offset) => ({ entry, offset })).sort((a, b) => a.entry.timestamp - b.entry.timestamp || a.entry.priority - b.entry.priority || a.offset - b.offset)
    for (const { entry } of ordered) writer.append(entry.global, entry.fields)

    writer.append(message.session, this.sessionFields(laps.length))
    writer.append(message.activity, [
      field.uint32(message.timestamp, this.end),
      field.uint32(0, milliseconds(this.timerSeconds)),
      field.uint16(1, 1), // num_sessions
      field.enumeration(2, message.activityManual),
      field.enumeration(3, message.eventActivity),
      field.enumeration(4, message.eventStop),
      field.uint32(5, this.utcOffsetSeconds === undefined ? undefined : Math.min(Math.max(this.end + this.utcOffsetSeconds, 0), maxUint32)),
    ])
    return writer.finish()
  }

  // MARK: Timer events

  /** Start at the first record, stop and start again around every recorded pause, stop at the end. */
  private timerEntries(): Entry[] {
    const entry = (type: number, time: Date): Entry => {
      const timestamp = this.clamp(fitSecondsClamped(time))
      return {
        timestamp,
        priority: type === message.eventStart ? 0 : 3,
        global: message.event,
        fields: [field.uint32(message.timestamp, timestamp), field.enumeration(0, message.eventTimer), field.enumeration(1, type)],
      }
    }
    const entries: Entry[] = [
      {
        timestamp: this.start,
        priority: 0,
        global: message.event,
        fields: [field.uint32(message.timestamp, this.start), field.enumeration(0, message.eventTimer), field.enumeration(1, message.eventStart)],
      },
    ]
    let running = true
    for (const event of this.ride.events) {
      if (event.kind === 'paused' && running) {
        running = false
        entries.push(entry(message.eventStopAll, event.t))
      } else if (event.kind === 'resumed' && !running) {
        running = true
        entries.push(entry(message.eventStart, event.t))
      }
    }
    if (running) {
      entries.push({
        timestamp: this.end,
        priority: 3,
        global: message.event,
        fields: [field.uint32(message.timestamp, this.end), field.enumeration(0, message.eventTimer), field.enumeration(1, message.eventStopAll)],
      })
    }
    return entries
  }

  // MARK: Laps

  /**
   * A recorded step is a lap; a ride without step events is one lap. Laps are cut at the journal's
   * step transitions and never extended to cover time outside a step.
   */
  private laps(): Lap[] {
    let steps: Lap[] = []
    let active: { index: number; elapsed: number; time: Date } | undefined
    for (const event of this.ride.events) {
      switch (event.kind) {
        case 'stepEntered':
          if (event.value !== undefined && Number.isInteger(event.value) && event.elapsed !== undefined) active = { index: event.value, elapsed: event.elapsed, time: event.t }
          break
        case 'stepExited': {
          if (active === undefined || event.elapsed === undefined || !(event.elapsed > active.elapsed)) break
          if (event.value === undefined || !Number.isInteger(event.value) || event.value !== active.index) break
          steps.push(this.step(active.elapsed, event.elapsed, active.time, event.t))
          active = undefined
          break
        }
        default:
          break
      }
    }
    if (active !== undefined) {
      // The ride stopped inside this step.
      const sampledLatest = largest(defined(this.readings.map((reading) => reading.sample.elapsed))) ?? active.elapsed
      const eventLatest = largest(defined(this.ride.events.map((event) => event.elapsed))) ?? active.elapsed
      const observed = Math.max(sampledLatest, eventLatest)
      if (observed > active.elapsed) {
        const begin = this.clamp(fitSecondsClamped(active.time))
        steps.push({ startElapsed: active.elapsed, endElapsed: observed, start: begin, end: this.end, coversRide: false })
      }
    }
    // The session timer runs from the first to the last sampled workout second, so laps are
    // clipped to that range to add up to it; a step lying wholly outside it is no lap.
    const sampled = defined(this.readings.map((reading) => reading.sample.elapsed))
    const first = sampled[0]
    const last = largest(sampled)
    if (first !== undefined && last !== undefined) {
      steps = steps.flatMap((step) => {
        const from = Math.max(step.startElapsed, first)
        const to = Math.min(step.endElapsed, last)
        return to > from ? [{ startElapsed: from, endElapsed: to, start: step.start, end: step.end, coversRide: false }] : []
      })
    }
    if (steps.length === 0) return [{ startElapsed: 0, endElapsed: this.timerSeconds, start: this.start, end: this.end, coversRide: true }]
    return steps
  }

  private step(startElapsed: number, endElapsed: number, from: Date, to: Date): Lap {
    const begin = this.clamp(fitSecondsClamped(from))
    return { startElapsed, endElapsed, start: begin, end: Math.max(begin, this.clamp(fitSecondsClamped(to))), coversRide: false }
  }

  private lapEntry(lap: Lap, index: number, isLast: boolean): Entry {
    const members = this.readings
      .map((reading) => reading.sample)
      .filter((sample) => {
        if (lap.coversRide) return true
        if (sample.elapsed === undefined) return false
        return sample.elapsed >= lap.startElapsed && (sample.elapsed < lap.endElapsed || (isLast && sample.elapsed <= lap.endElapsed))
      })
    const stats = new Stats(members)
    const timer = lap.endElapsed - lap.startElapsed
    const elapsed = Math.max(timer, lap.end - lap.start)
    return {
      timestamp: lap.end,
      priority: 2,
      global: message.lap,
      fields: [
        field.uint32(message.timestamp, lap.end),
        field.uint16(message.messageIndex, Math.min(index, 65_535)),
        field.enumeration(0, message.eventLap),
        field.enumeration(1, message.eventStop),
        field.uint32(2, lap.start),
        field.uint32(7, milliseconds(elapsed)),
        field.uint32(8, milliseconds(timer)),
        field.uint8(15, stats.averageHeartRate),
        field.uint8(16, stats.maximumHeartRate),
        field.uint8(17, stats.averageCadence),
        field.uint8(18, stats.maximumCadence),
        field.uint16(19, stats.averagePower),
        field.uint16(20, stats.maximumPower),
        field.enumeration(24, isLast ? message.lapTriggerSessionEnd : message.lapTriggerManual),
        field.enumeration(25, message.sportCycling),
        field.enumeration(39, message.subSportIndoorCycling),
      ],
    }
  }

  // MARK: Session

  private sessionFields(lapCount: number): (FitField | undefined)[] {
    const stats = new Stats(this.readings.map((reading) => reading.sample))
    const { metrics } = this
    const tss = figureValue(metrics.trainingStressScore)
    const intensity = figureValue(metrics.intensityFactor)
    const work = figureValue(metrics.workKilojoules)
    return [
      field.uint32(message.timestamp, this.end),
      field.uint16(message.messageIndex, 0),
      field.enumeration(0, message.eventSession),
      field.enumeration(1, message.eventStop),
      field.uint32(2, this.start),
      field.enumeration(5, message.sportCycling),
      field.enumeration(6, message.subSportIndoorCycling),
      field.uint32(7, milliseconds(this.wallSeconds)),
      field.uint32(8, milliseconds(this.timerSeconds)),
      field.uint8(16, stats.averageHeartRate),
      field.uint8(17, stats.maximumHeartRate),
      field.uint8(18, stats.averageCadence),
      field.uint8(19, stats.maximumCadence),
      field.uint16(20, stats.averagePower),
      field.uint16(21, stats.maximumPower),
      field.uint16(11, whole16(metrics.kilocalories)), // total_calories
      field.uint16(25, 0), // first_lap_index
      field.uint16(26, Math.min(lapCount, 65_535)),
      field.uint16(34, whole16(figureValue(metrics.normalizedPower))),
      field.uint16(35, whole16(tss === undefined ? undefined : tss * 10)),
      field.uint16(36, whole16(intensity === undefined ? undefined : intensity * 1_000)),
      field.uint16(45, whole16(this.ride.ftpWatts ?? undefined)), // threshold_power: the FTP stored on the ride
      field.uint32(48, work === undefined ? undefined : whole32(work * 1_000)),
    ]
  }

  private clamp(timestamp: number): number {
    return Math.min(Math.max(timestamp, this.start), this.end)
  }
}
