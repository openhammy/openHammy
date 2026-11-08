// A ride's second-by-second samples as the iPhone app stores them in the account: one gzip object
// holding the samples in columns (Sources/WorkoutDomain/RideSyncCodec.swift, `RideSamplesDocument`
// and `Gzip`). The web only ever reads these and, for a rider who withdrew the heart rate consent,
// writes the same object back without its heart rate column. The phone reads back what the web
// writes, so the format follows the app's own: RFC 1952 gzip with the fixed header the app writes
// (no timestamp, so identical input gives identical bytes from the web) around raw DEFLATE. The
// browser's DEFLATE is not Apple's, so the bytes, and with them the hash, can differ from what the
// iPhone would write for the same samples; the iOS sync engine is to skip rides the server already
// marks as erased rather than storing them again (a separate change).

/** The columns of a samples object. A column no sample filled is left out; readers ignore unknown ones. */
export interface SamplesDocument {
  version: number
  count: number
  t: number[]
  power?: (number | null)[]
  targetPower?: (number | null)[]
  cadence?: (number | null)[]
  heartRate?: (number | null)[]
  speed?: (number | null)[]
  elapsed?: (number | null)[]
  [column: string]: unknown
}

const GZIP_HEADER = [0x1f, 0x8b, 0x08, 0x00, 0, 0, 0, 0, 0x00, 0xff]

const CRC_TABLE: readonly number[] = Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1
  return value >>> 0
})

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

function through(bytes: Uint8Array, transform: { readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> }): Promise<Uint8Array> {
  const writer = transform.writable.getWriter()
  // A failure surfaces on the readable side, where the caller is waiting; the writer's own rejection is the same one.
  writer.write(bytes).then(() => writer.close()).catch(() => undefined)
  return collect(transform.readable)
}

/** The gzip object for `json` in the app's format; its compressed bytes can differ from the iPhone's. */
export async function gzip(json: Uint8Array): Promise<Uint8Array> {
  const deflated = await through(json, new CompressionStream('deflate-raw') as never)
  const out = new Uint8Array(GZIP_HEADER.length + deflated.length + 8)
  out.set(GZIP_HEADER, 0)
  out.set(deflated, GZIP_HEADER.length)
  const trailer = new DataView(out.buffer, GZIP_HEADER.length + deflated.length)
  trailer.setUint32(0, crc32(json), true)
  trailer.setUint32(4, json.length >>> 0, true)
  return out
}

export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  return through(bytes, new DecompressionStream('gzip') as never)
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export class SamplesError extends Error {
  constructor() {
    super("A ride's samples couldn't be read.")
    this.name = 'SamplesError'
  }
}

/** Reads a samples object; throws SamplesError for anything that isn't one this version understands. */
export async function readSamples(object: Uint8Array): Promise<SamplesDocument> {
  let document: unknown
  try {
    document = JSON.parse(new TextDecoder().decode(await gunzip(object)))
  } catch {
    throw new SamplesError()
  }
  if (typeof document !== 'object' || document === null) throw new SamplesError()
  const value = document as SamplesDocument
  if (value.version !== 1 || typeof value.count !== 'number' || !Array.isArray(value.t) || value.t.length !== value.count) {
    throw new SamplesError()
  }
  return value
}

/** Whether any sample carries a heart rate. */
export function hasHeartRate(document: SamplesDocument): boolean {
  return Array.isArray(document.heartRate) && document.heartRate.some((value) => value !== null && value !== undefined)
}

/** The same samples without the heart rate column. */
export function withoutHeartRate(document: SamplesDocument): SamplesDocument {
  const { heartRate: _removed, ...rest } = document
  return rest as SamplesDocument
}

/** The object to store for `document`: its JSON, gzipped, and the hash and size the account row records. */
export async function packSamples(document: SamplesDocument): Promise<{ object: Uint8Array; sha256: string }> {
  const object = await gzip(new TextEncoder().encode(JSON.stringify(document)))
  return { object, sha256: await sha256Hex(object) }
}

/** `<account id>/<profile id>/<ride id>-<sha256>.json.gz`, all lower case. The hash is of the stored bytes, so the name fixes the content. */
export function samplesPath(accountId: string, profileId: string, rideId: string, sha256: string): string {
  return `${accountId}/${profileId}/${rideId}-${sha256}.json.gz`.toLowerCase()
}
