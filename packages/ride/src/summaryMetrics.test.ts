// Ported one to one from the Swift suite RideSummaryMetricsTests (13 cases). Expected values are
// worked out by hand from the formulas (NP = fourth root of the mean fourth power of the 30 s
// rolling average; IF = NP / ride FTP; TSS = duration × NP × IF / (FTP × 3600) × 100; work =
// Σ watts × seconds / 1000) and cross-checked with an independent per-second script.
//
// One case differs in how the ride is saved: the Swift case writes it to a journal file and reads
// it back, and the journal's file format is a later slice, so here the saved ride is the record.
import { describe, expect, it } from 'vitest'
import type { RideSampleEntry } from './recorder'
import { type Optional, rideOf, rideSample } from './rideFixtures'
import { type Figure, type RideRecord, RideSummaryMetrics, figureValue } from './summary'

/** One sample per elapsed second starting at 0, so N+1 samples cover N seconds. */
function ride(power: readonly Optional[], options: { ftp?: number; heartRate?: (second: number) => Optional; cadence?: (second: number) => Optional } = {}): RideRecord {
  const { ftp = 250, heartRate = () => undefined, cadence = () => undefined } = options
  return rideFromSamples(
    power.map((reading, second) => rideSample(1_000 + second, { power: reading, cadence: cadence(second), heartRate: heartRate(second), elapsed: second })),
    ftp,
  )
}

function rideFromSamples(samples: readonly RideSampleEntry[], ftp = 250): RideRecord {
  return rideOf({ samples, ftpWatts: ftp })
}

const unavailable = (reason: 'noPower' | 'incompletePower' | 'tooShort' | 'noFTP'): Figure => ({ unavailable: reason })
const repeat = <Value>(value: Value, count: number): Value[] => Array.from({ length: count }, () => value)
const close = (value: number | undefined, expected: number, tolerance: number): boolean => value !== undefined && Math.abs(value - expected) < tolerance

describe('RideSummaryMetricsTests', () => {
  /** 200 W for an hour is 720 kJ of work, 717 kcal at 24 % gross efficiency. */
  it('caloriesComeFromPowerAtGrossEfficiency', () => {
    const m = new RideSummaryMetrics(ride(repeat(200, 3_601)))
    const kcal = m.kilocalories
    expect(kcal !== undefined && Math.abs(kcal - 720_000 / 0.24 / 4_184) < 1e-6).toBe(true)
    expect(kcal === undefined ? undefined : Math.round(kcal)).toBe(717)
  })

  it('caloriesArePresentForARideWithGapsAndAbsentWithoutPower', () => {
    // Under 95 % coverage the work figure has no value; calories keep a measured lower bound.
    const gappy = new RideSummaryMetrics(ride(Array.from({ length: 121 }, (_, second) => (second >= 40 && second <= 49 ? undefined : 200))))
    expect(figureValue(gappy.workKilojoules)).toBeUndefined()
    expect(gappy.kilocalories !== undefined && Math.abs(gappy.kilocalories - 22_000 / 0.24 / 4_184) < 1e-6).toBe(true)
    expect(new RideSummaryMetrics(ride(repeat(undefined, 60))).kilocalories).toBeUndefined()
  })

  it('steadyRide', () => {
    // One hour at 200 W against a 250 W FTP: NP 200, IF 0.8, TSS 3600 × 200 × 0.8 / 900000 × 100 = 64.
    const m = new RideSummaryMetrics(ride(repeat(200, 3_601)))
    expect(m.duration === 3_600 && m.powerCoverage === 1).toBe(true)
    expect(m.averagePower).toBe(200)
    expect(close(figureValue(m.normalizedPower), 200, 1e-9)).toBe(true)
    expect(close(figureValue(m.intensityFactor), 0.8, 1e-9)).toBe(true)
    expect(close(figureValue(m.trainingStressScore), 64, 1e-9)).toBe(true)
    expect(close(figureValue(m.workKilojoules), 720, 1e-9)).toBe(true)
  })

  it('intervalRideNormalisesAboveItsAverage', () => {
    // Seconds 1...60 at 100 W then 61...120 at 300 W: work 24 kJ. Rolling averages: 100 W for
    // seconds 30...60 (31 windows), 100 + 20j/3 for j = 1...29 (the ramp), 300 W for 90...120
    // (31 windows): (31·100⁴ + 68 557 775 802.47 + 31·300⁴) / 91 = 3 546 788 745.08; its fourth
    // root is NP = 244.0388 W, IF = 0.97616 and TSS = 120 × 244.0388 × 0.97616 / 900000 × 100 = 3.1763.
    const m = new RideSummaryMetrics(ride([...repeat(100, 61), ...repeat(300, 60)], { heartRate: (second) => (second <= 60 ? 120 : 160), cadence: (second) => (second % 2 === 0 ? 80 : 100) }))
    expect(m.duration).toBe(120)
    expect(close(m.averagePower, 24_100 / 121, 1e-9)).toBe(true) // 121 samples
    expect(close(figureValue(m.workKilojoules), 24, 1e-9)).toBe(true)
    expect(close(figureValue(m.normalizedPower), 244.0388, 1e-3)).toBe(true)
    expect(close(figureValue(m.intensityFactor), 0.97616, 1e-5)).toBe(true)
    expect(close(figureValue(m.trainingStressScore), 3.1763, 1e-4)).toBe(true)
    expect(m.maximumHeartRate === 160 && m.maximumCadence === 100).toBe(true)
    expect(close(m.averageHeartRate, 16_920 / 121, 1e-9)).toBe(true)
    expect(close(m.averageCadence, 10_880 / 121, 1e-9)).toBe(true)
  })

  it('dropoutAtTheThresholdKeepsLoadAndIgnoresMissingSecondsInsteadOfZeroFilling', () => {
    // 100 s at 200 W with 5 s without a reading is exactly 95% coverage. Zero-filling the gap
    // would pull NP below 200 W; skipping it leaves NP 200 W. Work counts only the 95 recorded
    // seconds (19 kJ, not 20); TSS uses the full 100 s: 100 × 200 × 0.8 / 900000 × 100 = 1.7778.
    const power: Optional[] = repeat(200, 101)
    for (let second = 40; second <= 44; second += 1) power[second] = undefined
    const m = new RideSummaryMetrics(ride(power))
    expect(m.duration === 100 && m.powerCoverage === 0.95).toBe(true)
    expect(close(figureValue(m.normalizedPower), 200, 1e-9)).toBe(true)
    expect(close(figureValue(m.trainingStressScore), 1.7778, 1e-4)).toBe(true)
    expect(close(figureValue(m.workKilojoules), 19, 1e-9)).toBe(true)
  })

  it('dropoutBelowTheThresholdMakesLoadUnavailable', () => {
    const power: Optional[] = repeat(200, 101)
    for (let second = 40; second <= 45; second += 1) power[second] = undefined // 94 of 100 seconds
    const m = new RideSummaryMetrics(ride(power))
    expect(m.powerCoverage).toBe(0.94)
    expect(m.normalizedPower).toEqual(unavailable('incompletePower'))
    expect(m.intensityFactor).toEqual(unavailable('incompletePower'))
    expect(m.trainingStressScore).toEqual(unavailable('incompletePower'))
    expect(m.workKilojoules).toEqual(unavailable('incompletePower'))
    expect(m.averagePower === 200 && m.duration === 100).toBe(true)
  })

  it('secondsWithNoSamplesAreUncoveredNotFilledIn', () => {
    // The app was suspended between 40 s and 46 s: one sample arrives for 6 s of riding.
    const samples = Array.from({ length: 101 }, (_, second) => second)
      .filter((second) => !(second >= 41 && second <= 45))
      .map((second) => rideSample(second, { power: 200, elapsed: second }))
    const m = new RideSummaryMetrics(rideFromSamples(samples))
    expect(m.duration === 100 && m.powerCoverage === 0.94).toBe(true)
    expect(m.normalizedPower).toEqual(unavailable('incompletePower'))
  })

  it('pausedSecondsAreLeftOutOfEveryFigure', () => {
    // 30 s riding at 200 W / 140 bpm, 20 s paused (the workout clock stands still while the rider
    // kept being sampled at 40 W / 190 bpm), then 30 s more at 200 W. The pause is not ride time.
    const samples: RideSampleEntry[] = []
    const add = (elapsed: number, power: number, heartRate: number): void => {
      samples.push(rideSample(1_000 + samples.length, { power, heartRate, elapsed }))
    }
    for (let second = 0; second <= 30; second += 1) add(second, 200, 140)
    for (let count = 0; count < 20; count += 1) add(30, 40, 190)
    for (let second = 31; second <= 60; second += 1) add(second, 200, 140)
    const m = new RideSummaryMetrics(rideFromSamples(samples))
    expect(m.duration === 60 && m.powerCoverage === 1).toBe(true)
    expect(m.averagePower === 200 && m.averageHeartRate === 140 && m.maximumHeartRate === 140).toBe(true)
    expect(close(figureValue(m.normalizedPower), 200, 1e-9)).toBe(true)
    expect(close(figureValue(m.workKilojoules), 12, 1e-9)).toBe(true)
  })

  it('simulatedRideWithNoReadingsHasNoPowerFiguresAndNothingElse', () => {
    const m = new RideSummaryMetrics(ride(repeat(undefined, 121)))
    expect(m.duration === 120 && m.powerCoverage === 0).toBe(true)
    expect(m.averagePower === undefined && m.averageHeartRate === undefined && m.maximumHeartRate === undefined).toBe(true)
    expect(m.averageCadence === undefined && m.maximumCadence === undefined).toBe(true)
    for (const figure of [m.normalizedPower, m.intensityFactor, m.trainingStressScore, m.workKilojoules]) expect(figure).toEqual(unavailable('noPower'))
  })

  it('rideWithoutHeartRateKeepsPowerAndCadenceFigures', () => {
    const m = new RideSummaryMetrics(ride(repeat(250, 121), { cadence: (second) => (second % 3 === 0 ? undefined : second % 3 === 1 ? 80 : 100) }))
    expect(m.averageHeartRate === undefined && m.maximumHeartRate === undefined).toBe(true)
    expect(m.maximumCadence === 100 && close(m.averageCadence, 90, 1e-9)).toBe(true)
    expect(close(figureValue(m.intensityFactor), 1, 1e-9)).toBe(true)
    expect(close(figureValue(m.trainingStressScore), 120 / 36, 1e-9)).toBe(true)
  })

  it('shortRideHasWorkButNoLoadFigures', () => {
    const under = new RideSummaryMetrics(ride(repeat(200, 60))) // 59 s
    expect(under.duration).toBe(59)
    expect(under.normalizedPower).toEqual(unavailable('tooShort'))
    expect(under.intensityFactor).toEqual(unavailable('tooShort'))
    expect(under.trainingStressScore).toEqual(unavailable('tooShort'))
    expect(close(figureValue(under.workKilojoules), 11.8, 1e-9)).toBe(true)
    const exactly = new RideSummaryMetrics(ride(repeat(200, 61))) // 60 s
    expect(close(figureValue(exactly.normalizedPower), 200, 1e-9)).toBe(true)
    expect(new RideSummaryMetrics(ride([200])).workKilojoules).toEqual(unavailable('tooShort'))
  })

  it('ftpOnTheRideDecidesIntensityEvenAfterTheProfileFTPChanges', () => {
    // The rider's FTP later rises from 250 W to 300 W; the saved ride still says 250 W, and
    // nothing in the calculation can see the profile. (The Swift case also saves the ride to a
    // journal file and reloads it; the file format is a later slice, so the record stands in.)
    const saved = ride(repeat(200, 121), { ftp: 250 })
    const m = new RideSummaryMetrics(saved)
    expect(m.ftpWatts).toBe(250)
    expect(close(figureValue(m.intensityFactor), 0.8, 1e-9)).toBe(true)
    expect(close(figureValue(m.trainingStressScore), ((120 * 200 * 0.8) / 900_000) * 100, 1e-9)).toBe(true)
    const rescaled = new RideSummaryMetrics(ride(repeat(200, 121), { ftp: 300 }))
    expect(close(figureValue(rescaled.intensityFactor), 2 / 3, 1e-9)).toBe(true)
  })

  it('irregularSampleSpacingStillCoversTheRide', () => {
    // Samples arrive 1.2 s and 0.8 s apart, as scheduling jitter produces; the ride is still 90 s
    // at 200 W: full coverage, NP 200 W and work 18 kJ.
    const tenths = [0]
    while ((tenths.at(-1) as number) < 900) tenths.push((tenths.at(-1) as number) + (tenths.length % 2 === 1 ? 12 : 8))
    const samples = tenths.map((tenth) => tenth / 10).map((second) => rideSample(second, { power: 200, elapsed: second }))
    const m = new RideSummaryMetrics(rideFromSamples(samples))
    expect(Math.abs(m.duration - 90) < 1e-9 && m.powerCoverage === 1).toBe(true)
    expect(close(figureValue(m.normalizedPower), 200, 1e-9)).toBe(true)
    expect(close(figureValue(m.workKilojoules), 18, 1e-9)).toBe(true)
  })
})
