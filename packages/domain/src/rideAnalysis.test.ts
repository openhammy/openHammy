// Figures counted by hand: one sample per elapsed second from 0, so each sample after the first covers one
// second at its own reading (the ride page's time model, see rideChart.test.ts).
import { describe, expect, it } from 'vitest'
import { type AnalysisSample, analysisEnd, bestAverages, downsample, maximumAnalysisBins } from './rideAnalysis'

type Reading = number | null

function ride(power: readonly Reading[], extra: { cadence?: (second: number) => Reading; heartRate?: (second: number) => Reading; elapsed?: (second: number) => number } = {}): AnalysisSample[] {
  return power.map((reading, second) => ({
    power: reading,
    targetPower: null,
    cadence: extra.cadence?.(second) ?? null,
    heartRate: extra.heartRate?.(second) ?? null,
    elapsed: extra.elapsed?.(second) ?? second,
  }))
}

const repeat = <Value>(value: Value, count: number): Value[] => Array.from({ length: count }, () => value)

describe('downsample', () => {
  it('averages the readings of each bin, weighted by the seconds they cover', () => {
    // Samples 0...30: the sample at second 0 covers nothing, so the first 15 s bin holds samples 1...15.
    const samples = ride([0, ...repeat(100, 15), ...repeat(200, 15)], { cadence: (second) => (second === 0 ? null : 80 + (second > 15 ? 10 : 0)) })
    const { bins, end, nextStart } = downsample(samples, { binSeconds: 15, heartRate: false })
    expect(end).toBe(30)
    expect(bins).toEqual([
      { time: 0, power: 100, targetPower: null, cadence: 80, heartRate: null },
      { time: 15, power: 200, targetPower: null, cadence: 90, heartRate: null },
    ])
    expect(nextStart).toBeNull()
  })

  it('leaves heart rate out unless it is asked for, and has it when it is', () => {
    const samples = ride(repeat(150, 11), { heartRate: () => 140 })
    expect(downsample(samples, { binSeconds: 5, heartRate: false }).bins.map((bin) => bin.heartRate)).toEqual([null, null])
    expect(downsample(samples, { binSeconds: 5, heartRate: true }).bins.map((bin) => bin.heartRate)).toEqual([140, 140])
  })

  it('gives a bin without a reading no power rather than 0 W', () => {
    // Seconds 6...10 carry no power reading: the second 5 s bin has none, the first has 100.
    const samples = ride([0, 100, 100, 100, 100, 100, null, null, null, null, null])
    const { bins } = downsample(samples, { binSeconds: 5, heartRate: false })
    expect(bins.map((bin) => bin.power)).toEqual([100, null])
  })

  it('leaves out the time a ride was paused, and a gap in the clock carries no reading', () => {
    // Elapsed: 0 1 2 2 2 3, so the two samples that repeat 2 were taken paused. A 5 s jump to 8 is ridden time without readings.
    const samples = ride([100, 100, 100, 400, 400, 100, 100], { elapsed: (second) => [0, 1, 2, 2, 2, 3, 8][second]! })
    const { bins, end } = downsample(samples, { binSeconds: 5, heartRate: false })
    expect(end).toBe(8)
    // The first bin holds 3 s of readings at 100 W (the paused 400 W never counts); the second is all gap.
    expect(bins.map((bin) => bin.power)).toEqual([100, null])
  })

  it('starts at a bin boundary and says where the rest begins when the bins run out', () => {
    const samples = ride(repeat(100, 101))
    const first = downsample(samples, { binSeconds: 5, maximum: 4, heartRate: false })
    expect(first.bins.map((bin) => bin.time)).toEqual([0, 5, 10, 15])
    expect(first.nextStart).toBe(20)
    const next = downsample(samples, { binSeconds: 5, startSeconds: 23, maximum: 4, heartRate: false })
    expect(next.bins.map((bin) => bin.time)).toEqual([20, 25, 30, 35])
    const last = downsample(samples, { binSeconds: 5, startSeconds: 95, heartRate: false })
    expect(last.bins.map((bin) => bin.time)).toEqual([95])
    expect(last.nextStart).toBeNull()
  })

  it('never returns more than 2,000 bins, however many are asked for', () => {
    const samples = ride(repeat(100, 3 * 3600 + 1))
    const { bins, nextStart } = downsample(samples, { binSeconds: 5, maximum: 10_000, heartRate: false })
    expect(bins).toHaveLength(maximumAnalysisBins)
    expect(nextStart).toBe(maximumAnalysisBins * 5)
  })

  it('refuses a bin length other than 5, 15 or 30 seconds', () => {
    expect(() => downsample(ride([100, 100]), { binSeconds: 10, heartRate: false })).toThrow(RangeError)
  })

  it('has no bins for a ride with no clock or no length', () => {
    expect(downsample([], { binSeconds: 5, heartRate: false })).toEqual({ bins: [], end: 0, nextStart: null })
    expect(analysisEnd(ride([100]))).toBe(0)
  })
})

describe('bestAverages', () => {
  it('finds the best window of each length and where it starts', () => {
    // 10 s at 100 W, 20 s at 300 W, 10 s at 100 W (sample 0 covers nothing, then one sample per second).
    const samples = ride([100, ...repeat(100, 10), ...repeat(300, 20), ...repeat(100, 10)])
    const [five, sixty, ten] = bestAverages(samples, [5, 60, 10])
    expect(five).toEqual({ seconds: 5, watts: 300, startSeconds: 10 })
    // Only 40 s were ridden: there is no minute.
    expect(sixty).toEqual({ seconds: 60, watts: null, startSeconds: null })
    expect(ten).toEqual({ seconds: 10, watts: 300, startSeconds: 10 })
  })

  it('averages a window that straddles two efforts', () => {
    // 20 s at 100 W then 20 s at 200 W: the best 30 s is 10 s at 100 and 20 s at 200 = (1000 + 4000) / 30.
    const samples = ride([100, ...repeat(100, 20), ...repeat(200, 20)])
    const [best] = bestAverages(samples, [30])
    expect(best!.startSeconds).toBe(10)
    expect(best!.watts).toBeCloseTo(5000 / 30, 9)
  })

  it('counts a window only if readings cover nine tenths of it, and averages the readings it has', () => {
    // 20 s with every 10th second missing (2 of 20 = 90% covered): counts. With 3 missing it does not.
    const nine = ride([0, ...Array.from({ length: 20 }, (_, index) => (index % 10 === 9 ? null : 200))])
    expect(bestAverages(nine, [20])[0]).toEqual({ seconds: 20, watts: 200, startSeconds: 0 })
    const eight = ride([0, ...Array.from({ length: 20 }, (_, index) => (index === 3 || index === 9 || index === 15 ? null : 200))])
    expect(bestAverages(eight, [20])[0]).toEqual({ seconds: 20, watts: null, startSeconds: null })
  })

  it('leaves paused time out of the window', () => {
    // 10 s at 100 W, 5 samples taken paused at 500 W, then 10 s at 100 W: the paused seconds are not ridden.
    const power = [100, ...repeat(100, 10), ...repeat(500, 5), ...repeat(100, 10)]
    const samples = ride(power, { elapsed: (second) => (second <= 10 ? second : second <= 15 ? 10 : second - 5) })
    expect(bestAverages(samples, [20])[0]).toEqual({ seconds: 20, watts: 100, startSeconds: 0 })
  })

  it('has no best for a ride without power, or without any length', () => {
    expect(bestAverages(ride(repeat(null, 30)), [5])[0]).toEqual({ seconds: 5, watts: null, startSeconds: null })
    expect(bestAverages([], [5])[0]).toEqual({ seconds: 5, watts: null, startSeconds: null })
  })

  it('answers the five lengths of a power curve by default', () => {
    expect(bestAverages(ride(repeat(100, 4000))).map((best) => [best.seconds, best.watts])).toEqual([
      [5, 100],
      [60, 100],
      [300, 100],
      [1200, 100],
      [3600, 100],
    ])
  })
})
