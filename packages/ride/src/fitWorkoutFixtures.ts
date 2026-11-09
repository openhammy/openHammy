// Test support: builds FIT workout files byte by byte, independently of `fitWorkoutImport.ts` and of
// `FitWriter` (it has its own bit-at-a-time CRC), so the importer is checked against the format and not
// against itself. Ported from the helpers at the top of the Swift suite FITWorkoutImportTests.
import { FitWorkoutImport, type FitImportError, type ImportedWorkout } from './fitWorkoutImport'

/** Bit-at-a-time CRC-16/ARC, a different algorithm from the encoder's nibble table. */
export function referenceCrc(bytes: readonly number[]): number {
  let crc = 0
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) === 1 ? (crc >> 1) ^ 0xa001 : crc >> 1
  }
  return crc
}

export const le = (value: number, size: number): number[] => Array.from({ length: size }, (_, index) => Math.floor(value / 2 ** (8 * index)) % 256)
export const be = (value: number, size: number): number[] => le(value, size).reverse()

export interface FitFieldSpec {
  readonly number: number
  readonly size: number
  readonly type: number
}

const field = (number: number, size: number, type: number): FitFieldSpec => ({ number, size, type })

export class FitBytes {
  records: number[] = []

  define(local: number, global: number, fields: readonly FitFieldSpec[], options: { bigEndian?: boolean; developer?: readonly (readonly [number, number])[] } = {}): void {
    const developer = options.developer ?? []
    const bigEndian = options.bigEndian ?? false
    this.records.push(0x40 | (developer.length === 0 ? 0 : 0x20) | local)
    this.records.push(0, bigEndian ? 1 : 0)
    this.records.push(...(bigEndian ? be(global, 2) : le(global, 2)))
    this.records.push(fields.length)
    for (const entry of fields) this.records.push(entry.number, entry.size, entry.type)
    if (developer.length > 0) {
      this.records.push(developer.length)
      for (const [number, size] of developer) this.records.push(number, size, 0)
    }
  }

  data(local: number, bytes: readonly number[]): void {
    this.records.push(local, ...bytes)
  }

  file(options: { headerCRC?: boolean; headerSize?: 12 | 14 } = {}): Uint8Array {
    const headerSize = options.headerSize ?? 14
    const header = [headerSize, 0x20, ...le(2_100, 2), ...le(this.records.length, 4), ...new TextEncoder().encode('.FIT')]
    if (headerSize === 14) header.push(...le(options.headerCRC === false ? 0 : referenceCrc(header), 2))
    const body = [...header, ...this.records]
    return Uint8Array.from([...body, ...le(referenceCrc(body), 2)])
  }
}

/** One `workout_step` as the file stores it. A null field is written as the FIT "invalid" value. */
export interface StepSpec {
  name: string | null
  duration: number | null
  durationValue: number | null
  target: number | null
  targetValue: number | null
  low: number | null
  high: number | null
  intensity: number | null
  secondary: number | null
  secondaryValue: number | null
  secondaryLow: number | null
  secondaryHigh: number | null
}

/** A step: a time of 60 s and a power target with nothing in it, unless said otherwise. */
export function stepSpec(overrides: Partial<StepSpec> = {}): StepSpec {
  return {
    name: null,
    duration: 0,
    durationValue: 60_000,
    target: 4,
    targetValue: null,
    low: null,
    high: null,
    intensity: null,
    secondary: null,
    secondaryValue: null,
    secondaryLow: null,
    secondaryHigh: null,
    ...overrides,
  }
}

export function time(
  seconds: number,
  options: { low?: number; high?: number; zone?: number; name?: string; intensity?: number } = {},
): StepSpec {
  return stepSpec({
    name: options.name ?? null,
    durationValue: Math.trunc(seconds * 1000),
    targetValue: options.zone ?? 0,
    low: options.low ?? null,
    high: options.high ?? null,
    intensity: options.intensity ?? null,
  })
}

export const repeating = (from: number, times: number): StepSpec => stepSpec({ duration: 6, durationValue: from, target: null, targetValue: times })

/** Fixed-width layout so every step is one definition: message_index, name, duration type and value, target type and value, custom low and high, intensity, secondary target (type, value, low, high). */
export const stepFields: readonly FitFieldSpec[] = [
  field(254, 2, 0x84),
  field(0, 16, 0x07),
  field(1, 1, 0x00),
  field(2, 4, 0x86),
  field(3, 1, 0x00),
  field(4, 4, 0x86),
  field(5, 4, 0x86),
  field(6, 4, 0x86),
  field(7, 1, 0x00),
  field(19, 1, 0x00),
  field(20, 4, 0x86),
  field(21, 4, 0x86),
  field(22, 4, 0x86),
]

const u8 = (value: number | null): number[] => [value ?? 0xff]
const u32 = (value: number | null): number[] => le(value ?? 0xffff_ffff, 4)

export function textBytes(value: string | null, size: number): number[] {
  const bytes = [...new TextEncoder().encode(value ?? '')].slice(0, size - 1)
  return [...bytes, ...Array.from({ length: size - bytes.length }, () => 0)]
}

export function stepData(step: StepSpec, index: number): number[] {
  return [
    ...le(index, 2),
    ...textBytes(step.name, 16),
    ...u8(step.duration),
    ...u32(step.durationValue),
    ...u8(step.target),
    ...u32(step.targetValue),
    ...u32(step.low),
    ...u32(step.high),
    ...u8(step.intensity),
    ...u8(step.secondary),
    ...u32(step.secondaryValue),
    ...u32(step.secondaryLow),
    ...u32(step.secondaryHigh),
  ]
}

export function fileID(bytes: FitBytes, type: number): void {
  // type (enum), manufacturer (u16), serial number (u32z), time created (u32)
  bytes.define(0, 0, [field(0, 1, 0x00), field(1, 2, 0x84), field(3, 4, 0x8c), field(4, 4, 0x86)])
  bytes.data(0, [type, ...le(255, 2), ...le(1_234, 4), ...le(1_100_000_000, 4)])
}

/** A workout file. `sport` 2 is cycling; `fileType` 5 is a workout. */
export function workoutFile(
  steps: readonly StepSpec[],
  options: { name?: string | null; sport?: number | null; fileType?: number; headerCRC?: boolean } = {},
): Uint8Array {
  const name = options.name === undefined ? 'Test workout' : options.name
  const sport = options.sport === undefined ? 2 : options.sport
  const bytes = new FitBytes()
  fileID(bytes, options.fileType ?? 5)
  // workout: sport (enum), valid steps (u16), name (string)
  bytes.define(1, 26, [field(4, 1, 0x00), field(6, 2, 0x84), field(8, 16, 0x07)])
  bytes.data(1, [...u8(sport), ...le(steps.length, 2), ...textBytes(name, 16)])
  bytes.define(2, 27, stepFields)
  steps.forEach((step, index) => bytes.data(2, stepData(step, index)))
  return bytes.file(options.headerCRC === undefined ? {} : { headerCRC: options.headerCRC })
}

/** Reads the file, failing the test when it is refused. */
export function imported(data: Uint8Array, ftp: number | null = 250): ImportedWorkout {
  const result = FitWorkoutImport.decode(data, ftp)
  if (!result.ok) throw new Error(`refused: ${result.error.kind}`)
  return result.workout
}

export const importedSteps = (data: Uint8Array, ftp: number | null = 250): ImportedWorkout['steps'] => imported(data, ftp).steps

/** The reason a file is refused, or null when it is read. */
export function refusal(data: Uint8Array, ftp: number | null = 250): FitImportError | null {
  const result = FitWorkoutImport.decode(data, ftp)
  return result.ok ? null : result.error
}

/** Warm-up, 2 × (4 min hard, 2 min easy), cool-down: the golden "intervals" file. */
export function intervalsFile(): Uint8Array {
  return workoutFile(
    [
      time(600, { low: 50, high: 60, name: 'Warm up', intensity: 2 }),
      time(240, { low: 100, high: 110, name: 'Hard' }),
      time(120, { low: 50, high: 50, name: 'Easy', intensity: 4 }),
      repeating(1, 2),
      time(300, { low: 40, high: 50, name: 'Cool down', intensity: 3 }),
    ],
    { name: 'Two hard' },
  )
}

/** Three levels of repeats around one step: 2 × (3 × (2 × ride), rest). */
export function nestedFile(): Uint8Array {
  return workoutFile(
    [time(30, { low: 90, high: 90 }), repeating(0, 2), time(60, { low: 50, high: 50 }), repeating(0, 3), time(120, { low: 40, high: 40 }), repeating(0, 2)],
    { name: 'Nested' },
  )
}

/** A recorded ride: file_id type 4 with a record message and no workout steps. */
export function activityFile(): Uint8Array {
  const bytes = new FitBytes()
  fileID(bytes, 4)
  bytes.define(1, 20, [field(253, 4, 0x86), field(7, 2, 0x84)])
  for (let second = 0; second < 5; second += 1) bytes.data(1, [...le(1_100_000_000 + second, 4), ...le(200, 2)])
  return bytes.file()
}

export { field as fitField }
