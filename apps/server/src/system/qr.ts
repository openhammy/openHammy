// A small QR code encoder and a terminal renderer, so `openhammy qr <address>` can show a phone where
// to go. It is here, in the server, because the image that already runs is the one place the start
// script (docker/start.sh) can count on: the host needs nothing but Docker, and nothing is downloaded.
//
// It writes byte mode only, at error-correction level M (about 15% of the code can be damaged or
// hidden and it still reads), for versions 1 to 10: addresses up to 213 bytes, which is far more than
// the address of one household's server. Anything longer is refused with a sentence, not cut off.
//
// Follows ISO/IEC 18004: Reed-Solomon over GF(256) with 0x11D, the fixed patterns, the zigzag
// placement of the data, the eight masks and their four penalty rules, the format and version words.

/** The code as a grid, row by row: `true` is a dark module. The quiet zone is not part of it. */
export type QrMatrix = readonly (readonly boolean[])[]

interface VersionSpec {
  /** Error-correction codewords in each block. */
  readonly ecPerBlock: number
  /** Blocks as [how many, data codewords in each]. */
  readonly blocks: readonly (readonly [number, number])[]
  /** Centres of the alignment patterns, along one axis. */
  readonly alignment: readonly number[]
}

/** Level M, versions 1 to 10 (the index is the version). */
const VERSIONS: Readonly<Record<number, VersionSpec>> = {
  1: { ecPerBlock: 10, blocks: [[1, 16]], alignment: [] },
  2: { ecPerBlock: 16, blocks: [[1, 28]], alignment: [6, 18] },
  3: { ecPerBlock: 26, blocks: [[1, 44]], alignment: [6, 22] },
  4: { ecPerBlock: 18, blocks: [[2, 32]], alignment: [6, 26] },
  5: { ecPerBlock: 24, blocks: [[2, 43]], alignment: [6, 30] },
  6: { ecPerBlock: 16, blocks: [[4, 27]], alignment: [6, 34] },
  7: { ecPerBlock: 18, blocks: [[4, 31]], alignment: [6, 22, 38] },
  8: { ecPerBlock: 22, blocks: [[2, 38], [2, 39]], alignment: [6, 24, 42] },
  9: { ecPerBlock: 22, blocks: [[3, 36], [2, 37]], alignment: [6, 26, 46] },
  10: { ecPerBlock: 26, blocks: [[4, 43], [1, 44]], alignment: [6, 28, 50] },
}
const LAST_VERSION = 10

/** The two bits of the format word that name the error-correction level: M is 00. */
const LEVEL_M_BITS = 0

function dataCodewords(spec: VersionSpec): number {
  return spec.blocks.reduce((sum, [count, size]) => sum + count * size, 0)
}

// ---- Reed-Solomon over GF(256) ----

const EXP = new Uint8Array(512)
const LOG = new Uint8Array(256)
{
  let value = 1
  for (let power = 0; power < 255; power++) {
    EXP[power] = value
    LOG[value] = power
    value <<= 1
    if (value >= 256) value ^= 0x11d
  }
  for (let power = 255; power < 512; power++) EXP[power] = EXP[power - 255]!
}

function multiply(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a]! + LOG[b]!]!
}

/** The generator polynomial of the given degree, highest power first, without its leading 1. */
function generator(degree: number): number[] {
  let result = [1]
  for (let power = 0; power < degree; power++) {
    const next = new Array<number>(result.length + 1).fill(0)
    for (const [index, coefficient] of result.entries()) {
      next[index] = next[index]! ^ coefficient
      next[index + 1] = next[index + 1]! ^ multiply(coefficient, EXP[power]!)
    }
    result = next
  }
  return result.slice(1)
}

/** The error-correction codewords for one block of data. */
function remainder(data: readonly number[], degree: number): number[] {
  const divisor = generator(degree)
  const result = new Array<number>(degree).fill(0)
  for (const byte of data) {
    const factor = byte ^ result.shift()!
    result.push(0)
    for (const [index, coefficient] of divisor.entries()) result[index] = result[index]! ^ multiply(coefficient, factor)
  }
  return result
}

// ---- The data ----

function utf8(text: string): number[] {
  return [...new TextEncoder().encode(text)]
}

/** Smallest version that holds `length` bytes, or null when none up to version 10 does. */
function chooseVersion(length: number): number | null {
  for (let version = 1; version <= LAST_VERSION; version++) {
    const countBits = version <= 9 ? 8 : 16
    if (4 + countBits + 8 * length <= dataCodewords(VERSIONS[version]!) * 8) return version
  }
  return null
}

/** The codewords of the message: mode, length, bytes, terminator and padding, cut into blocks, with error correction, interleaved. */
function codewords(bytes: readonly number[], version: number): number[] {
  const spec = VERSIONS[version]!
  const capacity = dataCodewords(spec) * 8
  const bits: number[] = []
  const push = (value: number, count: number): void => {
    for (let bit = count - 1; bit >= 0; bit--) bits.push((value >>> bit) & 1)
  }
  push(0b0100, 4) // byte mode
  push(bytes.length, version <= 9 ? 8 : 16)
  for (const byte of bytes) push(byte, 8)
  push(0, Math.min(4, capacity - bits.length)) // terminator
  push(0, (8 - (bits.length % 8)) % 8)
  const data: number[] = []
  for (let index = 0; index < bits.length; index += 8) {
    let byte = 0
    for (let bit = 0; bit < 8; bit++) byte = (byte << 1) | bits[index + bit]!
    data.push(byte)
  }
  for (let pad = 0xec; data.length < capacity / 8; pad ^= 0xec ^ 0x11) data.push(pad)

  const blocks: number[][] = []
  let offset = 0
  for (const [count, size] of spec.blocks) {
    for (let block = 0; block < count; block++) {
      blocks.push(data.slice(offset, offset + size))
      offset += size
    }
  }
  const corrections = blocks.map((block) => remainder(block, spec.ecPerBlock))
  const result: number[] = []
  const longest = Math.max(...blocks.map((block) => block.length))
  for (let index = 0; index < longest; index++) {
    for (const block of blocks) if (index < block.length) result.push(block[index]!)
  }
  for (let index = 0; index < spec.ecPerBlock; index++) {
    for (const correction of corrections) result.push(correction[index]!)
  }
  return result
}

// ---- The grid ----

const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

class Grid {
  readonly size: number
  readonly dark: boolean[][]
  /** Modules that belong to a fixed pattern, which the data and the mask never touch. */
  readonly fixed: boolean[][]

  constructor(readonly version: number) {
    this.size = 17 + 4 * version
    this.dark = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false))
    this.fixed = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false))
    this.drawPatterns()
  }

  private set(x: number, y: number, dark: boolean): void {
    this.dark[y]![x] = dark
    this.fixed[y]![x] = true
  }

  private drawPatterns(): void {
    const { size, version } = this
    for (let index = 0; index < size; index++) {
      this.set(6, index, index % 2 === 0)
      this.set(index, 6, index % 2 === 0)
    }
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const x = cx + dx
          const y = cy + dy
          if (x < 0 || y < 0 || x >= size || y >= size) continue
          this.set(x, y, Math.max(Math.abs(dx), Math.abs(dy)) !== 4 && Math.max(Math.abs(dx), Math.abs(dy)) !== 2)
        }
      }
    }
    const centres = VERSIONS[version]!.alignment
    for (const [row, cy] of centres.entries()) {
      for (const [column, cx] of centres.entries()) {
        const onFinder = (row === 0 && column === 0) || (row === 0 && column === centres.length - 1) || (row === centres.length - 1 && column === 0)
        if (onFinder) continue
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) this.set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
        }
      }
    }
    this.drawFormat(0) // reserves the format areas; the real word is written once the mask is chosen
    this.drawVersion()
  }

  /** The 15-bit format word (level, mask, a BCH code, xor a fixed pattern), in both of its places. */
  drawFormat(mask: number): void {
    const { size } = this
    const data = (LEVEL_M_BITS << 3) | mask
    let rest = data
    for (let index = 0; index < 10; index++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537)
    const bits = ((data << 10) | rest) ^ 0x5412
    const bit = (index: number): boolean => ((bits >>> index) & 1) !== 0
    for (let index = 0; index <= 5; index++) this.set(8, index, bit(index))
    this.set(8, 7, bit(6))
    this.set(8, 8, bit(7))
    this.set(7, 8, bit(8))
    for (let index = 9; index < 15; index++) this.set(14 - index, 8, bit(index))
    for (let index = 0; index < 8; index++) this.set(size - 1 - index, 8, bit(index))
    for (let index = 8; index < 15; index++) this.set(8, size - 15 + index, bit(index))
    this.set(8, size - 8, true) // the one module that is always dark
  }

  /** From version 7 on, an 18-bit version word sits beside two of the finders. */
  private drawVersion(): void {
    const { size, version } = this
    if (version < 7) return
    let rest = version
    for (let index = 0; index < 12; index++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25)
    const bits = (version << 12) | rest
    for (let index = 0; index < 18; index++) {
      const dark = ((bits >>> index) & 1) !== 0
      const a = size - 11 + (index % 3)
      const b = Math.floor(index / 3)
      this.set(a, b, dark)
      this.set(b, a, dark)
    }
  }

  /** Writes the codewords into the free modules, two columns at a time, from the bottom right, up and down in turn. */
  place(words: readonly number[]): void {
    const { size } = this
    let index = 0
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5 // the column of the timing pattern is skipped
      for (let step = 0; step < size; step++) {
        for (let column = 0; column < 2; column++) {
          const x = right - column
          const upward = ((right + 1) & 2) === 0
          const y = upward ? size - 1 - step : step
          if (!this.fixed[y]![x] && index < words.length * 8) {
            this.dark[y]![x] = ((words[index >>> 3]! >>> (7 - (index & 7))) & 1) !== 0
            index++
          }
        }
      }
    }
  }

  /** Flips the data modules the mask selects. Doing it twice undoes it. */
  mask(number: number): void {
    const selects = MASKS[number]!
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        if (!this.fixed[y]![x] && selects(x, y)) this.dark[y]![x] = !this.dark[y]![x]
      }
    }
  }

  /** How badly the grid would scan (the four rules of the standard); lower is better. */
  penalty(): number {
    const { size, dark } = this
    let result = 0
    const lines: boolean[][] = []
    for (let y = 0; y < size; y++) lines.push(dark[y]!)
    for (let x = 0; x < size; x++) lines.push(dark.map((row) => row[x]!))
    for (const line of lines) {
      // Rule 1: five or more in a row of one colour.
      let run = 1
      for (let index = 1; index <= size; index++) {
        if (index < size && line[index] === line[index - 1]) {
          run++
          continue
        }
        if (run >= 5) result += 3 + (run - 5)
        run = 1
      }
      // Rule 3: something shaped like a finder pattern, with four light modules on one side.
      const text = line.map((cell) => (cell ? '1' : '0')).join('')
      for (const shape of ['10111010000', '00001011101']) {
        for (let at = text.indexOf(shape); at !== -1; at = text.indexOf(shape, at + 1)) result += 40
      }
    }
    // Rule 2: blocks of one colour, two by two.
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const colour = dark[y]![x]
        if (colour === dark[y]![x + 1] && colour === dark[y + 1]![x] && colour === dark[y + 1]![x + 1]) result += 3
      }
    }
    // Rule 4: too many dark modules, or too few.
    const total = size * size
    const count = dark.reduce((sum, row) => sum + row.filter(Boolean).length, 0)
    result += (Math.ceil(Math.abs(count * 20 - total * 10) / total) - 1) * 10
    return result
  }
}

/** Encodes the text (as UTF-8 bytes) into a QR code of the smallest version that holds it. */
export function encodeQr(text: string): QrMatrix {
  const bytes = utf8(text)
  const version = chooseVersion(bytes.length)
  if (version === null) throw new Error('That address is too long for a QR code.')
  const grid = new Grid(version)
  grid.place(codewords(bytes, version))
  let best = 0
  let lowest = Number.POSITIVE_INFINITY
  for (let mask = 0; mask < MASKS.length; mask++) {
    grid.mask(mask)
    grid.drawFormat(mask)
    const penalty = grid.penalty()
    if (penalty < lowest) {
      lowest = penalty
      best = mask
    }
    grid.mask(mask)
  }
  grid.mask(best)
  grid.drawFormat(best)
  return grid.dark
}

/** Light modules around the code that a scanner needs; the standard asks for four. */
const QUIET_ZONE = 4

const RESET = '\u001b[0m'
/** Black on bright white, whatever the terminal's own colours are: a code needs a light ground to scan. */
const PAPER = '\u001b[30;107m'

/**
 * The code as text for a terminal. Two rows of modules share one line, drawn with half blocks, so the
 * modules come out square. Every line sets its own colours (black on white) and resets them at the end,
 * so a dark or a light terminal theme makes no difference to whether a phone can read it.
 */
export function renderQr(matrix: QrMatrix): string {
  const size = matrix.length
  const dark = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < size && y < size && matrix[y]![x]!
  const lines: string[] = []
  for (let y = -QUIET_ZONE; y < size + QUIET_ZONE; y += 2) {
    let line = PAPER
    for (let x = -QUIET_ZONE; x < size + QUIET_ZONE; x++) {
      const top = dark(x, y)
      const bottom = dark(x, y + 1)
      line += top ? (bottom ? '█' : '▀') : bottom ? '▄' : ' '
    }
    lines.push(line + RESET)
  }
  return lines.join('\n')
}
