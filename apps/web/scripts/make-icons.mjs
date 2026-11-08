// Writes every openHammy icon from the one master, brand/openhammy-logo.png (1024 x 1024, the
// mascot on a purple square). Run it after the master changes, and commit the results:
//
//   node apps/web/scripts/make-icons.mjs
//
// It writes the PWA icons (192 and 512, "any" and maskable), the apple-touch-icon, the favicon, the
// icon the app shows beside its name, and the two README hero images in docs/assets. The master's
// purple runs to its edges, so every size is the master scaled (area-averaged) and, for the
// maskable icons, scaled down and padded with that same purple so the mascot sits inside the
// 80% safe circle that platforms may crop to.
//
// No dependencies: PNGs are read and written with node:zlib.
import { deflateSync, inflateSync } from 'node:zlib'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const web = join(dirname(fileURLToPath(import.meta.url)), '..')
const repo = join(web, '..', '..')

/** The mascot's farthest point from the centre is 48% of the master's width; scaled by 0.8 that is 38.4%, inside the safe circle (a radius of 40% of the icon's width). */
const MASKABLE_SCALE = 0.8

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

/** Reads an 8-bit, non-interlaced RGB PNG into { width, height, rgb }. */
function decode(file) {
  const bytes = readFileSync(file)
  let width = 0
  let height = 0
  const parts = []
  for (let offset = 8; offset < bytes.length; ) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.toString('ascii', offset + 4, offset + 8)
    const data = bytes.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      if (data[8] !== 8 || data[9] !== 2 || data[12] !== 0) throw new Error('the master must be an 8-bit, non-interlaced RGB PNG')
    }
    if (type === 'IDAT') parts.push(data)
    offset += length + 12
  }
  const raw = inflateSync(Buffer.concat(parts))
  const stride = width * 3
  const rgb = Buffer.alloc(height * stride)
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]
    for (let i = 0; i < stride; i += 1) {
      const value = raw[y * (stride + 1) + 1 + i]
      const left = i >= 3 ? rgb[y * stride + i - 3] : 0
      const up = y > 0 ? rgb[(y - 1) * stride + i] : 0
      const upLeft = i >= 3 && y > 0 ? rgb[(y - 1) * stride + i - 3] : 0
      let predicted = 0
      if (filter === 1) predicted = left
      else if (filter === 2) predicted = up
      else if (filter === 3) predicted = (left + up) >> 1
      else if (filter === 4) {
        const estimate = left + up - upLeft
        const toLeft = Math.abs(estimate - left)
        const toUp = Math.abs(estimate - up)
        const toUpLeft = Math.abs(estimate - upLeft)
        predicted = toLeft <= toUp && toLeft <= toUpLeft ? left : toUp <= toUpLeft ? up : upLeft
      }
      rgb[y * stride + i] = (value + predicted) & 255
    }
  }
  return { width, height, rgb }
}

function encode(size, rgb) {
  const raw = Buffer.alloc(size * (size * 3 + 1))
  for (let y = 0; y < size; y += 1) rgb.copy(raw, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3)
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

/** For each output index, the source indexes it covers and their weights (a box filter with fractional edges; indexes past the master repeat its edge). */
function weights(outSize, sourceSize, scale) {
  const span = sourceSize / scale / outSize // source pixels per output pixel
  const start = sourceSize / 2 - (outSize * span) / 2
  return Array.from({ length: outSize }, (_, index) => {
    const from = start + index * span
    const to = from + span
    const list = []
    for (let source = Math.floor(from); source < Math.ceil(to); source += 1) {
      const overlap = Math.min(to, source + 1) - Math.max(from, source)
      if (overlap > 0) list.push([Math.min(sourceSize - 1, Math.max(0, source)), overlap / span])
    }
    return list
  })
}

/** The master drawn at `scale` of the icon's width, centred, with its purple continuing to the edges. */
function render(master, size, scale = 1) {
  const columns = weights(size, master.width, scale)
  const rows = weights(size, master.height, scale)
  const out = Buffer.alloc(size * size * 3)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      for (let channel = 0; channel < 3; channel += 1) {
        let sum = 0
        for (const [sy, wy] of rows[y]) for (const [sx, wx] of columns[x]) sum += master.rgb[(sy * master.width + sx) * 3 + channel] * wy * wx
        out[(y * size + x) * 3 + channel] = Math.round(sum)
      }
    }
  }
  return encode(size, out)
}

function write(path, data, base = web) {
  const file = join(base, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, data)
}

/** A README hero: the icon (rounded, as a data URI because an SVG shown by GitHub cannot load other files), the name and a line under it. */
function hero(icon, background, ink) {
  const font = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1200" height="360" viewBox="0 0 1200 360" role="img" aria-label="openHammy">
  <title>openHammy</title>
  <defs><clipPath id="tile"><rect x="64" y="96" width="168" height="168" rx="38"/></clipPath></defs>
  <rect width="1200" height="360" rx="24" fill="${background}"/>
  <image x="64" y="96" width="168" height="168" clip-path="url(#tile)" href="data:image/png;base64,${icon.toString('base64')}"/>
  <text x="272" y="184" font-family="${font}" font-size="84" font-weight="700" fill="${ink}">openHammy</text>
  <text x="276" y="238" font-family="${font}" font-size="30" fill="${ink}" fill-opacity="0.72">Indoor cycling workouts, planned and ridden on your own computer.</text>
</svg>
`
}

const master = decode(join(web, 'brand/openhammy-logo.png'))
if (master.width !== master.height) throw new Error('the master must be square')

// Any-purpose icons use the whole square; maskable icons keep the mascot inside the safe circle.
write('public/icons/icon-192.png', render(master, 192))
write('public/icons/icon-512.png', render(master, 512))
write('public/icons/icon-maskable-192.png', render(master, 192, MASKABLE_SCALE))
write('public/icons/icon-maskable-512.png', render(master, 512, MASKABLE_SCALE))
write('public/apple-touch-icon.png', render(master, 180))
write('public/favicon.png', render(master, 64))
write('src/assets/app-icon.png', render(master, 192))
const tile = render(master, 336)
write('docs/assets/hero-light.svg', hero(tile, '#f4f6fa', '#14213d'), repo)
write('docs/assets/hero-dark.svg', hero(tile, '#10151f', '#eef2fa'), repo)
