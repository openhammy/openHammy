import { createReadStream, createWriteStream } from 'node:fs'
import { type FileHandle, mkdtemp, open, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { createDeflateRaw, crc32 as zlibCrc32, deflateRaw, deflateRawSync } from 'node:zlib'

// A ZIP file writer: each file stored or deflated, names in UTF-8. It supports both in-memory
// creation (`zip`) and bounded temp-file streaming (`StreamingZip`) so large exports do not
// hold every entry or the whole archive in RAM; it refuses what would need ZIP64 instead of writing
// a broken file.

export interface ZipEntry {
  /** The path inside the archive, with "/" between folders. */
  readonly name: string
  readonly data: Uint8Array
}

const deflateRawAsync = promisify(deflateRaw)

const CRC_TABLE: readonly number[] = Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1
  return value >>> 0
})

function crc32Fallback(bytes: Uint8Array, previous = 0): number {
  let crc = (previous ^ 0xffffffff) >>> 0
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

export function crc32Update(bytes: Uint8Array, previous = 0): number {
  return typeof zlibCrc32 === 'function' ? zlibCrc32(bytes, previous) : crc32Fallback(bytes, previous)
}

export function crc32(bytes: Uint8Array): number {
  return crc32Update(bytes, 0)
}

/** Time and date in MS-DOS form, which is what a ZIP header holds (UTC, two-second steps, from 1980). */
function dosTime(at: Date): { time: number; date: number } {
  const year = Math.max(at.getUTCFullYear(), 1980)
  return {
    time: (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(),
  }
}

export class ZipTooLarge extends Error {
  constructor() {
    super('zip_too_large')
    this.name = 'ZipTooLarge'
  }
}

const LIMIT = 0xfffffff0

interface HeaderInfo {
  readonly name: Buffer
  readonly method: number
  readonly time: number
  readonly date: number
  readonly crc: number
  readonly packedSize: number
  readonly rawSize: number
  readonly offset: number
}

function localHeader(info: Omit<HeaderInfo, 'offset'>): Buffer {
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4) // version needed
  local.writeUInt16LE(0x0800, 6) // names are UTF-8
  local.writeUInt16LE(info.method, 8)
  local.writeUInt16LE(info.time, 10)
  local.writeUInt16LE(info.date, 12)
  local.writeUInt32LE(info.crc, 14)
  local.writeUInt32LE(info.packedSize, 18)
  local.writeUInt32LE(info.rawSize, 22)
  local.writeUInt16LE(info.name.length, 26)
  local.writeUInt16LE(0, 28)
  return local
}

function centralHeader(info: HeaderInfo): Buffer {
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(20, 4) // version made by
  central.writeUInt16LE(20, 6)
  central.writeUInt16LE(0x0800, 8)
  central.writeUInt16LE(info.method, 10)
  central.writeUInt16LE(info.time, 12)
  central.writeUInt16LE(info.date, 14)
  central.writeUInt32LE(info.crc, 16)
  central.writeUInt32LE(info.packedSize, 20)
  central.writeUInt32LE(info.rawSize, 24)
  central.writeUInt16LE(info.name.length, 28)
  central.writeUInt32LE(info.offset, 42)
  return central
}

function endRecord(count: number, directoryLength: number, directoryOffset: number): Buffer {
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(count, 8)
  end.writeUInt16LE(count, 10)
  end.writeUInt32LE(directoryLength, 12)
  end.writeUInt32LE(directoryOffset, 16)
  return end
}

async function writeAll(handle: FileHandle, bytes: Uint8Array): Promise<void> {
  let written = 0
  while (written < bytes.length) {
    const result = await handle.write(bytes, written, bytes.length - written)
    written += result.bytesWritten
  }
}

async function copyFileInto(sourcePath: string, targetHandle: FileHandle): Promise<number> {
  let copied = 0
  const reader = createReadStream(sourcePath, { highWaterMark: 64 * 1024 })
  for await (const chunk of reader) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
    await writeAll(targetHandle, buffer)
    copied += buffer.length
  }
  return copied
}

/** The archive holding `entries`, every file stamped `modified`. */
export function zip(entries: readonly ZipEntry[], modified: Date): Uint8Array {
  if (entries.length >= 0xffff) throw new ZipTooLarge()
  const { time, date } = dosTime(modified)
  const parts: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const raw = Buffer.from(entry.data.buffer, entry.data.byteOffset, entry.data.byteLength)
    const packed = deflateRawSync(raw)
    const deflated = packed.length < raw.length
    const body = deflated ? packed : raw
    const info: HeaderInfo = {
      name,
      method: deflated ? 8 : 0,
      time,
      date,
      crc: crc32(raw),
      packedSize: body.length,
      rawSize: raw.length,
      offset,
    }
    const local = localHeader(info)
    parts.push(local, name, body)
    directory.push(centralHeader(info), name)
    offset += local.length + name.length + body.length
    if (offset > LIMIT) throw new ZipTooLarge()
  }
  const directoryBytes = Buffer.concat(directory)
  const end = endRecord(entries.length, directoryBytes.length, offset)
  if (offset + directoryBytes.length > LIMIT) throw new ZipTooLarge()
  return Buffer.concat([...parts, directoryBytes, end])
}

export interface StreamEntryWriter {
  write(chunk: string | Uint8Array): Promise<void>
  end(): Promise<void>
}

export interface BuiltZipFile {
  readonly path: string
  readonly size: number
  dispose(): Promise<void>
}

/**
 * Builds a ZIP archive on disk so one large streamed entry (written chunk by chunk through async
 * deflate) and many smaller file entries can be written in a single pass, with the streamed entry
 * placed first in the final archive and every local header carrying its real CRC32 and sizes.
 */
export class StreamingZip {
  private readonly dir: string
  private readonly fitsPath: string
  private readonly firstPath: string
  private readonly archivePath: string
  private readonly time: number
  private readonly date: number
  private fitsHandle: FileHandle | null = null
  private fitsOffset = 0
  private firstInfo: Omit<HeaderInfo, 'offset'> | null = null
  private firstEnded = false
  private firstStarted = false
  private firstCleanup: (() => void) | null = null
  private readonly otherEntries: HeaderInfo[] = []
  private disposed = false

  private constructor(dir: string, modified: Date) {
    this.dir = dir
    this.fitsPath = join(dir, 'entries.part')
    this.firstPath = join(dir, 'first.part')
    this.archivePath = join(dir, 'archive.zip')
    const { time, date } = dosTime(modified)
    this.time = time
    this.date = date
  }

  static async create(modified: Date): Promise<StreamingZip> {
    const dir = await mkdtemp(join(tmpdir(), 'openhammy-export-'))
    return new StreamingZip(dir, modified)
  }

  private totalEntries(): number {
    return (this.firstStarted ? 1 : 0) + this.otherEntries.length
  }

  openFirstStream(entryName: string): StreamEntryWriter {
    if (this.firstStarted) throw new Error('first stream already opened')
    if (this.totalEntries() >= 0xffff) throw new ZipTooLarge()
    this.firstStarted = true
    const name = Buffer.from(entryName, 'utf8')
    const deflate = createDeflateRaw()
    const output = createWriteStream(this.firstPath)
    const pipeDone = pipeline(deflate, output)
    // Prevent unhandled rejection if caller throws before calling end().
    pipeDone.catch(() => {})
    this.firstCleanup = () => {
      deflate.destroy()
      output.destroy()
    }
    let crc = 0
    let rawSize = 0
    let ended = false

    return {
      write: async (chunk: string | Uint8Array): Promise<void> => {
        if (ended) throw new Error('stream already ended')
        const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
        if (buf.length === 0) return
        crc = crc32Update(buf, crc)
        rawSize += buf.length
        if (rawSize > LIMIT) throw new ZipTooLarge()
        if (!deflate.write(buf)) {
          await new Promise<void>((resolve, reject) => {
            const onDrain = () => {
              deflate.off('error', onError)
              resolve()
            }
            const onError = (error: Error) => {
              deflate.off('drain', onDrain)
              reject(error)
            }
            deflate.once('drain', onDrain)
            deflate.once('error', onError)
          })
        }
      },
      end: async (): Promise<void> => {
        if (ended) return
        ended = true
        deflate.end()
        await pipeDone
        const packedSize = (await stat(this.firstPath)).size
        if (packedSize > LIMIT) throw new ZipTooLarge()
        this.firstInfo = {
          name,
          method: 8,
          time: this.time,
          date: this.date,
          crc,
          packedSize,
          rawSize,
        }
        this.firstEnded = true
        this.firstCleanup = null
      },
    }
  }

  async addFile(entryName: string, data: Uint8Array): Promise<void> {
    if (this.totalEntries() >= 0xffff) throw new ZipTooLarge()
    const name = Buffer.from(entryName, 'utf8')
    const raw = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    const packed = await deflateRawAsync(raw)
    const deflated = packed.length < raw.length
    const body = deflated ? packed : raw
    const info: HeaderInfo = {
      name,
      method: deflated ? 8 : 0,
      time: this.time,
      date: this.date,
      crc: crc32(raw),
      packedSize: body.length,
      rawSize: raw.length,
      offset: this.fitsOffset,
    }
    const local = localHeader(info)
    if (this.fitsHandle === null) this.fitsHandle = await open(this.fitsPath, 'w')
    await writeAll(this.fitsHandle, local)
    await writeAll(this.fitsHandle, name)
    await writeAll(this.fitsHandle, body)
    this.fitsOffset += local.length + name.length + body.length
    if (this.fitsOffset > LIMIT) throw new ZipTooLarge()
    this.otherEntries.push(info)
  }

  async finalize(): Promise<BuiltZipFile> {
    if (this.firstStarted && !this.firstEnded) throw new Error('first stream not ended')
    if (this.fitsHandle !== null) {
      await this.fitsHandle.close()
      this.fitsHandle = null
    }
    const archive = await open(this.archivePath, 'w')
    try {
      let offset = 0
      const directory: Buffer[] = []
      if (this.firstInfo !== null) {
        const info: HeaderInfo = { ...this.firstInfo, offset: 0 }
        const local = localHeader(info)
        await writeAll(archive, local)
        await writeAll(archive, info.name)
        const copied = await copyFileInto(this.firstPath, archive)
        offset += local.length + info.name.length + copied
        if (offset > LIMIT) throw new ZipTooLarge()
        directory.push(centralHeader(info), info.name)
        await rm(this.firstPath, { force: true })
      }
      if (this.otherEntries.length > 0) {
        const firstOffset = offset
        const copied = await copyFileInto(this.fitsPath, archive)
        offset += copied
        if (offset > LIMIT) throw new ZipTooLarge()
        for (const entry of this.otherEntries) {
          directory.push(centralHeader({ ...entry, offset: firstOffset + entry.offset }), entry.name)
        }
        await rm(this.fitsPath, { force: true })
      }
      const directoryBytes = Buffer.concat(directory)
      if (offset + directoryBytes.length > LIMIT) throw new ZipTooLarge()
      const end = endRecord(this.totalEntries(), directoryBytes.length, offset)
      await writeAll(archive, directoryBytes)
      await writeAll(archive, end)
      const size = offset + directoryBytes.length + end.length
      return { path: this.archivePath, size, dispose: () => this.dispose() }
    } finally {
      await archive.close()
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    if (this.firstCleanup !== null) {
      this.firstCleanup()
      this.firstCleanup = null
    }
    if (this.fitsHandle !== null) {
      await this.fitsHandle.close().catch(() => {})
      this.fitsHandle = null
    }
    await rm(this.dir, { recursive: true, force: true }).catch(() => {})
  }
}
