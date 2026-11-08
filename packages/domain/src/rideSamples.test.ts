import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { fixtureNames, loadFixture } from './fixtures/rides'
import { SamplesError, decodeSamples, gunzip, parseSamplesDocument, referenceDateOffset, sha256Hex } from './rideSamples'

const withSamples = fixtureNames.filter((name) => loadFixture(name).samplesObject !== null)

describe('the app’s samples object', () => {
  it.each(withSamples)('%s decodes to exactly the samples the app has', async (name) => {
    const fixture = loadFixture(name)
    const samples = await decodeSamples(fixture.samplesObject!, {
      sha256: String(fixture.row['samples_sha256']),
      count: Number(fixture.row['sample_count']),
    })
    expect(samples).toHaveLength(fixture.expected.samples.length)
    // Exact: times and readings, nulls included. Nothing is rounded or filled in.
    expect(samples).toEqual(fixture.expected.samples)
  })

  it('keeps a missing reading as null and leaves out a column no sample filled', async () => {
    const fixture = loadFixture('structured-intervals')
    const samples = await decodeSamples(fixture.samplesObject!, {
      sha256: String(fixture.row['samples_sha256']),
      count: 1500,
    })
    expect(samples[405]!.power).toBeNull()
    expect(samples[5]!.cadence).toBeNull()
    expect(samples[100]!.speed).toBeNull()
    expect(samples[100]!.power).not.toBeNull()
  })

  it('reads samples from an older journal that carry no workout clock', async () => {
    const fixture = loadFixture('ended-early')
    const samples = await decodeSamples(fixture.samplesObject!, {
      sha256: String(fixture.row['samples_sha256']),
      count: Number(fixture.row['sample_count']),
    })
    expect(samples.slice(0, 3).map((sample) => sample.elapsed)).toEqual([null, null, null])
    expect(samples[3]!.elapsed).toBe(1)
  })

  it('refuses bytes that are not the object the row names', async () => {
    const fixture = loadFixture('structured-intervals')
    const bytes = new Uint8Array(fixture.samplesObject!)
    bytes[bytes.length - 20] = bytes[bytes.length - 20]! ^ 0xff
    await expect(decodeSamples(bytes, { sha256: String(fixture.row['samples_sha256']), count: 1500 })).rejects.toMatchObject({
      kind: 'checksum',
    })
  })

  it('refuses an object whose compressed data is damaged even if the hash was recomputed', async () => {
    const fixture = loadFixture('structured-intervals')
    const bytes = new Uint8Array(fixture.samplesObject!)
    bytes[bytes.length - 3] = bytes[bytes.length - 3]! ^ 0xff // the length in the gzip trailer
    await expect(decodeSamples(bytes, { sha256: await sha256Hex(bytes), count: 1500 })).rejects.toMatchObject({ kind: 'malformed' })
  })

  it('refuses a sample count that differs from the row’s', async () => {
    const fixture = loadFixture('ramp-without-ftp')
    await expect(
      decodeSamples(fixture.samplesObject!, { sha256: String(fixture.row['samples_sha256']), count: 599 }),
    ).rejects.toMatchObject({ kind: 'malformed' })
  })

  it('refuses something that is not gzip', async () => {
    await expect(gunzip(new TextEncoder().encode('{"version":1,"count":0,"t":[]}'))).rejects.toBeInstanceOf(SamplesError)
  })

  it('decodes what another gzip tool writes', async () => {
    const bytes = new Uint8Array(gzipSync(JSON.stringify({ version: 1, count: 2, t: [1.5, 2.5], power: [200, null] })))
    const samples = await decodeSamples(bytes, { sha256: await sha256Hex(bytes), count: 2 })
    expect(samples.map((sample) => sample.power)).toEqual([200, null])
    expect(samples[0]!.t).toBe(1.5 + referenceDateOffset)
  })
})

describe('the samples document', () => {
  const valid = { version: 1, count: 2, t: [0, 1], power: [100, 110] }

  it('counts times from the reference date 2001-01-01', () => {
    expect(parseSamplesDocument({ version: 1, count: 1, t: [0] })[0]!.t).toBe(Date.UTC(2001, 0, 1) / 1000)
  })

  it('ignores columns it does not know', () => {
    expect(parseSamplesDocument({ ...valid, torque: [1, 2] })).toHaveLength(2)
  })

  it('refuses a newer version', () => {
    expect(() => parseSamplesDocument({ ...valid, version: 2 })).toThrowError(expect.objectContaining({ kind: 'unsupportedVersion' }))
  })

  it.each([
    ['not an object', []],
    ['no count', { version: 1, t: [] }],
    ['a time column of the wrong length', { ...valid, t: [0] }],
    ['a reading column of the wrong length', { ...valid, power: [100] }],
    ['a reading that is not a number', { ...valid, power: [100, '110'] }],
    ['a time that is not finite', { ...valid, t: [0, null] }],
  ])('refuses %s', (_label, document) => {
    expect(() => parseSamplesDocument(document)).toThrowError(expect.objectContaining({ kind: 'malformed' }))
  })
})
