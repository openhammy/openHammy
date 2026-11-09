import { inflateRawSync } from 'node:zlib'
import { crc32 } from '../src/system/zip'

export interface ReadEntry {
  readonly name: string
  readonly data: Buffer
}

/** Reads a ZIP file the way an unzip tool would: through the central directory, checking each file's CRC and size. */
export function readZip(bytes: Uint8Array): ReadEntry[] {
  const buffer = Buffer.from(bytes)
  const end = buffer.length - 22
  if (buffer.readUInt32LE(end) !== 0x06054b50) throw new Error('no end-of-archive record')
  const count = buffer.readUInt16LE(end + 10)
  let at = buffer.readUInt32LE(end + 16)
  const entries: ReadEntry[] = []
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw new Error('bad central directory entry')
    const method = buffer.readUInt16LE(at + 10)
    const crc = buffer.readUInt32LE(at + 16)
    const packedSize = buffer.readUInt32LE(at + 20)
    const size = buffer.readUInt32LE(at + 24)
    const nameLength = buffer.readUInt16LE(at + 28)
    const extraLength = buffer.readUInt16LE(at + 30)
    const commentLength = buffer.readUInt16LE(at + 32)
    const local = buffer.readUInt32LE(at + 42)
    const name = buffer.subarray(at + 46, at + 46 + nameLength).toString('utf8')
    at += 46 + nameLength + extraLength + commentLength
    if (buffer.readUInt32LE(local) !== 0x04034b50) throw new Error('bad local header')
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28)
    const packed = buffer.subarray(start, start + packedSize)
    const data = method === 8 ? inflateRawSync(packed) : packed
    if (data.length !== size) throw new Error(`${name}: wrong size`)
    if (crc32(data) !== crc) throw new Error(`${name}: wrong CRC`)
    entries.push({ name, data })
  }
  return entries
}
