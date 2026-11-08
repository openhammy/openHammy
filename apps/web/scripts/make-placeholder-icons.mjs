// Writes the placeholder icons: a neutral slate square with a plain white ring. They are NOT the
// openHammy icon (the owner has not chosen one yet) and carry no Hammy artwork. Replace the files
// in public/ and src/assets/ with the real icon when it exists; nothing else refers to this script.
//
//   node apps/web/scripts/make-placeholder-icons.mjs
//
// No dependencies: PNGs are written with node:zlib.
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const web = join(dirname(fileURLToPath(import.meta.url)), '..')
const BACKGROUND = [51, 65, 85] // slate-700
const RING = [255, 255, 255]

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}

/** A size × size PNG: slate background, white ring whose outer radius is `ringRadius` of the width. */
function icon(size, ringRadius) {
  const raw = Buffer.alloc(size * (size * 3 + 1))
  const outer = size * ringRadius
  const inner = outer * 0.62
  const samples = 4
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 3 + 1)] = 0
    for (let x = 0; x < size; x += 1) {
      let covered = 0
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const dx = x + (sx + 0.5) / samples - size / 2
          const dy = y + (sy + 0.5) / samples - size / 2
          const distance = Math.hypot(dx, dy)
          if (distance <= outer && distance >= inner) covered += 1
        }
      }
      const mix = covered / (samples * samples)
      for (let channel = 0; channel < 3; channel += 1) {
        raw[y * (size * 3 + 1) + 1 + x * 3 + channel] = Math.round(BACKGROUND[channel] * (1 - mix) + RING[channel] * mix)
      }
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function write(path, size, ringRadius) {
  const file = join(web, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, icon(size, ringRadius))
}

// Any-purpose icons use most of the square; maskable icons keep the ring inside the 80% safe circle.
write('public/icons/icon-192.png', 192, 0.4)
write('public/icons/icon-512.png', 512, 0.4)
write('public/icons/icon-maskable-192.png', 192, 0.3)
write('public/icons/icon-maskable-512.png', 512, 0.3)
write('public/apple-touch-icon.png', 180, 0.32)
write('public/favicon.png', 64, 0.4)
write('src/assets/app-icon.png', 192, 0.4)
