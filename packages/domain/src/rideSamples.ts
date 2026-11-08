// A finished ride's samples object, as the iPhone app stores it (Sources/WorkoutDomain/RideSyncCodec.swift):
// one gzip object holding the 1 Hz samples in columns. This reads exactly that
// format and nothing else; a ride the app would call unreadable is unreadable here too.

export type Reading = number | null

// The platform's own parameter types, named without the DOM library so the ride package (which has none) can read this file too.
type ResponseBody = ConstructorParameters<typeof Response>[0]
type DigestInput = Parameters<typeof crypto.subtle.digest>[1]

/** One second of a ride. Missing readings are null, never filled in. `t` is Unix seconds. */
export interface RideSample {
  readonly t: number
  readonly power: Reading
  readonly targetPower: Reading
  readonly cadence: Reading
  readonly heartRate: Reading
  readonly speed: Reading
  /** Workout seconds, which exclude paused time; null for a sample from an older journal. */
  readonly elapsed: Reading
}

export class SamplesError extends Error {
  /** `unsupportedVersion`: written by a newer app. `checksum`: not the bytes the row names. `malformed`: anything else. */
  readonly kind: 'unsupportedVersion' | 'checksum' | 'malformed'

  constructor(kind: SamplesError['kind']) {
    super(kind)
    this.name = 'SamplesError'
    this.kind = kind
  }
}

/** The samples document's version this reader knows (`RideSamplesDocument.currentVersion`). */
export const samplesDocumentVersion = 1

/** Seconds from the Unix epoch to Foundation's reference date (2001-01-01), which the app's times count from. */
export const referenceDateOffset = 978_307_200

const columns = ['power', 'targetPower', 'cadence', 'heartRate', 'speed', 'elapsed'] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function numberColumn(value: unknown, count: number): Reading[] | null {
  if (value === undefined || value === null) return null
  if (!Array.isArray(value) || value.length !== count) throw new SamplesError('malformed')
  return value.map((entry): Reading => {
    if (entry === null) return null
    if (typeof entry !== 'number' || !Number.isFinite(entry)) throw new SamplesError('malformed')
    return entry
  })
}

/** Reads the document inside the gzip object (`RideSamplesDocument`). Columns a ride never filled are absent; unknown columns are ignored. */
export function parseSamplesDocument(document: unknown): RideSample[] {
  if (!isRecord(document)) throw new SamplesError('malformed')
  const { version, count, t } = document
  if (typeof version !== 'number') throw new SamplesError('malformed')
  if (version !== samplesDocumentVersion) throw new SamplesError('unsupportedVersion')
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) throw new SamplesError('malformed')
  if (!Array.isArray(t) || t.length !== count || t.some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
    throw new SamplesError('malformed')
  }
  const filled = Object.fromEntries(columns.map((name) => [name, numberColumn(document[name], count)])) as Record<
    (typeof columns)[number],
    Reading[] | null
  >
  const at = (name: (typeof columns)[number], index: number): Reading => filled[name]?.[index] ?? null
  return (t as number[]).map((time, index) => ({
    t: time + referenceDateOffset,
    power: at('power', index),
    targetPower: at('targetPower', index),
    cadence: at('cadence', index),
    heartRate: at('heartRate', index),
    speed: at('speed', index),
    elapsed: at('elapsed', index),
  }))
}

/**
 * The object's bytes inflated. The app writes RFC 1952 gzip around raw DEFLATE, and the browser's
 * decompressor checks the CRC and length trailer itself, so a damaged object fails here.
 */
export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes.length < 18 || bytes[0] !== 0x1f || bytes[1] !== 0x8b || bytes[2] !== 0x08) throw new SamplesError('malformed')
  try {
    const stream = new Response(bytes as ResponseBody).body!.pipeThrough(new DecompressionStream('gzip'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  } catch {
    throw new SamplesError('malformed')
  }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as DigestInput)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * A ride's samples from the object in Storage: the bytes are checked against the hash in the ride's
 * row first, then inflated and read, and the count must be the row's `sample_count`.
 */
export async function decodeSamples(bytes: Uint8Array, expected: { sha256: string; count: number }): Promise<RideSample[]> {
  if ((await sha256Hex(bytes)) !== expected.sha256) throw new SamplesError('checksum')
  const json = await gunzip(bytes)
  let document: unknown
  try {
    document = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json))
  } catch {
    throw new SamplesError('malformed')
  }
  const samples = parseSamplesDocument(document)
  if (samples.length !== expected.count) throw new SamplesError('malformed')
  return samples
}
