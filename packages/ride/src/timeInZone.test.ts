// Ported one to one from the Swift suite TimeInZoneTests (6 cases). Expected seconds are counted by
// hand: one sample per elapsed second from 0, so each sample after the first covers one second at its
// own reading (the ride summary's time model). The zones are the domain's (`rideTimeInZone` reads
// them with `@openhammy/domain/rideChart`), so the web client and the ride agree.
import { zoneCount } from '@openhammy/domain/powerZones'
import { zoneShares } from '@openhammy/domain/rideChart'
import { describe, expect, it } from 'vitest'
import { type Optional, rideOf, rideSample } from './rideFixtures'
import { rideTimeInZone } from './summary'

function ride(power: readonly Optional[], ftp: number | null = 200, elapsed: (second: number) => number = (second) => second) {
  return rideOf({ samples: power.map((reading, second) => rideSample(1_000 + second, { power: reading, elapsed: elapsed(second) })), ftpWatts: ftp })
}

const repeat = <Value>(value: Value, count: number): Value[] => Array.from({ length: count }, () => value)
const recordedSeconds = (seconds: readonly number[]): number => seconds.reduce((total, value) => total + value, 0)

describe('TimeInZoneTests', () => {
  it('secondsLandInTheZoneOfTheirReadingAtTheRidesFTP', () => {
    // FTP 200 W: 100 W is 50% (Z1), 140 W 70% (Z2), 200 W 100% (Z4), 320 W 160% (Z7).
    const power: Optional[] = [100, ...repeat(100, 10), ...repeat(140, 20), ...repeat(200, 60), ...repeat(320, 10)]
    const zones = rideTimeInZone(ride(power))
    expect(zones.unavailable).toBeNull()
    expect(zones.seconds).toEqual([10, 20, 0, 60, 0, 0, 10])
    expect(recordedSeconds(zones.seconds)).toBe(100)
    expect(zoneShares(zones)).toEqual([0.1, 0.2, 0, 0.6, 0, 0, 0.1])
  })

  it('aBoundaryBelongsToTheZoneBelow', () => {
    // FTP 200 W: 110 W is exactly 55% (top of Z1), 111 W is Z2, 210 W is exactly 105% (top of
    // Z4) and 300 W exactly 150% (top of Z6).
    const zones = rideTimeInZone(ride([undefined, 110, 111, 210, 300]))
    expect(zones.seconds).toEqual([1, 1, 0, 1, 0, 1, 0])
  })

  it('missingReadingsArePutInNoZone', () => {
    // Ten seconds without power and a 5 s jump in the clock carry no reading: only the 20
    // seconds with power count, so the shares are of recorded time. At FTP 200 W, 150 W is 75%
    // (top of Z2) and 250 W 125% (Z6).
    const power: Optional[] = [150, ...repeat(150, 10), ...repeat(undefined, 10), ...repeat(250, 10)]
    const zones = rideTimeInZone(ride([...power, 250], 200, (second) => (second === power.length ? second - 1 + 5 : second)))
    expect(zones.seconds).toEqual([0, 10, 0, 0, 0, 10, 0])
    expect(recordedSeconds(zones.seconds)).toBe(20)
    expect(zoneShares(zones)?.reduce((total, share) => total + share, 0)).toBe(1)
  })

  it('pausedSamplesAreLeftOut', () => {
    // Samples that repeat the workout clock were taken while paused.
    const zones = rideTimeInZone(ride([100, 100, 400, 400, 400, 100], 200, (second) => [0, 1, 1, 1, 1, 2][second] as number))
    expect(zones.seconds).toEqual([2, 0, 0, 0, 0, 0, 0])
  })

  it('zonesUseTheFTPStoredOnTheRide', () => {
    // The same 250 W is Z4 at FTP 250 and Z6 at FTP 180: a later FTP change never moves it.
    expect(rideTimeInZone(ride([250, 250], 250)).seconds).toEqual([0, 0, 0, 1, 0, 0, 0])
    expect(rideTimeInZone(ride([250, 250], 180)).seconds).toEqual([0, 0, 0, 0, 0, 1, 0])
  })

  it('withoutAnFTPOrPowerThereAreNoShares', () => {
    const noFTP = rideTimeInZone(ride([200, 200], null))
    expect(noFTP.unavailable).toBe('noFTP')
    expect(zoneShares(noFTP)).toBeNull()
    const noPower = rideTimeInZone(ride([undefined, undefined, undefined]))
    expect(noPower.unavailable).toBe('noPower')
    expect(zoneShares(noPower)).toBeNull()
    expect(noPower.seconds).toEqual(repeat(0, zoneCount))
  })
})
