// Tests for the FIT workout encoder (`fitWorkout.ts`), which has no Swift counterpart. The file is
// read three ways: by a second, deliberately simple reader of the binary format (below, with its own
// CRC), by the ported importer (every curated and test workout makes the round trip, and a workout of
// whole-percent steps comes back exactly), and, in CI, by three independent third-party decoders
// (`fitRoundTrip.test.ts` writes the files, `fit-roundtrip/verify_fit.py` reads them).
import {
  type Catalog,
  type LibraryWorkout,
  type Step,
  flatten,
  makeWorkout,
  parseCatalog,
  parseWorkout,
  ramp,
  repeat,
  steady,
} from '@openhammy/domain'
import catalogFile from '@openhammy/catalog/catalog.json'
import { describe, expect, it } from 'vitest'
import { referenceCrc } from './fitWorkoutFixtures'
import { FitWorkoutFailure, encodeFitWorkout, fitWorkoutFailureText, fitWorkoutFileName } from './fitWorkout'
import { FitWorkoutImport, type ImportedWorkout } from './fitWorkoutImport'

const catalog: Catalog = parseCatalog(catalogFile)
const created = new Date('2025-01-01T00:00:00Z')

/** A second reader of the FIT binary format: header, definition and data messages, both CRCs. */
class FitFile {
  readonly header: number[]
  readonly headerCRC: number
  readonly computedHeaderCRC: number
  readonly crc: number
  readonly computedCRC: number
  readonly dataSize: number
  readonly messages: { global: number; fields: Map<number, number[]> }[] = []
  readonly layouts: { local: number; global: number; fields: number[] }[] = []

  constructor(data: Uint8Array) {
    const bytes = [...data]
    this.header = bytes.slice(0, 14)
    this.dataSize = (bytes[4] as number) | ((bytes[5] as number) << 8) | ((bytes[6] as number) << 16) | ((bytes[7] as number) << 24)
    this.headerCRC = (bytes[12] as number) | ((bytes[13] as number) << 8)
    this.computedHeaderCRC = referenceCrc(bytes.slice(0, 12))
    this.crc = (bytes[bytes.length - 2] as number) | ((bytes[bytes.length - 1] as number) << 8)
    this.computedCRC = referenceCrc(bytes.slice(0, bytes.length - 2))
    const slots = new Map<number, { global: number; fields: { number: number; size: number }[] }>()
    let offset = 14
    while (offset < 14 + this.dataSize) {
      const recordHeader = bytes[offset] as number
      offset += 1
      const local = recordHeader & 0x0f
      if ((recordHeader & 0x40) !== 0) {
        offset += 2 // reserved, architecture (little-endian is asserted below)
        const global = (bytes[offset] as number) | ((bytes[offset + 1] as number) << 8)
        const count = bytes[offset + 2] as number
        offset += 3
        const fields: { number: number; size: number }[] = []
        for (let index = 0; index < count; index += 1) {
          fields.push({ number: bytes[offset] as number, size: bytes[offset + 1] as number })
          offset += 3
        }
        slots.set(local, { global, fields })
        this.layouts.push({ local, global, fields: fields.map((entry) => entry.number) })
      } else {
        const definition = slots.get(local)
        if (definition === undefined) throw new Error(`No definition for local type ${local}`)
        const fields = new Map<number, number[]>()
        for (const { number, size } of definition.fields) {
          fields.set(number, bytes.slice(offset, offset + size))
          offset += size
        }
        this.messages.push({ global: definition.global, fields })
      }
    }
    expect(offset).toBe(14 + this.dataSize)
  }

  of(global: number): Message[] {
    return this.messages.filter((message) => message.global === global).map((message) => new Message(message.fields))
  }
}

class Message {
  constructor(readonly fields: Map<number, number[]>) {}

  uint(number: number): number | undefined {
    return this.fields.get(number)?.reduce((total, byte, index) => total + byte * 2 ** (8 * index), 0)
  }

  string(number: number): string | undefined {
    const bytes = this.fields.get(number)
    if (bytes === undefined) return undefined
    const end = bytes.indexOf(0)
    return new TextDecoder().decode(Uint8Array.from(end < 0 ? bytes : bytes.slice(0, end)))
  }

  has(number: number): boolean {
    return this.fields.has(number)
  }
}

function encode(steps: readonly Step[], name = 'Test', options: { mode?: 'relative' | 'absolute'; tolerance?: number } = {}): Uint8Array {
  return encodeFitWorkout({ id: 'test', name, document: makeWorkout(steps, options.mode ?? 'relative', options.tolerance ?? 0.05) }, { createdAt: created })
}

function decoded(data: Uint8Array, ftp: number | null = 250): ImportedWorkout {
  const result = FitWorkoutImport.decode(data, ftp)
  if (!result.ok) throw new Error(`refused: ${result.error.kind}`)
  return result.workout
}

/** The steps a workout is ridden as: repeats played out and each ramp cut into one-minute steps at the mean of its part, as `{ seconds, target }`. Worked out here from the flattened document, not from the encoder. */
function ridden(workout: LibraryWorkout): { seconds: number; target: number }[] {
  return flatten(workout.document).steps.flatMap((step) => {
    if (step.target.kind === 'steady') return [{ seconds: step.seconds, target: step.target.value }]
    const { from, to } = step.target
    const count = Math.ceil(step.seconds / 60)
    return Array.from({ length: count }, (_, index) => {
      const start = index * 60
      const end = Math.min(step.seconds, start + 60)
      return { seconds: end - start, target: from + ((to - from) * ((start + end) / 2 / step.seconds)) }
    })
  })
}

/** The steps with every target rounded to nine places, so a last-bit difference does not count. */
function withoutNoise(steps: readonly Step[]): Step[] {
  return steps.map((step): Step => {
    if (step.type === 'repeat') return { ...step, steps: withoutNoise(step.steps) }
    if (step.type === 'steady') return { ...step, target: Number(step.target.toFixed(9)) }
    return { ...step, from: Number(step.from.toFixed(9)), to: Number(step.to.toFixed(9)) }
  })
}

const everyCuratedAndTestWorkout: LibraryWorkout[] = [...catalog.library, ...catalog.collections.flatMap((collection) => [collection.startTest.workout, ...collection.weeks.flatMap((week) => week.workouts.map((entry) => entry.workout))])]

describe('FitWorkoutEncoder', () => {
  // MARK: Byte level

  it('writesOnlyFileIDWorkoutAndWorkoutStepsInThatOrderWithValidChecksums', () => {
    const bytes = encode([steady(300, 0.5), ramp(120, 0.5, 1), repeat(2, [steady(60, 1.1), steady(30, 0.5)])], 'Mixed')
    const file = new FitFile(bytes)
    expect(file.header[0]).toBe(14)
    expect(file.header[1]).toBe(0x20)
    expect(String.fromCharCode(...file.header.slice(8, 12))).toBe('.FIT')
    expect(file.headerCRC).toBe(file.computedHeaderCRC)
    expect(file.crc).toBe(file.computedCRC)
    expect(file.dataSize).toBe(bytes.length - 14 - 2)
    expect(file.layouts.every((layout) => [0, 26, 27].includes(layout.global))).toBe(true)
    const order = file.messages.map((message) => message.global)
    expect(order[0]).toBe(0)
    expect(order[1]).toBe(26)
    expect(order.slice(2).every((global) => global === 27)).toBe(true)
    // 1 steady + 2 ramp slices + 2 steady + 1 repeat step.
    expect(order.slice(2)).toHaveLength(6)
    expect(file.of(26)[0]!.uint(6)).toBe(6)
  })

  it('theFileIDIsAWorkoutFileAndTheWorkoutIsIndoorCycling', () => {
    const file = new FitFile(encode([steady(60, 1)], 'Name here'))
    const id = file.of(0)[0]!
    expect(id.uint(0)).toBe(5)
    expect(id.uint(1)).toBe(255)
    expect(id.string(8)).toBe('openHammy')
    expect(id.uint(4)).toBe(Math.floor(created.getTime() / 1000) - 631_065_600)
    const workout = file.of(26)[0]!
    expect(workout.uint(4)).toBe(2)
    expect(workout.uint(11)).toBe(6)
    expect(workout.string(8)).toBe('Name here')
  })

  it('theSameWorkoutAtTheSameTimeIsTheSameBytes', () => {
    expect([...encode([steady(60, 1), ramp(90, 0.5, 0.9)])]).toEqual([...encode([steady(60, 1), ramp(90, 0.5, 0.9)])])
  })

  it('aSteadyStepIsATimeStepWithAPowerBandAroundItsTargetInPercentOfFTP', () => {
    const file = new FitFile(encode([steady(300, 0.9)]))
    const step = file.of(27)[0]!
    expect(step.uint(254)).toBe(0)
    expect(step.uint(1)).toBe(0) // time
    expect(step.uint(2)).toBe(300_000)
    expect(step.uint(3)).toBe(4) // power
    expect(step.uint(4)).toBe(0) // the custom range
    // 90% with the workout's 5% tolerance: 4.5 percentage points, 5 when rounded.
    expect(step.uint(5)).toBe(85)
    expect(step.uint(6)).toBe(95)
    expect(step.has(0)).toBe(false) // no name
    expect(step.has(19)).toBe(false) // no cadence
  })

  it('aFreeRideBlockIsATimeStepWithAnOpenTargetAndNoPowerBand', () => {
    const file = new FitFile(encode([steady(300, 0.9), steady(600, 0.9, { free: true })]))
    const [ordinary, free] = file.of(27)
    expect(ordinary!.uint(3)).toBe(4) // power
    expect(free!.uint(1)).toBe(0) // time
    expect(free!.uint(2)).toBe(600_000)
    expect(free!.uint(3)).toBe(2) // open
    expect(free!.has(5)).toBe(false)
    expect(free!.has(6)).toBe(false)
  })

  it('theBandFollowsTheWorkoutsToleranceAndStaysInsideTheCustomValueRange', () => {
    const tight = new FitFile(encode([steady(60, 1)], 'T', { tolerance: 0 })).of(27)[0]!
    expect([tight.uint(5), tight.uint(6)]).toEqual([100, 100])
    const wide = new FitFile(encode([steady(60, 1)], 'T', { tolerance: 0.2 })).of(27)[0]!
    expect([wide.uint(5), wide.uint(6)]).toEqual([80, 120])
    const low = new FitFile(encode([steady(60, 0.04)], 'T', { tolerance: 3 })).of(27)[0]!
    expect([low.uint(5), low.uint(6)]).toEqual([0, 8])
    const high = new FitFile(encode([steady(60, 9.99)], 'T', { tolerance: 3 })).of(27)[0]!
    expect(high.uint(6)).toBe(1_000)
    expect(high.uint(5)).toBe(998)
  })

  it('aHalfPercentTargetIsAOnePercentBandSoItsMiddleIsExact', () => {
    const step = new FitFile(encode([steady(60, 0.825)], 'T', { tolerance: 0 })).of(27)[0]!
    expect([step.uint(5), step.uint(6)]).toEqual([82, 83])
  })

  it('aFixedWattsWorkoutWritesWattsPlusOneThousand', () => {
    const step = new FitFile(encode([steady(60, 200)], 'T', { mode: 'absolute', tolerance: 0.05 })).of(27)[0]!
    expect([step.uint(5), step.uint(6)]).toEqual([1_190, 1_210])
    const small = new FitFile(encode([steady(60, 3)], 'T', { mode: 'absolute', tolerance: 0.5 })).of(27)[0]!
    // Never down to 1000, which would read as 100%.
    expect(small.uint(5)).toBeGreaterThan(1_000)
    expect(small.uint(6)).toBeGreaterThan(1_000)
  })

  it('aNameAndACadenceAreWrittenAsTheStepsNameAndASecondaryCadenceTarget', () => {
    const file = new FitFile(encode([steady(60, 1, { name: 'Spin', cadence: 90 }), steady(60, 1, { cadence: { min: 85, max: 95 } })]))
    const [single, range] = file.of(27)
    expect(single!.string(0)).toBe('Spin')
    expect([single!.uint(19), single!.uint(20), single!.uint(21), single!.uint(22)]).toEqual([3, 0, 90, 90])
    expect([range!.uint(19), range!.uint(21), range!.uint(22)]).toEqual([3, 85, 95])
    expect(range!.has(0)).toBe(false)
  })

  it('aRampIsSentAsOneMinuteStepsAtTheMeanOfEachPart', () => {
    // 10:00 from 50% to 70%: ten steps, the first at the middle of its minute, 51%, and the last at 69%.
    const file = new FitFile(encode([ramp(600, 0.5, 0.7)], 'T', { tolerance: 0 }))
    const steps = file.of(27)
    expect(steps).toHaveLength(10)
    expect(steps.every((step) => step.uint(2) === 60_000)).toBe(true)
    expect(steps.map((step) => (step.uint(5)! + step.uint(6)!) / 2)).toEqual([51, 53, 55, 57, 59, 61, 63, 65, 67, 69])
    // A part minute at the end is shorter; a falling ramp falls.
    const falling = new FitFile(encode([ramp(150, 0.8, 0.4)], 'T', { tolerance: 0 })).of(27)
    expect(falling.map((step) => step.uint(2))).toEqual([60_000, 60_000, 30_000])
    expect(falling.map((step) => (step.uint(5)! + step.uint(6)!) / 2)).toEqual([72, 56, 44])
  })

  it('aRepeatIsAStepThatRepeatsFromItsFirstStepAndNestsInOrder', () => {
    const file = new FitFile(encode([steady(30, 0.9), repeat(2, [repeat(3, [steady(10, 1), steady(10, 0.5)]), steady(60, 0.4)])]))
    const steps = file.of(27)
    // 0: steady, 1-2: inner steps, 3: inner repeat (from 1, 3 times), 4: steady, 5: outer repeat (from 1, 2 times).
    expect(steps.map((step) => step.uint(254))).toEqual([0, 1, 2, 3, 4, 5])
    const inner = steps[3]!
    expect([inner.uint(1), inner.uint(2), inner.uint(4)]).toEqual([6, 1, 3])
    const outer = steps[5]!
    expect([outer.uint(1), outer.uint(2), outer.uint(4)]).toEqual([6, 1, 2])
    expect(inner.has(3)).toBe(false)
  })

  it('intensitiesFollowWhereAStepSitsAndHowHardItIs', () => {
    const steps = new FitFile(encode([steady(300, 0.5), steady(300, 1), steady(300, 0.5), ramp(300, 0.75, 0.4)])).of(27)
    expect(steps.map((step) => step.uint(7))).toEqual([2, 0, 4, 3, 3, 3, 3, 3])
    const absolute = encodeFitWorkout({ id: 'a', name: 'A', document: makeWorkout([steady(60, 100), steady(60, 250)], 'absolute') }, { createdAt: created, ftpWatts: 250 })
    expect(new FitFile(absolute).of(27).map((step) => step.uint(7))).toEqual([2, 0])
    const unknown = encodeFitWorkout({ id: 'a', name: 'A', document: makeWorkout([steady(60, 100), steady(60, 250)], 'absolute') }, { createdAt: created })
    expect(new FitFile(unknown).of(27).map((step) => step.uint(7))).toEqual([0, 0])
  })

  it('theNameIsCutAtACharacterBoundary', () => {
    const long = 'é'.repeat(100)
    const name = new FitFile(encode([steady(60, 1)], long)).of(26)[0]!.string(8)!
    expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(63)
    expect(name).toBe('é'.repeat(31))
  })

  // MARK: Refusals

  it('aWorkoutThatCannotBeRiddenOrWrittenIsRefusedWithASentence', () => {
    const kind = (run: () => unknown): string | undefined => {
      try {
        run()
      } catch (error) {
        if (error instanceof FitWorkoutFailure) return error.kind
        throw error
      }
      return undefined
    }
    expect(kind(() => encode([]))).toBe('invalidWorkout')
    expect(kind(() => encode([steady(0, 1)]))).toBe('invalidWorkout')
    expect(kind(() => encode([steady(60, 11)]))).toBe('invalidWorkout')
    expect(kind(() => encode([steady(60, 0.5), repeat(51, [steady(60, 1)])]))).toBe('repeatCountOutOfRange')
    const deep = (depth: number): Step => (depth === 0 ? steady(30, 1) : repeat(2, [deep(depth - 1)]))
    expect(kind(() => encode([deep(8)]))).toBeUndefined()
    expect(kind(() => encode([deep(9)]))).toBe('nestedTooDeep')
    // 50 × 50 × 4 = 10,000 steps is allowed, one more is not.
    expect(kind(() => encode([repeat(50, [repeat(50, [repeat(4, [steady(1, 1)])])])]))).toBeUndefined()
    expect(kind(() => encode([repeat(50, [repeat(50, [repeat(4, [steady(1, 1)]), steady(1, 1)])])]))).toBe('tooLong')
    // A ramp of a day is 1,440 one-minute steps, and 50 of them is too many.
    expect(kind(() => encode([repeat(50, [ramp(86_400, 0.5, 1)])]))).toBe('tooLong')
    expect(fitWorkoutFailureText('tooLong')).toContain('10,000')
  })

  it('aFileNameIsTheWorkoutNameCutToLettersAndDigits', () => {
    expect(fitWorkoutFileName('3×12 Sweet Spot')).toBe('3-12-Sweet-Spot.fit')
    expect(fitWorkoutFileName('  ')).toBe('Workout.fit')
    expect(fitWorkoutFileName('Über/lang')).toBe('Über-lang.fit')
    expect(fitWorkoutFileName('a'.repeat(80))).toBe(`${'a'.repeat(60)}.fit`)
  })

  // MARK: Round trip through the importer

  it('aWorkoutOfWholePercentStepsComesBackExactlyThroughTheImporter', () => {
    const steps: Step[] = [
      steady(600, 0.55, { name: 'Warm up' }),
      repeat(3, [repeat(2, [steady(30, 1.2), steady(30, 0.5, { cadence: 100 })]), steady(240, 0.9, { cadence: { min: 85, max: 95 } })]),
      steady(300, 0.45, { name: 'Cool down' }),
    ]
    const result = decoded(encode(steps, 'Round trip'), null)
    expect(result.name).toBe('Round trip')
    // The importer divides whole percents by 100 and averages the band, so a figure can differ in its last bit.
    expect(withoutNoise(result.steps)).toEqual(withoutNoise(steps))
    expect(result.notes).toEqual([])
  })

  it('everyCuratedAndTestWorkoutMakesTheRoundTripThroughTheImporter', () => {
    expect(everyCuratedAndTestWorkout.length).toBeGreaterThan(100)
    const ftp = 250
    let rampsSeen = 0
    for (const workout of everyCuratedAndTestWorkout) {
      const relative = workout.document.structure.targetMode === 'relative'
      const bytes = encodeFitWorkout(workout, { createdAt: created })
      const file = new FitFile(bytes)
      expect(file.crc, workout.id).toBe(file.computedCRC)
      const result = decoded(bytes, ftp)
      expect(result.name, workout.id).toBe(workout.name)

      // Same minutes, same targets to the half unit the file writes, in the same order.
      const expected = ridden(workout)
      const flat = flatten(makeWorkout(result.steps))
      expect(flat.steps, workout.id).toHaveLength(expected.length)
      // Half a percent of FTP is the resolution of a relative target; half a watt that of a fixed one.
      const resolution = relative ? 0.0025 : 0.25 / ftp
      flat.steps.forEach((step, index) => {
        const want = expected[index]!
        expect(step.target.kind).toBe('steady')
        expect(step.seconds, `${workout.id} step ${index}`).toBe(want.seconds)
        const got = (step.target as { value: number }).value
        // The editor's range is 20% to 300% of FTP; the importer moves a step outside it (the open-ended test climbs to 400%).
        const wanted = Math.min(3, Math.max(0.2, relative ? want.target : want.target / ftp))
        expect(Math.abs(got - wanted), `${workout.id} step ${index}: ${got} vs ${wanted}`).toBeLessThanOrEqual(resolution + 1e-9)
      })
      expect(flat.totalSeconds, workout.id).toBe(flatten(workout.document).totalSeconds)
      // A relative file needs no FTP; the only change it can bring is a step moved to the editor's range. A fixed-watts one is read at the FTP it is given.
      const kinds = result.notes.map((note) => note.kind)
      expect(kinds.filter((kind) => kind !== 'adjustedToLimits'), workout.id).toEqual(relative ? [] : ['wattsConverted'])
      if (flatten(workout.document).steps.some((step) => step.target.kind === 'ramp')) rampsSeen += 1
      if (relative) expect(decoded(bytes, null).steps, workout.id).toEqual(result.steps)
    }
    expect(rampsSeen).toBeGreaterThan(50)
  })

  it('theStructureOfARepeatSurvivesTheRoundTripForEveryCuratedWorkout', () => {
    // Where a workout has no ramp, the importer gives back the workout's own steps with whole-percent figures unchanged.
    let compared = 0
    for (const workout of everyCuratedAndTestWorkout) {
      const steps = workout.document.structure.steps
      const hasRamp = (list: readonly Step[]): boolean => list.some((step) => step.type === 'ramp' || (step.type === 'repeat' && hasRamp(step.steps)))
      if (hasRamp(steps) || workout.document.structure.targetMode !== 'relative') continue
      const result = decoded(encodeFitWorkout(workout, { createdAt: created }), null)
      const shape = (list: readonly Step[]): unknown[] => list.map((step) => (step.type === 'repeat' ? { times: step.times, steps: shape(step.steps) } : { seconds: step.type === 'steady' ? step.seconds : 0 }))
      expect(shape(result.steps), workout.id).toEqual(shape(steps))
      compared += 1
    }
    expect(compared).toBeGreaterThan(0)
  })

  it('aWorkoutParsedFromJSONExportsLikeTheOneBuiltInCode', () => {
    const document = parseWorkout({ schemaVersion: 1, structure: { targetMode: 'relative', tolerance: 0.05, steps: [{ type: 'steady', seconds: 60, target: 1 }] } })
    expect([...encodeFitWorkout({ id: 'test', name: 'Test', document }, { createdAt: created })]).toEqual([...encode([steady(60, 1)])])
  })
})
