// Ported one to one from the Swift suite FITWorkoutImportTests: each case keeps its Swift name, its
// fixture file and its figures. Differences, all of wording: a message that named the app says
// openHammy; a `Step` is the domain's plain object; the golden files are read with `readFileSync`
// from `fixtures/fit-workouts` (copies of the Swift ones, byte for byte).
import { readFileSync } from 'node:fs'
import { type Cadence, type Step, flatten, makeWorkout, repeat, steady } from '@openhammy/domain'
import { describe, expect, it } from 'vitest'
import { FitWorkoutImport, fitImportChangeText, fitImportErrorText } from './fitWorkoutImport'
import {
  FitBytes,
  activityFile,
  be,
  fileID,
  fitField,
  imported,
  importedSteps,
  intervalsFile,
  le,
  nestedFile,
  refusal,
  repeating,
  stepData,
  stepFields,
  textBytes,
  time,
  workoutFile,
} from './fitWorkoutFixtures'

const stepOf = (seconds: number, target: number, extra: { cadence?: Cadence; name?: string } = {}): Step => steady(seconds, target, extra)

const total = (steps: readonly Step[]): number => flatten(makeWorkout(steps)).totalSeconds

const golden = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`./fixtures/fit-workouts/${name}.fit`, import.meta.url)))

describe('FITWorkoutImportTests', () => {
  // MARK: Targets

  it('timePowerStepsUseTheMiddleOfAPercentOfFTPRange', () => {
    const result = imported(workoutFile([time(300, { low: 90, high: 100, name: 'Sweet' }), time(60, { low: 105, high: 105 })]))
    expect(result.name).toBe('Test workout')
    expect(result.steps).toEqual([stepOf(300, 0.95, { name: 'Sweet' }), stepOf(60, 1.05)])
    expect(result.notes).toEqual([])
    expect(total(result.steps)).toBe(360)
  })

  it('wattsBecomeAShareOfFTPAndAreListed', () => {
    // 1200 = 200 W, 1300 = 300 W; at 250 W the middle is 250 W = 100%.
    const result = imported(workoutFile([time(120, { low: 1_200, high: 1_300 }), time(60, { low: 1_150, high: 1_150 })]))
    expect(result.steps).toEqual([stepOf(120, 1.0), stepOf(60, 0.6)])
    expect(result.notes).toEqual([{ kind: 'wattsConverted', ftpWatts: 250, steps: [1, 2] }])
    expect(fitImportChangeText(result.notes[0]!)).toBe('Watts converted to % FTP at 250 W (steps 1, 2)')
  })

  it('wattsWithoutAnFTPAskForOne', () => {
    const file = workoutFile([time(120, { low: 1_200, high: 1_300 })])
    expect(refusal(file, null)).toEqual({ kind: 'ftpRequired' })
    expect(refusal(file, 0)).toEqual({ kind: 'ftpRequired' })
    expect(fitImportErrorText({ kind: 'ftpRequired' })).toBe('This workout uses watts. Enter your FTP to turn them into a share of it.')
    // A workout in percent needs no FTP.
    expect(refusal(workoutFile([time(120, { low: 90, high: 90 })]), null)).toBeNull()
  })

  it('powerZonesUseTheMiddleOfTheZoneAndSevenIsOneSixty', () => {
    const steps = importedSteps(workoutFile([1, 2, 3, 4, 5, 6, 7].map((zone) => time(60, { zone }))))
    const expected = [0.275, 0.65, 0.825, 0.975, 1.125, 1.35, 1.6]
    expect(steps).toHaveLength(7)
    steps.forEach((step, index) => {
      expect(step.type).toBe('steady')
      expect(Math.abs((step as { target: number }).target - (expected[index] as number))).toBeLessThan(1e-9)
    })
  })

  it('powerZonesAboveSevenAreRefused', () => {
    expect(refusal(workoutFile([time(60), time(60, { zone: 8 })]))).toEqual({ kind: 'unsupportedStep', number: 2, reason: { kind: 'powerZone', zone: 8 } })
    expect(refusal(workoutFile([time(60, { zone: 10 })]))).toEqual({ kind: 'unsupportedStep', number: 1, reason: { kind: 'powerZone', zone: 10 } })
    expect(refusal(workoutFile([time(60, { zone: 50 })]))).toEqual({ kind: 'unsupportedStep', number: 1, reason: { kind: 'powerTarget' } })
  })

  it('averagedAndLapPowerTargetsReadLikePower', () => {
    for (const target of [7, 8, 9, 10]) {
      const step = { ...time(60, { low: 80, high: 80 }), target }
      expect(importedSteps(workoutFile([step]))).toEqual([stepOf(60, 0.8)])
    }
  })

  it('cadenceTargetsKeepTheirCadence', () => {
    const single = { ...time(60, { low: 100, high: 100 }), secondary: 3, secondaryValue: 90 }
    const range = { ...time(60, { low: 100, high: 100 }), secondary: 3, secondaryValue: 0, secondaryLow: 85, secondaryHigh: 95 }
    const result = imported(workoutFile([single, range]))
    expect(result.steps).toEqual([stepOf(60, 1.0, { cadence: 90 }), stepOf(60, 1.0, { cadence: { min: 85, max: 95 } })])
    expect(result.notes).toEqual([])
  })

  it('aCadenceOnlyStepTakesItsPowerFromItsIntensityAndIsListed', () => {
    const warmup = { ...time(60, { intensity: 2 }), target: 3, targetValue: 80 }
    const active = { ...time(60, { intensity: 0 }), target: 3, targetValue: 0, low: 90, high: 100 }
    const result = imported(workoutFile([warmup, active]))
    expect(result.steps).toEqual([stepOf(60, 0.5, { cadence: 80 }), stepOf(60, 0.75, { cadence: { min: 90, max: 100 } })])
    expect(result.notes).toEqual([{ kind: 'powerFromIntensity', steps: [1, 2] }])
  })

  it('heartRateTargetsBecomePowerByIntensityAndAreListed', () => {
    const easy = { ...time(300, { intensity: 3 }), target: 1, targetValue: 2 } // heart rate zone 2
    const hard = { ...time(300, { intensity: 0 }), target: 1, targetValue: 0, low: 150, high: 160 }
    const result = imported(workoutFile([easy, hard]))
    expect(result.steps).toEqual([stepOf(300, 0.5), stepOf(300, 0.75)])
    expect(result.notes).toEqual([{ kind: 'heartRateTargetReplaced', steps: [1, 2] }])
    expect(fitImportChangeText(result.notes[0]!)).toBe('Heart-rate targets replaced by power (steps 1, 2)')
  })

  it('openTargetsBecomeAFiftyPercentFreeRideStep', () => {
    const unnamed = { ...time(300), target: 2 }
    const named = { ...time(300, { name: 'Coffee' }), target: 2 }
    const absent = { ...time(300), target: null }
    const result = imported(workoutFile([unnamed, named, absent]))
    expect(result.steps).toEqual([stepOf(300, 0.5, { name: 'Free ride' }), stepOf(300, 0.5, { name: 'Coffee' }), stepOf(300, 0.5, { name: 'Free ride' })])
    expect(result.notes).toEqual([{ kind: 'openTargetFreeRide', steps: [1, 2, 3] }])
  })

  it('aHeartRateTargetIsListedWhenTheSecondaryTargetGivesThePower', () => {
    const step = { ...time(60, { intensity: 0 }), target: 1, targetValue: 3, secondary: 4, secondaryValue: 0, secondaryLow: 90, secondaryHigh: 100 }
    const result = imported(workoutFile([step]))
    expect(result.steps).toEqual([stepOf(60, 0.95)])
    expect(result.notes).toEqual([{ kind: 'heartRateTargetReplaced', steps: [1] }])
  })

  it('aSecondaryHeartRateTargetIsListedWhenThePrimaryIsHeartRateToo', () => {
    const step = { ...time(60, { intensity: 0 }), target: 1, targetValue: 2, secondary: 1, secondaryValue: 3 }
    const result = imported(workoutFile([step]))
    expect(result.steps).toEqual([stepOf(60, 0.75)])
    expect(result.notes).toEqual([
      { kind: 'heartRateTargetReplaced', steps: [1] },
      { kind: 'secondaryHeartRateDropped', steps: [1] },
    ])
  })

  it('aSecondaryHeartRateTargetIsDroppedAndListed', () => {
    const step = { ...time(60, { low: 100, high: 100 }), secondary: 1, secondaryValue: 3 }
    const result = imported(workoutFile([step]))
    expect(result.steps).toEqual([stepOf(60, 1.0)])
    expect(result.notes).toEqual([{ kind: 'secondaryHeartRateDropped', steps: [1] }])
  })

  it('speedGradeResistanceAndSwimTargetsAreRefused', () => {
    const cases: [number, 'speed' | 'grade' | 'resistance' | 'swimStroke' | 'other'][] = [
      [0, 'speed'],
      [12, 'speed'],
      [5, 'grade'],
      [6, 'resistance'],
      [11, 'swimStroke'],
      [99, 'other'],
    ]
    for (const [type, target] of cases) {
      const step = { ...time(60), target: type }
      expect(refusal(workoutFile([time(60), step]))).toEqual({ kind: 'unsupportedStep', number: 2, reason: { kind: 'target', target } })
    }
  })

  it('valuesOutsideTheEditorsRangeAreMovedAndListed', () => {
    const result = imported(workoutFile([time(120, { low: 10, high: 10 }), time(100_000, { low: 400, high: 400 })]))
    expect(result.steps).toEqual([stepOf(120, 0.2), stepOf(86_400, 3)])
    expect(result.notes).toEqual([{ kind: 'adjustedToLimits', steps: [1, 2] }])
  })

  // MARK: Durations

  it('openDurationsGetAFixedLengthAndAreListed', () => {
    const open = { ...time(0, { low: 90, high: 90 }), duration: 5, durationValue: null }
    const result = imported(workoutFile([open, time(60, { low: 100, high: 100 }), open, open]))
    expect(result.steps).toEqual([stepOf(600, 0.9), stepOf(60, 1.0), stepOf(300, 0.9), stepOf(300, 0.9)])
    expect(result.notes).toEqual([{ kind: 'openDurationGivenLength', steps: [1, 3, 4] }])
    expect(fitImportChangeText(result.notes[0]!)).toBe('3 open steps given fixed lengths (steps 1, 3, 4)')
  })

  it('aWorkoutOfOnlyOpenStepsIsRefused', () => {
    const open = { ...time(0), duration: 5 }
    expect(refusal(workoutFile([open, open]))).toEqual({ kind: 'allStepsOpen' })
  })

  it('distanceCalorieAndConditionalDurationsAreRefusedByName', () => {
    const cases: [number, 'distance' | 'calories' | 'heartRate' | 'power' | 'trainingStress' | 'other'][] = [
      [1, 'distance'],
      [4, 'calories'],
      [2, 'heartRate'],
      [3, 'heartRate'],
      [14, 'power'],
      [15, 'power'],
      [25, 'power'],
      [16, 'trainingStress'],
      [31, 'other'],
    ]
    for (const [duration, condition] of cases) {
      const step = { ...time(60), duration }
      expect(refusal(workoutFile([time(60), step]))).toEqual({ kind: 'unsupportedStep', number: 2, reason: { kind: 'condition', condition, repeats: false } })
    }
    const distance = { ...time(60), duration: 1 }
    expect(fitImportErrorText({ kind: 'unsupportedStep', number: 4, reason: { kind: 'condition', condition: 'distance', repeats: false } })).toBe(
      "Step 4 ends on a distance, which openHammy can't ride. Change it to a time in the source app and export again.",
    )
    expect(refusal(workoutFile([distance]))).not.toBeNull()
  })

  it('aStepWithoutALengthIsRefused', () => {
    const step = { ...time(60), durationValue: 0 }
    expect(refusal(workoutFile([step]))).toEqual({ kind: 'unsupportedStep', number: 1, reason: { kind: 'zeroLength' } })
    expect(refusal(workoutFile([{ ...step, durationValue: null }]))).toEqual({ kind: 'unsupportedStep', number: 1, reason: { kind: 'zeroLength' } })
  })

  // MARK: Repeats

  it('aRepeatWrapsTheStepsFromItsIndex', () => {
    const result = imported(intervalsFile())
    expect(result.name).toBe('Two hard')
    expect(result.steps).toEqual([
      stepOf(600, 0.55, { name: 'Warm up' }),
      repeat(2, [stepOf(240, 1.05, { name: 'Hard' }), stepOf(120, 0.5, { name: 'Easy' })]),
      stepOf(300, 0.45, { name: 'Cool down' }),
    ])
    expect(total(result.steps)).toBe(600 + 2 * 360 + 300)
    expect(result.notes).toEqual([])
  })

  it('nestedRepeatsAreKept', () => {
    const result = imported(nestedFile())
    expect(result.steps).toEqual([repeat(2, [repeat(3, [repeat(2, [stepOf(30, 0.9)]), stepOf(60, 0.5)]), stepOf(120, 0.4)])])
  })

  it('aRepeatThatPointsAtItselfOrNothingIsRefused', () => {
    const bad = (number: number) => ({ kind: 'unsupportedStep', number, reason: { kind: 'badRepeat' } })
    expect(refusal(workoutFile([time(60), repeating(1, 2)]))).toEqual(bad(2))
    expect(refusal(workoutFile([time(60), repeating(9, 2)]))).toEqual(bad(2))
    expect(refusal(workoutFile([time(60), repeating(0, 0)]))).toEqual(bad(2))
    // The second repeat starts in the middle of the first repeat's steps.
    expect(refusal(workoutFile([time(60), time(60), repeating(0, 2), repeating(1, 2)]))).toEqual(bad(4))
  })

  it('repeatsUntilAConditionAreRefused', () => {
    const step = { ...repeating(0, 3), duration: 8 }
    expect(refusal(workoutFile([time(60), step]))).toEqual({ kind: 'unsupportedStep', number: 2, reason: { kind: 'condition', condition: 'distance', repeats: true } })
    expect(fitImportErrorText({ kind: 'unsupportedStep', number: 2, reason: { kind: 'condition', condition: 'distance', repeats: true } })).toBe(
      "Step 2 repeats until a distance, which openHammy can't ride. Change it to a number of repeats in the source app and export again.",
    )
  })

  // MARK: Not a workout

  it('anActivityFileIsARecordedRide', () => {
    expect(refusal(activityFile())).toEqual({ kind: 'recordedRide' })
    expect(fitImportErrorText({ kind: 'recordedRide' })).toBe('This is a recorded ride, not a workout. openHammy imports structured workouts.')
  })

  it('otherFileKindsSportsAndEmptyWorkoutsAreRefused', () => {
    expect(refusal(workoutFile([time(60)], { fileType: 6 }))).toEqual({ kind: 'notAWorkout' })
    expect(refusal(workoutFile([time(60)], { sport: 1 }))).toEqual({ kind: 'notCycling', sport: 'running' })
    expect(refusal(workoutFile([time(60)], { sport: 5 }))).toEqual({ kind: 'notCycling', sport: 'swimming' })
    expect(refusal(workoutFile([]))).toEqual({ kind: 'noSteps' })
    // Generic and missing sports are accepted.
    expect(refusal(workoutFile([time(60)], { sport: 0 }))).toBeNull()
    expect(refusal(workoutFile([time(60)], { sport: null }))).toBeNull()
  })

  it('theNameIsNilWithoutOne', () => {
    expect(imported(workoutFile([time(60)], { name: null })).name).toBeNull()
    expect(imported(workoutFile([time(60)], { name: '  ' })).name).toBeNull()
  })

  // MARK: Damaged files

  it('aBadCRCOrHeaderIsNotAFITFile', () => {
    const good = [...intervalsFile()]
    const flipped = (index: number, mask: number, size = good.length): Uint8Array => {
      const copy = good.slice(0, size)
      copy[index] = (copy[index] as number) ^ mask
      return Uint8Array.from(copy)
    }
    const notFit = { kind: 'notAFITFile' }
    expect(refusal(flipped(good.length - 1, 0xff))).toEqual(notFit)
    expect(refusal(flipped(40, 0x01))).toEqual(notFit)
    expect(refusal(flipped(8, 'X'.charCodeAt(0) ^ '.'.charCodeAt(0)))).toEqual(notFit)
    expect(refusal(flipped(12, 0xff))).toEqual(notFit)
    const size = good.slice()
    size[0] = 13
    expect(refusal(Uint8Array.from(size))).toEqual(notFit)
    expect(refusal(new Uint8Array())).toEqual(notFit)
    expect(refusal(new TextEncoder().encode('not a FIT file at all, just text'))).toEqual(notFit)
  })

  it('aTruncatedFileIsReported', () => {
    const good = [...intervalsFile()]
    for (const cut of [1, 2, 10, 60, good.length - 14]) {
      expect(refusal(Uint8Array.from(good.slice(0, good.length - cut)))).toEqual({ kind: 'truncated' })
    }
    expect(refusal(Uint8Array.from(good.slice(0, 8)))).toEqual({ kind: 'truncated' })
    expect(refusal(Uint8Array.from(good.slice(0, 14)))).toEqual({ kind: 'truncated' })
  })

  it('aZeroHeaderCRCAndATwelveByteHeaderAreAccepted', () => {
    const bytes = new FitBytes()
    fileID(bytes, 5)
    bytes.define(2, 27, stepFields)
    bytes.data(2, stepData(time(60, { low: 100, high: 100 }), 0))
    expect(importedSteps(bytes.file({ headerCRC: false }))).toEqual([stepOf(60, 1.0)])
    expect(importedSteps(bytes.file({ headerSize: 12 }))).toEqual([stepOf(60, 1.0)])
  })

  it('recordsPastTheDeclaredDataAreNotAFITFile', () => {
    const bytes = new FitBytes()
    fileID(bytes, 5)
    bytes.records.push(0x03) // a data message for a local type that was never defined
    expect(refusal(bytes.file())).toEqual({ kind: 'notAFITFile' })
    const cut = new FitBytes()
    fileID(cut, 5)
    cut.define(2, 27, stepFields)
    cut.records.push(2, 0, 0) // a step cut short by the end of the data
    expect(refusal(cut.file())).toEqual({ kind: 'notAFITFile' })
  })

  // MARK: Limits

  it('filesOverOneMegabyteAreRefusedUnread', () => {
    expect(refusal(new Uint8Array(FitWorkoutImport.maximumBytes + 1))).toEqual({ kind: 'fileTooLarge' })
    expect(refusal(new Uint8Array(FitWorkoutImport.maximumBytes))).toEqual({ kind: 'notAFITFile' })
  })

  it('repeatCountsOverFiftyAreRefused', () => {
    expect(refusal(workoutFile([time(60), repeating(0, 51)]))).toEqual({ kind: 'repeatCountOutOfRange', number: 2, count: 51 })
    expect(refusal(workoutFile([time(60), repeating(0, 50)]))).toBeNull()
  })

  it('nestingDeeperThanEightIsRefused', () => {
    const nested = (depth: number): Uint8Array => workoutFile([time(30), ...Array.from({ length: depth }, () => repeating(0, 2))])
    expect(refusal(nested(8))).toBeNull()
    expect(refusal(nested(9))).toEqual({ kind: 'nestedTooDeep' })
  })

  it('moreThanTenThousandStepsOncePlayedOutIsRefused', () => {
    // 50 × 50 × 4 = 10,000 steps is allowed; 50 × 50 × 5 is not.
    const product = (innermost: number): Uint8Array => workoutFile([time(30), repeating(0, innermost), repeating(0, 50), repeating(0, 50)])
    expect(refusal(product(4))).toBeNull()
    expect(refusal(product(5))).toEqual({ kind: 'tooLong' })
  })

  // MARK: Container details

  it('unknownMessagesDeveloperFieldsAndCompressedHeadersAreSkipped', () => {
    const bytes = new FitBytes()
    fileID(bytes, 5)
    // device_info with a developer field, then a record read through a compressed-timestamp
    // header (local type 3), neither of which the importer reads.
    bytes.define(4, 23, [fitField(2, 2, 0x84)], { developer: [[0, 3]] })
    bytes.data(4, [...le(7, 2), 1, 2, 3])
    bytes.define(3, 20, [fitField(7, 2, 0x84)])
    bytes.records.push(0x80 | (3 << 5) | 5, ...le(180, 2))
    bytes.define(1, 26, [fitField(4, 1, 0x00), fitField(8, 16, 0x07)])
    bytes.data(1, [2, ...textBytes('Skippy', 16)])
    // A step definition with a developer field the importer must step over.
    bytes.define(2, 27, stepFields, { developer: [[0, 5]] })
    bytes.data(2, [...stepData(time(120, { low: 100, high: 100 }), 0), 9, 9, 9, 9, 9])
    // The same local type redefined for another message, then for steps again.
    bytes.define(2, 20, [fitField(7, 2, 0x84)])
    bytes.data(2, le(1, 2))
    bytes.define(2, 27, stepFields)
    bytes.data(2, stepData(time(60, { low: 80, high: 80 }), 1))
    const result = imported(bytes.file())
    expect(result.name).toBe('Skippy')
    expect(result.steps).toEqual([stepOf(120, 1.0), stepOf(60, 0.8)])
  })

  it('bigEndianDefinitionsAreRead', () => {
    const bytes = new FitBytes()
    fileID(bytes, 5)
    bytes.define(
      1,
      27,
      [fitField(254, 2, 0x84), fitField(1, 1, 0x00), fitField(2, 4, 0x86), fitField(3, 1, 0x00), fitField(4, 4, 0x86), fitField(5, 4, 0x86), fitField(6, 4, 0x86)],
      { bigEndian: true },
    )
    bytes.data(1, [...be(0, 2), 0, ...be(90_000, 4), 4, ...be(0, 4), ...be(70, 4), ...be(80, 4)])
    expect(importedSteps(bytes.file())).toEqual([stepOf(90, 0.75)])
  })

  it('stepsAreOrderedByMessageIndex', () => {
    const bytes = new FitBytes()
    fileID(bytes, 5)
    bytes.define(2, 27, stepFields)
    bytes.data(2, stepData(time(60, { low: 80, high: 80 }), 1))
    bytes.data(2, stepData(time(30, { low: 60, high: 60 }), 0))
    expect(importedSteps(bytes.file())).toEqual([stepOf(30, 0.6), stepOf(60, 0.8)])
  })

  // MARK: Golden fixtures

  it('goldenFixturesMatchTheBuilder', () => {
    // The Swift suite regenerates the committed files from its builder when asked; these are the
    // Swift files themselves, so the check is the same: the builder writes exactly their bytes.
    for (const [name, data] of [
      ['intervals', intervalsFile()],
      ['nested-repeats', nestedFile()],
      ['activity', activityFile()],
    ] as const) {
      expect([...golden(name)], `${name}.fit`).toEqual([...data])
    }
  })

  it('goldenFilesImportAsExpected', () => {
    const intervals = imported(golden('intervals'))
    expect(intervals.name).toBe('Two hard')
    expect(intervals.steps).toHaveLength(3)
    expect(total(intervals.steps)).toBe(1_620)
    expect(imported(golden('nested-repeats')).steps).toHaveLength(1)
    expect(refusal(golden('activity'))).toEqual({ kind: 'recordedRide' })
  })

  it('everyImportedWorkoutPassesTheWorkoutValidation', () => {
    for (const name of ['intervals', 'nested-repeats']) {
      const steps = imported(golden(name)).steps
      expect(flatten(makeWorkout(steps)).totalSeconds).toBeGreaterThan(0)
    }
  })
})
