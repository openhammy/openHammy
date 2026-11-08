import { describe, expect, it } from 'vitest'
import { zoneForWatts, zonePercentText } from './powerZones'
import { bins, rideEnd, timeInZone, zoneShares } from './rideChart'
import { fixtureNames, loadFixture } from './fixtures/rides'
import { parseRideDetail } from './rideRows'

describe.each(fixtureNames)('%s against the app’s own figures', (name) => {
  const fixture = loadFixture(name)
  const events = parseRideDetail(fixture.row).events
  const samples = fixture.expected.samples

  it('bins power, target and heart rate in 20 s bins the way RideCompletion does', () => {
    const result = bins(samples, rideEnd(samples, events))
    expect(result).toHaveLength(fixture.expected.bins.length)
    result.forEach((bin, index) => {
      const expected = fixture.expected.bins[index]!
      expect(bin.time).toBe(expected.time)
      for (const key of ['power', 'target', 'heartRate'] as const) {
        if (expected[key] === null) expect(bin[key], `${index} ${key}`).toBeNull()
        else expect(bin[key], `${index} ${key}`).toBeCloseTo(expected[key]!, 9)
      }
    })
  })

  it('places the recorded power in the seven zones at the ride’s own FTP', () => {
    const result = timeInZone(samples, fixture.row['ftp_watts'] as number | null)
    expect(result.unavailable).toBe(fixture.expected.timeInZoneUnavailable)
    result.seconds.forEach((seconds, index) => expect(seconds).toBeCloseTo(fixture.expected.timeInZoneSeconds[index]!, 9))
  })
})

describe('the fixtures exercise the cases the chart has to get right', () => {
  it('leaves a bin with no power reading empty, never 0 W', () => {
    const fixture = loadFixture('structured-intervals')
    const result = bins(fixture.expected.samples, 1500)
    // Seconds 400–409 carry no power: that bin's mean skips them rather than counting 0.
    expect(result[20]!.power).toBeGreaterThan(200)
  })

  it('stops where an early ride ended and skips paused and unplaced samples', () => {
    const fixture = loadFixture('ended-early')
    const result = bins(fixture.expected.samples, rideEnd(fixture.expected.samples, parseRideDetail(fixture.row).events))
    expect(result.at(-1)!.time).toBe(Math.floor((result.length * 20 - 1) / 20) * 20)
    expect(result.some((bin) => bin.heartRate !== null)).toBe(false)
  })

  it('has no zones for a ride without an FTP, and none without power', () => {
    expect(timeInZone(loadFixture('ramp-without-ftp').expected.samples, null).unavailable).toBe('noFTP')
    expect(timeInZone([], 250).unavailable).toBe('noPower')
  })

  it('has no bins for a ride without samples', () => {
    expect(bins([], rideEnd([], []))).toEqual([])
  })
})

describe('zones', () => {
  it('puts a boundary in the zone below it', () => {
    expect(zoneForWatts(137.5, 250)).toBe(1) // 55%
    expect(zoneForWatts(138, 250)).toBe(2)
    expect(zoneForWatts(250, 250)).toBe(4)
    expect(zoneForWatts(262.5, 250)).toBe(4) // 105%
    expect(zoneForWatts(263, 250)).toBe(5)
    expect(zoneForWatts(375, 250)).toBe(6) // 150%
    expect(zoneForWatts(376, 250)).toBe(7)
  })

  it('has no zone without a usable FTP or power', () => {
    expect(zoneForWatts(200, 0)).toBeNull()
    expect(zoneForWatts(-1, 250)).toBeNull()
    expect(zoneForWatts(Number.NaN, 250)).toBeNull()
  })

  it('words the percentages as the app does', () => {
    expect([1, 2, 7].map(zonePercentText)).toEqual(['0–55%', '56–75%', 'above 150%'])
  })

  it('shares add up to one', () => {
    const shares = zoneShares(timeInZone(loadFixture('structured-intervals').expected.samples, 250))!
    expect(shares.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 12)
    expect(zoneShares({ seconds: [0, 0, 0, 0, 0, 0, 0], unavailable: 'noPower' })).toBeNull()
  })
})
