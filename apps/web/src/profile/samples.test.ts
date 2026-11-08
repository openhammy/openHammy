import { gunzipSync, gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { SamplesError, crc32, gunzip, gzip, hasHeartRate, packSamples, readSamples, samplesPath, sha256Hex, withoutHeartRate } from './samples'

const document = {
  version: 1,
  count: 4,
  t: [800000000.25, 800000001.25, 800000002.25, 800000003.25],
  power: [200, 210, null, 230],
  heartRate: [120, 125, 130, null],
  cadence: [88, 88, 90, 90],
}

describe('the samples object', () => {
  it('is gzip around raw deflate with the header the app writes, so the phone reads what the web writes', async () => {
    const { object } = await packSamples(document)
    // The app's Gzip.decompress insists on this header (no timestamp, no optional fields).
    expect([...object.slice(0, 10)]).toEqual([0x1f, 0x8b, 0x08, 0x00, 0, 0, 0, 0, 0x00, 0xff])
    // Any other gunzip reads it, trailer included.
    expect(JSON.parse(gunzipSync(object).toString('utf8'))).toEqual(document)
    // The trailer is the CRC-32 and the size of the JSON, little endian.
    const json = new TextEncoder().encode(JSON.stringify(document))
    const view = new DataView(object.buffer, object.byteOffset + object.length - 8)
    expect(view.getUint32(0, true)).toBe(crc32(json))
    expect(view.getUint32(4, true)).toBe(json.length)
  })

  it('computes the same CRC-32 as zlib and the same SHA-256 as Node', async () => {
    const bytes = new TextEncoder().encode('Hammy samples, 1 Hz')
    expect(crc32(bytes)).toBe(gzipSync(bytes).readUInt32LE(gzipSync(bytes).length - 8))
    expect(await sha256Hex(bytes)).toBe(createHash('sha256').update(bytes).digest('hex'))
  })

  it('reads an object the phone wrote (any valid gzip) and gives identical bytes for identical input', async () => {
    const written = gzipSync(JSON.stringify(document))
    expect((await readSamples(new Uint8Array(written))).count).toBe(4)
    const first = await gzip(new TextEncoder().encode('same'))
    const second = await gzip(new TextEncoder().encode('same'))
    expect([...first]).toEqual([...second])
    expect(new TextDecoder().decode(await gunzip(first))).toBe('same')
  })

  it('refuses what is not a samples object', async () => {
    await expect(readSamples(new Uint8Array([1, 2, 3]))).rejects.toBeInstanceOf(SamplesError)
    await expect(readSamples(new Uint8Array(gzipSync('not json')))).rejects.toBeInstanceOf(SamplesError)
    await expect(readSamples(new Uint8Array(gzipSync(JSON.stringify({ ...document, version: 2 }))))).rejects.toBeInstanceOf(SamplesError)
    await expect(readSamples(new Uint8Array(gzipSync(JSON.stringify({ ...document, count: 9 }))))).rejects.toBeInstanceOf(SamplesError)
  })

  it('takes only the heart rate column out', () => {
    expect(hasHeartRate(document)).toBe(true)
    const stripped = withoutHeartRate(document)
    expect(hasHeartRate(stripped)).toBe(false)
    expect('heartRate' in stripped).toBe(false)
    expect(stripped.power).toEqual(document.power)
    expect(stripped.t).toEqual(document.t)
    expect(hasHeartRate({ ...document, heartRate: [null, null, null, null] })).toBe(false)
  })

  it('is stored under <account>/<profile>/<ride>-<sha>.json.gz in lower case', () => {
    expect(samplesPath('ACCT', 'PROF', 'RIDE', 'abc')).toBe('acct/prof/ride-abc.json.gz')
  })
})
