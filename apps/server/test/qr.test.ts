import { describe, expect, it } from 'vitest'
import { encodeQr, renderQr } from '../src/system/qr'

const text = (matrix: readonly (readonly boolean[])[]): string[] => matrix.map((row) => row.map((cell) => (cell ? '#' : '.')).join(''))

// Version 3 at level M. This exact code was read back by a phone-camera QR reader (macOS's CIDetector)
// as the address above it, so a change to these rows is a change to what a phone sees: do not "update"
// them to make the test pass without scanning the new code.
const ADDRESS = 'https://openhammy.tail1234.ts.net'
const ADDRESS_ROWS = [
  '#######...#.#..##..#..#######',
  '#.....#..##.#.....#...#.....#',
  '#.###.#.##..#.#.#...#.#.###.#',
  '#.###.#.###.#...####..#.###.#',
  '#.###.#.####.###...##.#.###.#',
  '#.....#.####.######.#.#.....#',
  '#######.#.#.#.#.#.#.#.#######',
  '........#.####.#..#..........',
  '#.#####..##.#.##.###..#####..',
  '...#......###..##..######...#',
  '......##.##......##.###......',
  '.#.#.#.#.#..#.#.#....#.#.#.#.',
  '..#..##..#.#.....##......##..',
  '..#.##.#...#####...######...#',
  '...#.####...####.....#.####..',
  '##..#..#..#..#.##.#.#..##..#.',
  '####.##.#...#.#####.#....##..',
  '##.###...#.##...#########.#.#',
  '#.###.#.#####..###....#.#.#..',
  '#...#...##.##.###.###...#..#.',
  '#.##..####.#...#.#.######.###',
  '........##.####.#...#...#####',
  '#######....#.###...##.#.###..',
  '#.....#.###..#..#.#.#...#....',
  '#.###.#.#...#.#..#..#####.##.',
  '#.###.#.##......#..#...#.####',
  '#.###.#.#.##..##.##.########.',
  '#.....#..#...##.#..##.##.#.#.',
  '#######.#...##...###...#..#..',
]

describe('encodeQr', () => {
  it('draws the address of a household server as a version 3 code, the same every time', () => {
    expect(text(encodeQr(ADDRESS))).toEqual(ADDRESS_ROWS)
    expect(text(encodeQr(ADDRESS))).toEqual(text(encodeQr(ADDRESS)))
  })

  it('picks the smallest version that holds the bytes, up to 213 of them (version 10, level M)', () => {
    const size = (bytes: number): number => encodeQr('a'.repeat(bytes)).length
    expect(size(1)).toBe(21) // version 1 holds 14
    expect(size(14)).toBe(21)
    expect(size(15)).toBe(25) // version 2 holds 26
    expect(size(26)).toBe(25)
    expect(size(27)).toBe(29) // version 3 holds 42
    expect(size(106)).toBe(41) // version 6
    expect(size(107)).toBe(45) // version 7 holds 122
    expect(size(180)).toBe(53) // version 9
    expect(size(181)).toBe(57) // version 10 holds 213
    expect(size(213)).toBe(57)
  })

  it('refuses text that no version up to 10 holds, in a sentence', () => {
    expect(() => encodeQr('a'.repeat(214))).toThrow('That address is too long for a QR code.')
  })

  it('counts bytes, not characters', () => {
    // 14 characters, but 28 bytes in UTF-8: past the 26 that version 2 holds, so version 3.
    expect(encodeQr('é'.repeat(14)).length).toBe(29)
  })

  it('has the three finder patterns, the timing lines and the dark module in every version', () => {
    for (const length of [5, 20, 40, 60, 80, 100, 120, 150, 190, 213]) {
      const matrix = encodeQr('x'.repeat(length))
      const size = matrix.length
      const finder = ['#######', '#.....#', '#.###.#', '#.###.#', '#.###.#', '#.....#', '#######']
      for (const [left, top] of [[0, 0], [size - 7, 0], [0, size - 7]] as const) {
        expect(text(matrix).slice(top, top + 7).map((row) => row.slice(left, left + 7))).toEqual(finder)
      }
      for (let index = 8; index < size - 8; index++) {
        expect(matrix[6]![index]).toBe(index % 2 === 0)
        expect(matrix[index]![6]).toBe(index % 2 === 0)
      }
      expect(matrix[size - 8]![8]).toBe(true)
    }
  })

  it('writes a format word that is a valid BCH code and names level M, in both of its places', () => {
    const matrix = encodeQr(ADDRESS)
    const size = matrix.length
    const first: boolean[] = []
    for (let index = 0; index <= 5; index++) first.push(matrix[index]![8]!)
    first.push(matrix[7]![8]!, matrix[8]![8]!, matrix[8]![7]!)
    for (let index = 9; index < 15; index++) first.push(matrix[8]![14 - index]!)
    const second: boolean[] = []
    for (let index = 0; index < 8; index++) second.push(matrix[8]![size - 1 - index]!)
    for (let index = 8; index < 15; index++) second.push(matrix[size - 15 + index]![8]!)
    const word = (bits: boolean[]): number => bits.reduce((sum, bit, index) => sum + (bit ? 1 << index : 0), 0)
    expect(word(second)).toBe(word(first))
    const data = word(first) ^ 0x5412
    // The 15-bit word is 5 data bits followed by a 10-bit remainder: dividing it by the generator leaves nothing.
    let rest = data
    for (let bit = 14; bit >= 10; bit--) if (((rest >>> bit) & 1) !== 0) rest ^= 0x537 << (bit - 10)
    expect(rest).toBe(0)
    expect(data >>> 13).toBe(0) // level M is 00
  })
})

describe('renderQr', () => {
  it('draws two rows of modules per line, black on white, with a quiet zone of four modules', () => {
    const lines = renderQr(encodeQr(ADDRESS)).split('\n')
    // 29 modules + 4 + 4 = 37 rows, two to a line.
    expect(lines).toHaveLength(19)
    const plain = lines.map((line) => line.replace('\u001b[30;107m', '').replace('\u001b[0m', ''))
    for (const line of lines) {
      expect(line.startsWith('\u001b[30;107m')).toBe(true)
      expect(line.endsWith('\u001b[0m')).toBe(true)
    }
    for (const line of plain) expect([...line]).toHaveLength(37)
    // The quiet zone: two lines of nothing on top, and four columns of nothing on the left.
    expect(plain[0]).toBe(' '.repeat(37))
    expect(plain[1]).toBe(' '.repeat(37))
    expect(plain[2]!.startsWith('    ')).toBe(true)
  })

  it('maps a pair of modules to the half block that has dark where they are dark', () => {
    // Two modules wide, two tall: dark top-left, dark bottom-right.
    const lines = renderQr([[true, false], [false, true]]).split('\n')
    const plain = lines.map((line) => line.replace('\u001b[30;107m', '').replace('\u001b[0m', ''))
    // 2 + 4 + 4 = 10 rows: five lines. The code sits on rows 4 and 5, which is line 3 (index 2), columns 4 and 5.
    expect(plain).toHaveLength(5)
    expect(plain[2]!.slice(4, 6)).toBe('▀▄')
    expect(plain[2]!.slice(0, 4)).toBe('    ')
    expect(plain[2]!.slice(6)).toBe('    ')
  })

  it('uses a full block where both modules are dark and a space where neither is', () => {
    const plain = renderQr([[true, false], [true, false]]).split('\n').map((line) => line.replace('\u001b[30;107m', '').replace('\u001b[0m', ''))
    expect(plain[2]!.slice(4, 6)).toBe('█ ')
  })
})
