import { describe, expect, it } from 'vitest'
import { asDataApiRow, loadFixture } from './fixtures/rides'
import { parseRideDetail } from './rideRows'
import {
  clock,
  dateLine,
  deletionMessage,
  endingWord,
  figures,
  ftpLine,
  ftpTestName,
  intensityText,
  legendLine,
  loadText,
  roundedWhole,
  rowSubtitle,
  rowSubtitleText,
  stepTarget,
} from './rideWording'

describe('clock', () => {
  it.each([
    [0, '0:00'],
    [245, '4:05'],
    [3599.6, '1:00:00'],
    [3723, '1:02:03'],
    [-5, '0:00'],
    [Number.NaN, '0:00'],
  ])('%s is %s', (seconds, text) => expect(clock(seconds)).toBe(text))
})

describe('numbers', () => {
  it('rounds halves away from zero like Swift', () => {
    expect([0.5, 1.5, 2.5, -0.5, -2.5].map(roundedWhole)).toEqual([1, 2, 3, -1, -3])
  })

  it('writes load with a decimal under 10 only', () => {
    expect([loadText(9.94), loadText(10), loadText(87.5), intensityText(0.8512)]).toEqual(['9.9', '10', '88', '0.85'])
  })
})

describe('a ride’s words', () => {
  it('writes the date line', () => {
    expect(dateLine(new Date(2026, 8, 24, 18, 42), 'en-GB')).toBe('Thursday, 24 September · 18:42')
  })

  it('says how a ride ended and what FTP it had', () => {
    expect(['completed', 'ended_early', 'interrupted'].map((ending) => endingWord(ending as never))).toEqual(['Complete', 'Ended early', 'Recovered'])
    expect(ftpLine(250)).toBe('FTP 250 W at ride time')
    expect(ftpLine(null)).toBe('No FTP at ride time')
  })

  it('writes a row’s second line in the app’s order', () => {
    const summary = { duration: 3840 } as never
    expect(rowSubtitleText(rowSubtitle({ summary, ending: 'completed', source: 'trainer' }))).toBe('1:04:00')
    expect(rowSubtitleText(rowSubtitle({ summary, ending: 'ended_early', source: 'simulated' }))).toBe('1:04:00 · Ended early · Simulated')
    expect(rowSubtitleText(rowSubtitle({ summary, ending: 'interrupted', source: null }))).toBe('1:04:00 · Recovered')
  })

  it('tells the rider that Strava is untouched when deleting', () => {
    expect(deletionMessage('Sweet Spot', new Date(2026, 8, 24, 18, 42))).toBe(
      "Sweet Spot on Thu 24 Sep is removed from History on all your devices and from openHammy. Copies already in Strava aren't touched. This can't be undone.",
    )
  })

  it('names the FTP tests', () => {
    expect([ftpTestName('ftp-test-ramp'), ftpTestName('ftp-test-ramp-ftp@build'), ftpTestName('ftp-test-20min'), ftpTestName('tempo'), ftpTestName(null)]).toEqual([
      'Ramp Test',
      'Ramp Test (FTP-based)',
      '20-Minute Test',
      null,
      null,
    ])
  })

  it('words an interval’s target and the dropouts', () => {
    expect([stepTarget({ targetStartWatts: 200, targetEndWatts: 250 }), stepTarget({ targetStartWatts: 220, targetEndWatts: 220.4 }), stepTarget({ targetStartWatts: null, targetEndWatts: null })]).toEqual([
      '200–250 W',
      '220 W',
      null,
    ])
    expect(legendLine('erg_released', [{ kind: 'erg_released', startSeconds: 0, endSeconds: 60, isOpen: false }, { kind: 'erg_released', startSeconds: 100, endSeconds: 130, isOpen: true }])).toBe(
      'ERG released: 2 times, 1:30 in total, still ongoing when the ride ended',
    )
  })
})

describe('figures from the stored summary', () => {
  it('formats a full ride’s tiles', () => {
    const ride = parseRideDetail(asDataApiRow(loadFixture('structured-intervals')))
    const tiles = figures(ride.summary)
    const stored = ride.summary
    expect(tiles.time.value).toBe('24:59')
    expect(tiles.normalizedPower.value).toBe(String(Math.round(stored.normalizedPower!)))
    expect(tiles.intensityFactor.value).toBe(stored.intensityFactor!.toFixed(2))
    expect(tiles.heartRate.value).toBe(String(Math.round(stored.averageHeartRate!)))
    expect(tiles.work.value).toBe(String(Math.round(stored.workKilojoules!)))
    expect(tiles.trainingStress.note).toBeNull()
  })

  it('says why a ride without an FTP has no IF or TSS, and what is simply not recorded', () => {
    const tiles = figures(parseRideDetail(loadFixture('ramp-without-ftp').row).summary)
    expect(tiles.normalizedPower.value).not.toBeNull()
    expect(tiles.intensityFactor).toEqual({ value: null, note: 'No FTP on this ride' })
    expect(tiles.trainingStress).toEqual({ value: null, note: 'No FTP on this ride' })
    const noHeartRate = figures(parseRideDetail(loadFixture('ended-early').row).summary)
    expect(noHeartRate.heartRate).toEqual({ value: null, note: 'Not recorded' })
  })

  it('says why a ride with no samples has no figures', () => {
    const tiles = figures(parseRideDetail(loadFixture('no-samples').row).summary)
    expect(tiles.time.value).toBe('0:00')
    expect(tiles.normalizedPower.note).toBe('No power data')
    expect(tiles.work.note).toBe('No power data')
  })

  it('says a short ride is under a minute and an incomplete one is incomplete', () => {
    const base = { duration: 40, powerCoverage: 1, ftpWatts: 250, averagePower: 200, normalizedPower: null, intensityFactor: null, trainingStressScore: null, workKilojoules: 8, averageHeartRate: null, maximumHeartRate: null, averageCadence: null, maximumCadence: null }
    expect(figures(base).trainingStress.note).toBe('Ride under 1 min')
    expect(figures({ ...base, duration: 600, powerCoverage: 0.9, workKilojoules: null }).work.note).toBe('Incomplete power data')
  })
})
