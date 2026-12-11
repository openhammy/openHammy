// Virtual gears (free ride). Expected figures are worked out by hand from Zwift's ratio table, a wheel of 2.096 m,
// a system mass of 80 kg and a wind resistance of 0.51 kg/m; the power targets (50 W in gear 1, 1000 W in gear 24
// at 90 rpm) are the design, and the trainer's response is the 52 W + 2.5 times calibration from two readings.
import { describe, expect, it } from 'vitest'
import { releaseCommand } from './ftms'
import { gearCount, gradeForGear, levelForGear, nearestGear, realRatio, steepnessForGear } from './gears'
import { BluetoothMeasurements, SensorStreams } from './sensors'

describe('gear ratios', () => {
  it('reads the ratio from 5 m/s at 90 rpm as 1.59, nearest to gear 7', () => {
    const ratio = realRatio(5, 90)!
    expect(ratio).toBeCloseTo(1.5903, 4)
    expect(nearestGear(ratio)).toBe(7)
  })

  it('has no ratio without speed, below 40 rpm or at a standstill', () => {
    expect(realRatio(undefined, 90)).toBeUndefined()
    expect(realRatio(5, undefined)).toBeUndefined()
    expect(realRatio(5, 30)).toBeUndefined()
    expect(realRatio(0, 90)).toBeUndefined()
  })

  it('asks 50 W in gear 1 and 1000 W in gear 24 at 90 rpm, given the trainer measured at 52 W + 2.5 times the flat-road formula', () => {
    // A real 2.43 ratio at 90 rpm is 7.639 m/s. Rolling and wind there: 3.139 + 0.51 × 58.36 = 32.90 N; the weight is 784.8 N.
    const speed = 2.43 * 1.5 * 2.096
    const powerAt = (grade: number): number => 52 + 2.5 * (32.9 + (784.8 * grade) / 10_000) * speed
    expect(powerAt(gradeForGear(1, 2.43, speed))).toBeCloseTo(50, -1)
    expect(powerAt(gradeForGear(24, 2.43, speed))).toBeCloseTo(1000, -1)
  })

  it('keeps the grade inside what a trainer accepts', () => {
    expect(gradeForGear(24, 0.75, 20)).toBe(2000)
    expect(gradeForGear(1, 5.49, 20)).toBe(-1000)
  })

  it('without speed, a gear is a road steepness: gear 1 is -1.5 %, gear 4 flat, gear 24 +10 %', () => {
    expect([1, 4, 24].map(steepnessForGear)).toEqual([-150, 0, 1000])
    expect(gearCount).toBe(24)
  })

  it('maps gears onto the levels of a resistance-only trainer from its lowest to its highest', () => {
    const trainer = { lowest: 0, highest: 100, increment: 10 }
    // Gear 13 is 12/23 of 10 steps, 5.2, so step 5: level 50; every level is a multiple of the trainer's increment.
    expect([1, 13, 24].map((gear) => levelForGear(gear, trainer))).toEqual([0, 50, 100])
    expect(Array.from({ length: 24 }, (_, index) => levelForGear(index + 1, trainer)).every((level) => level % 10 === 0)).toBe(true)
  })
})

describe('what the trainer is sent and read', () => {
  it('sends a road grade as a signed 16-bit value in 0.01 %', () => {
    expect(releaseCommand({ kind: 'simulation', grade: -150 })).toStrictEqual([0x11, 0, 0, 0x6a, 0xff, 40, 51])
    expect(releaseCommand({ kind: 'simulation', grade: 1000 })).toStrictEqual([0x11, 0, 0, 0xe8, 0x03, 40, 51])
  })

  it('reads the speed of Indoor Bike Data in 0.01 km/h as m/s, and none when the flag says more data follows', () => {
    // 3500 × 0.01 km/h = 35 km/h = 9.7222 m/s
    expect(BluetoothMeasurements.indoorBikeSpeed([0, 0, 0xac, 0x0d])).toBeCloseTo(9.7222, 4)
    expect(BluetoothMeasurements.indoorBikeSpeed([1, 0, 0xac, 0x0d])).toBeUndefined()
  })

  it('carries the speed of a trainer\'s Indoor Bike Data to the readings the gears follow, and never to the recording', () => {
    const streams = new SensorStreams()
    // Flags 0x0044: speed present (bit 0 clear), cadence and power; 35 km/h, 90 rpm, 200 W.
    streams.receive('indoorBike', [0x44, 0, 0xac, 0x0d, 180, 0, 200, 0], 10)
    const shown = streams.buffer.display(10)
    expect(shown.speed).toBeCloseTo(9.7222, 4)
    expect(shown.cadence).toBe(90)
    expect(streams.buffer.consume(10).speed).toBeUndefined()
    expect(streams.buffer.display(20).speed).toBeUndefined()
  })
})
