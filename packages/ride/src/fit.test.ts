// Ported one to one from the Swift suite FITActivityEncoderTests (26 of its 30 cases). Each case
// keeps its Swift name, its fixture ride and its figures. What is left out is the share file (three
// cases: `writeShareFile` and the heart rate consent are the app's, and the web has neither) and the
// writer of fixtures for the independent decoders, which is `fitRoundTrip.test.ts` here.
//
// `FitFile` is a second, deliberately simple reader of the FIT binary format (header, definition and
// data messages, CRC) so the encoder is not only checked against itself. The round trip in CI also
// decodes the same files with three independent third-party decoders.
import { describe, expect, it } from 'vitest'
import { FitFailure, type FitOptions, encodeFitActivity, fitBlocker, fitChecksum, fitFailureText, fitFileName, fitSoftwareVersion, productID } from './fit'
import type { RideEventEntry } from './recorder'
import { fitRide, fitSample, fixtureStart, intervalRide } from './fitFixtures'
import { at, rideEvent, rideOf } from './rideFixtures'
import { type RideRecord, RideSummaryMetrics, figureValue } from './summary'
import { expectKind } from './testing'

class FitFile {
  readonly header: number[]
  readonly messages: { global: number; fields: Map<number, number[]> }[] = []
  readonly crc: number
  readonly computedCRC: number
  readonly headerCRC: number
  readonly computedHeaderCRC: number
  readonly dataSize: number
  /** Definition messages seen, as (local type, global number, field numbers in order). */
  readonly definitions: { local: number; global: number; fields: number[] }[] = []

  constructor(data: Uint8Array) {
    const bytes = [...data]
    this.header = bytes.slice(0, 14)
    this.dataSize = (bytes[4] as number) | ((bytes[5] as number) << 8) | ((bytes[6] as number) << 16) | ((bytes[7] as number) << 24)
    this.headerCRC = (bytes[12] as number) | ((bytes[13] as number) << 8)
    this.computedHeaderCRC = FitFile.reference(bytes.slice(0, 12))
    this.crc = (bytes[bytes.length - 2] as number) | ((bytes[bytes.length - 1] as number) << 8)
    this.computedCRC = FitFile.reference(bytes.slice(0, bytes.length - 2))
    const slots = new Map<number, { global: number; fields: { number: number; size: number }[] }>()
    let offset = 14
    while (offset < 14 + this.dataSize) {
      const recordHeader = bytes[offset] as number
      offset += 1
      const local = recordHeader & 0x0f
      if ((recordHeader & 0x40) !== 0) {
        offset += 2 // reserved, architecture (little-endian is asserted by the byte tests)
        const global = (bytes[offset] as number) | ((bytes[offset + 1] as number) << 8)
        const count = bytes[offset + 2] as number
        offset += 3
        const fields: { number: number; size: number }[] = []
        for (let index = 0; index < count; index += 1) {
          fields.push({ number: bytes[offset] as number, size: bytes[offset + 1] as number })
          offset += 3
        }
        slots.set(local, { global, fields })
        this.definitions.push({ local, global, fields: fields.map((entry) => entry.number) })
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
  }

  /** Bit-at-a-time CRC-16/ARC, a different algorithm from the encoder's nibble table. */
  static reference(bytes: readonly number[]): number {
    let crc = 0
    for (const byte of bytes) {
      crc ^= byte
      for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) === 1 ? (crc >> 1) ^ 0xa001 : crc >> 1
    }
    return crc
  }

  messagesOf(global: number): Message[] {
    return this.messages.filter((message) => message.global === global).map((message) => new Message(message.global, message.fields))
  }
}

class Message {
  constructor(
    readonly global: number,
    readonly fields: Map<number, number[]>,
  ) {}

  uint(number: number): number | undefined {
    return this.fields.get(number)?.reduce((total, byte, index) => total + byte * 2 ** (8 * index), 0)
  }

  string(number: number): string | undefined {
    const bytes = this.fields.get(number)
    if (bytes === undefined) return undefined
    const end = bytes.indexOf(0)
    return new TextDecoder().decode(Uint8Array.from(end < 0 ? bytes : bytes.slice(0, end)))
  }

  get keys(): Set<number> {
    return new Set(this.fields.keys())
  }
}

const decode = (ride: RideRecord, options: FitOptions = {}): FitFile => new FitFile(encodeFitActivity(ride, options))
const count = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, offset) => from + offset)
const text = (value: string): number[] => [...new TextEncoder().encode(value)]
const stamps = (messages: Message[]): number[] => messages.map((message) => message.uint(253) as number)

describe('FITActivityEncoderTests', () => {
  // MARK: Byte level

  it('crcMatchesTheStandardCheckValueAndTheBitwiseReference', () => {
    expect(fitChecksum(text('123456789'))).toBe(0xbb3d)
    const bytes = Array.from({ length: 1_000 }, (_, index) => (index * 31 + 7) & 0xff)
    expect(fitChecksum(bytes)).toBe(FitFile.reference(bytes))
    expect(fitChecksum(bytes.slice(5))).toBe(FitFile.reference(bytes.slice(5)))
  })

  it('headerAndTrailerAreValid', () => {
    const data = encodeFitActivity(intervalRide())
    const bytes = [...data]
    expect(bytes[0]).toBe(14) // header size
    expect(bytes[1]).toBe(0x20) // protocol 2.0
    expect(bytes.slice(2, 4)).toEqual([0x34, 0x08]) // profile 21.00 = 2100, little-endian
    expect(bytes.slice(8, 12)).toEqual(text('.FIT'))
    const dataSize = (bytes[4] as number) | ((bytes[5] as number) << 8) | ((bytes[6] as number) << 16) | ((bytes[7] as number) << 24)
    expect(bytes.length).toBe(14 + dataSize + 2)
    const file = new FitFile(data)
    expect(file.headerCRC).toBe(file.computedHeaderCRC)
    expect(file.crc).toBe(file.computedCRC)
    // Flipping any body byte must break the file CRC.
    const damaged = [...bytes]
    damaged[40] = (damaged[40] as number) ^ 0x01
    const broken = new FitFile(Uint8Array.from(damaged))
    expect(broken.crc).not.toBe(broken.computedCRC)
  })

  it('fileIDDefinitionAndDataMessageBytes', () => {
    const ride = fitRide({ samples: [fitSample(1_700_000_000.3, 0, { power: 200 })] })
    const bytes = [...encodeFitActivity(ride, { productName: 'Hammy' })]
    // Definition: header 0x40|local 0, reserved, little-endian, global 0 (file_id), 6 fields:
    // type enum, manufacturer u16, product u16, serial u32z, time_created u32, product_name string.
    const definition = [0x40, 0x00, 0x00, 0x00, 0x00, 0x06, 0x00, 0x01, 0x00, 0x01, 0x02, 0x84, 0x02, 0x02, 0x84, 0x03, 0x04, 0x8c, 0x04, 0x04, 0x86, 0x08, 0x06, 0x07]
    expect(bytes.slice(14, 14 + definition.length)).toEqual(definition)
    // Data: 1_700_000_000 s Unix = 1_068_934_400 s FIT = 0x3FB6_A500; serial folds the UUID's 16
    // bytes 1A 1B 2C 3D | 4E 5F 60 71 | 82 93 A4 B5 | C6 D7 E8 F9 into 32 bits by XOR per lane.
    const serial = (0x1a ^ 0x4e ^ 0x82 ^ 0xc6) | ((0x1b ^ 0x5f ^ 0x93 ^ 0xd7) << 8) | ((0x2c ^ 0x60 ^ 0xa4 ^ 0xe8) << 16) | ((0x3d ^ 0x71 ^ 0xb5 ^ 0xf9) << 24)
    const serialBytes = [serial & 0xff, (serial >>> 8) & 0xff, (serial >>> 16) & 0xff, (serial >>> 24) & 0xff]
    const data = [0x00, 0x04, 0xff, 0x00, 0x01, 0x00, ...serialBytes, 0x00, 0xa5, 0xb6, 0x3f, ...text('Hammy'), 0x00]
    expect(0x3fb6_a500).toBe(1_068_934_400)
    expect(serial).not.toBe(0)
    const from = 14 + definition.length
    expect(bytes.slice(from, from + data.length)).toEqual(data)
    // Fixed fields of the first record message (after the other definitions): the whole-second
    // timestamp and a 200 W power reading, nothing else.
    const file = new FitFile(Uint8Array.from(bytes))
    const record = file.messagesOf(20)[0] as Message
    expect(record.uint(253) === 1_068_934_400 && record.uint(7) === 200).toBe(true)
    expect(record.keys).toEqual(new Set([253, 7]))
    expect(file.definitions.find((entry) => entry.global === 20)?.fields).toEqual([253, 7])
  })

  // MARK: Records

  it('absentReadingsAreOmittedNotZero', () => {
    const t = 1_700_000_000
    const ride = fitRide({
      samples: [
        fitSample(t, 0, { power: 180, heartRate: 120, cadence: 85 }),
        fitSample(t + 1, 1, { power: 0, cadence: 0 }),
        fitSample(t + 2, 2, { heartRate: 121 }),
        fitSample(t + 3, 3, { target: 200 }),
      ],
    })
    const records = decode(ride).messagesOf(20)
    expect(records).toHaveLength(4)
    expect(records[0]!.keys).toEqual(new Set([253, 3, 4, 7]))
    // A recorded 0 W / 0 rpm while coasting is a reading and is kept as 0.
    expect(records[1]!.keys).toEqual(new Set([253, 4, 7]))
    expect(records[1]!.uint(7) === 0 && records[1]!.uint(4) === 0).toBe(true)
    expect(records[2]!.keys).toEqual(new Set([253, 3]))
    expect(records[2]!.uint(3)).toBe(121)
    // Target power is advisory, not a reading: a sample with no readings is a bare timestamp.
    expect(records[3]!.keys).toEqual(new Set([253]))
    // Speed and distance are never written: record 5/6, lap 9/13/14, session 9/14/15.
    const file = decode(ride)
    expect(file.messagesOf(20).every((message) => !message.fields.has(5) && !message.fields.has(6))).toBe(true)
    expect(file.messagesOf(19).every((message) => [...message.keys].every((key) => ![9, 13, 14].includes(key)))).toBe(true)
    expect(file.messagesOf(18).every((message) => [...message.keys].every((key) => ![9, 14, 15].includes(key)))).toBe(true)
  })

  it('oneRecordPerRiddenSampleAndTimestampsAreWholeIncreasingSeconds', () => {
    const ride = intervalRide()
    const records = decode(ride).messagesOf(20)
    // 121 workout seconds; the two paused repeats of second 30 are not ridden.
    expect(ride.samples.length === 123 && records.length === 121).toBe(true)
    const times = stamps(records)
    expect(times.length === 121 && times.every((time, index) => index === 0 || (times[index - 1] as number) < time)).toBe(true)
    expect(times[0]).toBe(1_068_934_400)
    // The pause shows as a 20 s hole in the timestamps (second 31 follows second 30 after 21 s).
    expect((times[31] as number) - (times[30] as number)).toBe(21)
    // Values round-trip exactly.
    expect(records[0]!.uint(7) === 150 && !records[0]!.fields.has(3) && !records[0]!.fields.has(4)).toBe(true)
    expect(records[5]!.fields.has(7)).toBe(false) // second 5: no power
    expect(records[10]!.uint(3) === 105 && records[10]!.uint(4) === 85).toBe(true)
    expect(records[119]!.uint(7) === 250 && records[120]!.uint(7) === 250).toBe(true)
  })

  it('clockThatStepsBackNeverReordersOrCollides', () => {
    const t = 1_700_000_000
    const ride = fitRide({
      samples: [
        fitSample(t, 0, { power: 100 }),
        fitSample(t + 1, 1, { power: 101 }),
        fitSample(t - 3_600, 2, { power: 102 }), // wall clock stepped back
        fitSample(t + 1.2, 3, { power: 103 }), // same second as an earlier sample
      ],
    })
    const records = decode(ride).messagesOf(20)
    const times = stamps(records)
    expect(records.map((record) => record.uint(7))).toEqual([100, 101, 102, 103])
    expect(times.every((time, index) => index === 0 || (times[index - 1] as number) < time)).toBe(true)
  })

  it('oldJournalWithoutWorkoutClockKeepsEverySample', () => {
    const t = 1_700_000_000
    const samples = count(0, 4).map((second) => fitSample(t + second, undefined, { power: 100 + second }))
    const ride = fitRide({ samples, events: [rideEvent(t + 1.5, 'paused'), rideEvent(t + 3.5, 'resumed')] })
    const file = decode(ride)
    expect(file.messagesOf(20)).toHaveLength(5)
    const session = file.messagesOf(18)[0] as Message
    expect(session.uint(7)).toBe(4_000) // 4 s wall time
    expect(session.uint(8)).toBe(2_000) // minus the 2 s pause
  })

  // MARK: Session, laps, events

  /** The session carries the ride's total calories, the figure History and Completion show, so Strava and anything else that reads the file agree with the app. */
  it('theSessionCarriesTheTotalCalories', () => {
    const samples = count(0, 600).map((second) => fitSample(1_700_000_000.3 + second, second, { power: 200, heartRate: 140, cadence: 90 }))
    const ride = fitRide({ samples })
    const session = decode(ride).messagesOf(18)[0] as Message
    // 200 W for 600 s is 120 kJ of work: 119.5 kcal, written as 120.
    const expected = new RideSummaryMetrics(ride).kilocalories as number
    expect(session.uint(11)).toBe(Math.round(expected))
    expect(session.uint(11)).toBe(120)
  })

  it('aRideWithoutPowerHasNoTotalCalories', () => {
    const samples = count(0, 60).map((second) => fitSample(1_700_000_000.3 + second, second, { heartRate: 140 }))
    const session = decode(fitRide({ samples })).messagesOf(18)[0] as Message
    expect(session.uint(11)).toBeUndefined()
  })

  it('sessionTotalsMatchTheRide', () => {
    const ride = intervalRide()
    const metrics = new RideSummaryMetrics(ride)
    const session = decode(ride).messagesOf(18)[0] as Message
    expect(session.uint(5) === 2 && session.uint(6) === 6).toBe(true) // cycling, indoor cycling
    expect(session.uint(0) === 8 && session.uint(1) === 1).toBe(true)
    expect(session.uint(2)).toBe(1_068_934_400)
    expect(session.uint(8)).toBe(120_000) // timer time excludes the 20 s pause
    // Wall time runs from the first sample to the last event, which is `.1` s after second 120.
    expect(session.uint(7)).toBe(140_100)
    // Seconds 5, 15, …, 115 have no power; the rest of the 121 ridden seconds do.
    expect(session.uint(20)).toBe(Math.round(metrics.averagePower as number))
    expect(session.uint(21)).toBe(250)
    expect(session.uint(16)).toBe(Math.round(metrics.averageHeartRate as number))
    expect(session.uint(17)).toBe(160) // 100 + 120 / 2
    expect(session.uint(18)).toBe(Math.round(metrics.averageCadence as number))
    expect(session.uint(19)).toBe(85)
    expect(session.uint(26) === 2 && session.uint(25) === 0).toBe(true)
    expect(session.uint(45)).toBe(250) // the FTP stored on the ride
    // 12 of 121 seconds lack power, so coverage is below 95 % and load and work are withheld.
    expect(figureValue(metrics.workKilojoules)).toBeUndefined()
    expect([34, 35, 36, 48].every((number) => !session.fields.has(number))).toBe(true)
  })

  it('loadFiguresAreWrittenWhenThePowerCoverageSupportsThem', () => {
    const t = 1_700_000_000
    const samples = count(0, 120).map((second) => fitSample(t + second, second, { power: second <= 60 ? 100 : 300 }))
    const ride = fitRide({ samples, ftp: 250 })
    const metrics = new RideSummaryMetrics(ride)
    const session = decode(ride).messagesOf(18)[0] as Message
    expect(session.uint(48)).toBe(Math.round((figureValue(metrics.workKilojoules) as number) * 1_000))
    expect(session.uint(48)).toBe(24_000) // (60 × 100 + 60 × 300) J
    expect(session.uint(34)).toBe(244) // NP 244.04 W
    expect(session.uint(36)).toBe(976) // IF 0.976 (scale 1000)
    expect(session.uint(35)).toBe(32) // TSS 3.18 (scale 10)
    expect(session.uint(45)).toBe(250)
  })

  it('aRideWithoutAnFTPHasNPButNoThresholdIFOrTSS', () => {
    const t = 1_700_000_000
    const samples = count(0, 120).map((second) => fitSample(t + second, second, { power: second <= 60 ? 100 : 300 }))
    const session = decode(fitRide({ samples, ftp: null })).messagesOf(18)[0] as Message
    expect(session.uint(34)).toBe(244) // NP needs no FTP
    expect(session.uint(48)).toBe(24_000)
    expect([35, 36, 45].every((number) => !session.fields.has(number))).toBe(true) // TSS, IF, threshold_power
  })

  it('lapsFollowTheRecordedSteps', () => {
    const laps = decode(intervalRide()).messagesOf(19)
    expect(laps).toHaveLength(2)
    expect(laps.map((lap) => lap.uint(254))).toEqual([0, 1])
    expect(laps.map((lap) => lap.uint(8))).toEqual([60_000, 60_000]) // timer time per step
    expect(laps[0]!.uint(2)).toBe(1_068_934_400)
    // Step 0 holds seconds 0-59 and the 20 s pause: 80.x s of wall time between its transitions.
    expect(laps.map((lap) => lap.uint(7))).toEqual([80_000, 60_000])
    expect(laps[0]!.uint(20) === 150 && laps[0]!.uint(19) === 150).toBe(true)
    expect(laps[1]!.uint(20) === 250 && laps[1]!.uint(19) === 250).toBe(true)
    expect(laps.map((lap) => lap.uint(24))).toEqual([0, 7]) // manual, then session end
    expect(laps.every((lap) => lap.uint(25) === 2 && lap.uint(39) === 6)).toBe(true)
    // Heart rate is 100 + second / 2 from second 10: step 0 holds seconds 10-59 (105…129, mean
    // 117), step 1 seconds 60-120 (130…160, mean 145).
    expect(laps.map((lap) => lap.uint(16))).toEqual([129, 160])
    expect(laps.map((lap) => lap.uint(15))).toEqual([117, 145])
    expect(laps.map((lap) => lap.uint(18))).toEqual([85, 85])
  })

  it('rideWithoutStepEventsIsOneLapAndASkippedStepStillCutsALap', () => {
    const t = 1_700_000_000
    const samples = count(0, 10).map((second) => fitSample(t + second, second, { power: 200 }))
    const plain = decode(fitRide({ samples }))
    const lap = plain.messagesOf(19)[0] as Message
    expect(plain.messagesOf(19).length === 1 && lap.uint(8) === 10_000 && lap.uint(20) === 200).toBe(true)

    const happened = (kind: RideEventEntry['kind'], second: number, value?: number): RideEventEntry => rideEvent(t + second, kind, { value, elapsed: second })
    const skipped = fitRide({ samples, events: [happened('stepEntered', 0, 0), happened('stepSkipped', 4, 0), happened('stepExited', 4, 0), happened('stepEntered', 4, 1)] }) // never exited: the ride ended inside this step
    const recovered = decode(skipped)
    expect(recovered.messagesOf(19).map((entry) => entry.uint(8))).toEqual([4_000, 6_000])
    const session = recovered.messagesOf(18)[0] as Message
    expect(recovered.messagesOf(19).at(-1)?.uint(253)).toBe(session.uint(253))
    expect(recovered.messagesOf(19).at(-1)?.uint(7)).toBe(6_000)
    const zeroLength = fitRide({ samples, events: [happened('stepEntered', 0, 0), happened('stepExited', 0, 0), happened('stepEntered', 0, 1), happened('stepExited', 10, 1)] })
    expect(decode(zeroLength).messagesOf(19).map((entry) => entry.uint(8))).toEqual([10_000])
  })

  it('lapTimerTimesAddUpToTheSessionWhenStepsRunOutsideTheSamples', () => {
    // Seen live: the first sample arrives late and the skipped steps end after the last one.
    const t = 1_700_000_000
    const samples = count(0, 4).map((index) => fitSample(t + 1 + index / 2, 1 + index / 2))
    const happened = (kind: RideEventEntry['kind'], second: number, value: number): RideEventEntry => rideEvent(t + second, kind, { value, elapsed: second })
    const file = decode(
      fitRide({
        samples,
        events: [happened('stepEntered', 0, 0), happened('stepExited', 2.5, 0), happened('stepEntered', 2.5, 1), happened('stepExited', 3.5, 1), happened('stepEntered', 3.5, 2), happened('stepExited', 4, 2)],
        source: 'simulated',
      }),
    )
    const session = file.messagesOf(18)[0] as Message
    expect(session.uint(8)).toBe(2_000)
    expect(file.messagesOf(19).map((entry) => entry.uint(8))).toEqual([1_500, 500])
  })

  it('timerStopsAtEveryPause', () => {
    const events = decode(intervalRide()).messagesOf(21)
    expect(events.every((entry) => entry.uint(0) === 0)).toBe(true) // timer events
    expect(events.map((entry) => entry.uint(1))).toEqual([0, 4, 0, 4]) // start, stop_all, start, stop_all
    const times = stamps(events)
    expect(times).toEqual([...times].sort((a, b) => a - b))
    expect((times[2] as number) - (times[1] as number)).toBe(20)
  })

  it('messagesAreInTimeOrderBetweenTheHeaderAndTheSummary', () => {
    const file = decode(fitRide({ samples: [fitSample(1_700_000_000, 0, { power: 100 }), fitSample(1_700_000_001, 1, { power: 100 })] }))
    expect(file.messages.map((message) => message.global)).toEqual([0, 23, 21, 20, 20, 19, 21, 18, 34])
  })

  it('fileIDAndDeviceInfoDescribeTheRide', () => {
    const file = decode(intervalRide(), { productName: 'Hammy' })
    const fileID = file.messagesOf(0)[0] as Message
    expect(fileID.uint(0)).toBe(4) // activity
    expect(fileID.uint(4)).toBe(1_068_934_400)
    expect(fileID.string(8)).toBe('Hammy')
    const device = file.messagesOf(23)[0] as Message
    expect(device.uint(0) === 0 && device.string(27) === 'Hammy').toBe(true)
    expect(device.uint(3) === fileID.uint(3) && fileID.uint(3) !== 0).toBe(true)
    const activity = file.messagesOf(34)[0] as Message
    expect(activity.uint(1) === 1 && activity.uint(0) === 120_000).toBe(true)
    expect(activity.uint(3) === 26 && activity.uint(4) === 1).toBe(true)
    expect(activity.fields.has(5)).toBe(false) // no local time unless a UTC offset is supplied
    expect(decode(intervalRide(), { utcOffsetSeconds: 3_600 }).messagesOf(34)[0]?.uint(5)).toBe((activity.uint(253) as number) + 3_600)
  })

  it('theFileNamesHammyAsItsSourceWithoutBorrowingAVendorsID', () => {
    const file = decode(intervalRide(), { productName: 'Hammy' })
    const fileID = file.messagesOf(0)[0] as Message
    const device = file.messagesOf(23)[0] as Message
    // FIT's development id: never another vendor's registered id.
    expect(fileID.uint(1) === 255 && device.uint(2) === 255).toBe(true)
    expect(fileID.string(8) === 'Hammy' && device.string(27) === 'Hammy').toBe(true)
    // Without a known app version there is no creator message and no version on the device.
    expect(file.messagesOf(49)).toEqual([])
    expect(device.fields.has(5)).toBe(false)
  })

  it('theAppVersionIsWrittenAsTheFileCreatorAndOnTheDevice', () => {
    const file = decode(intervalRide(), { productName: 'Hammy', softwareVersion: fitSoftwareVersion('1.4.2') })
    const creator = file.messagesOf(49)[0] as Message
    expect(file.messagesOf(49).length === 1 && creator.uint(0) === 104).toBe(true) // 1.04, scale 100
    expect((file.messagesOf(23)[0] as Message).uint(5)).toBe(104)
    // file_id first, then device_info and file_creator, before the timer starts.
    expect(file.messages.slice(0, 3).map((message) => message.global)).toEqual([0, 23, 49])
  })

  it('marketingVersionsBecomeScaledSoftwareVersions', () => {
    const version = (text: string | undefined): number | undefined => fitSoftwareVersion(text)
    expect(version('1.0') === 100 && version('2') === 200 && version('1.12.3') === 112).toBe(true)
    expect(version('654.99')).toBe(65_499)
    for (const bad of [undefined, '', 'x', '1.', '.1', '1.2.3.4', '1.100', '655.0', '-1.0', '+1.0', '1.0-beta']) expect(version(bad), `${bad ?? 'nil'}`).toBeUndefined()
  })

  it('simulatedRidesAreNamedAsSuch', () => {
    const samples = [fitSample(1_700_000_000, 0, { target: 150 })]
    const file = decode(fitRide({ samples, source: 'simulated' }), { productName: 'Hammy' })
    expect(file.messagesOf(0)[0]?.string(8)).toBe('Hammy (simulated)')
    expect(file.messagesOf(23)[0]?.string(27)).toBe('Hammy (simulated)')
    // A simulated ride has no readings, so no reading-derived totals are invented.
    const session = file.messagesOf(18)[0] as Message
    expect([16, 17, 18, 19, 20, 21, 34, 35, 36, 48].every((number) => !session.fields.has(number))).toBe(true)
    expect(file.messagesOf(20)[0]?.keys).toEqual(new Set([253]))
  })

  it('theSerialIsStablePerRideAndNeverZero', () => {
    const a = decode(intervalRide()).messagesOf(0)[0]?.uint(3)
    const b = decode(intervalRide()).messagesOf(0)[0]?.uint(3)
    expect(a === b && a !== undefined).toBe(true)
    const other = rideOf({ id: '5e4f0a7c-91a2-4b7d-8d63-2f1c7b9a0e11', startedAt: at(fixtureStart), ftpWatts: 250, samples: intervalRide().samples })
    expect(decode(other).messagesOf(0)[0]?.uint(3)).not.toBe(a)
    expect(productID).not.toBe(0)
    const zero = rideOf({ id: '00000000-0000-0000-0000-000000000000', startedAt: at(fixtureStart), ftpWatts: 250, samples: intervalRide().samples })
    expect(decode(zero).messagesOf(0)[0]?.uint(3)).toBe(1)
  })

  // MARK: Refusals and names

  it('aRideWithoutSamplesCannotBeExported', () => {
    const empty = fitRide({ samples: [] })
    expect(fitBlocker(empty)).toBe('noSamples')
    expect(fitFailureText('noSamples')).toBe('No samples were recorded')
    expectKind(() => encodeFitActivity(empty), FitFailure, 'noSamples')
    expect(fitBlocker(intervalRide())).toBeUndefined()
  })

  it('datesFitIsUnableToStoreAreRefused', () => {
    const early = fitRide({ samples: [fitSample(1_000, 0, { power: 100 })] })
    expectKind(() => encodeFitActivity(early), FitFailure, 'timestampOutOfRange')
  })

  it('fileNameIsDateAndWorkout', () => {
    const ride = intervalRide()
    expect(fitFileName(ride, 'UTC')).toBe('2023-11-14-Sweet-Spot-2-1.fit')
    // 2023-11-14 22:13:20 UTC is already the 15th in Auckland.
    expect(fitFileName(ride, 'Pacific/Auckland')).toBe('2023-11-15-Sweet-Spot-2-1.fit')
    const plain = fitRide({ samples: [], context: false })
    expect(fitFileName(plain, 'UTC')).toBe('2023-11-14-Ride.fit')
    const odd = rideOf({ startedAt: at(fixtureStart), ftpWatts: 250, samples: [], context: { workoutId: 'x', workoutName: '  ../a/b: c  ', plannedSeconds: 1, source: 'trainer' } })
    expect(fitFileName(odd, 'UTC')).toBe('2023-11-14-a-b-c.fit')
  })
})

describe('FIT product name', () => {
  it('names openHammy as the recording device unless told otherwise', () => {
    const plain = decode(intervalRide())
    expect(plain.messagesOf(0)[0]?.string(8)).toBe('openHammy')
    expect(plain.messagesOf(23)[0]?.string(27)).toBe('openHammy')
    const simulated = decode(fitRide({ samples: [fitSample(1_700_000_000, 0, { target: 150 })], source: 'simulated' }))
    expect(simulated.messagesOf(0)[0]?.string(8)).toBe('openHammy (simulated)')
    expect(simulated.messagesOf(23)[0]?.string(27)).toBe('openHammy (simulated)')
  })
})
