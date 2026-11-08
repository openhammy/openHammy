// Ported one to one from the Swift suite RideEnergyTests (10 cases): the ride screen's calories,
// mechanical work from the trainer's power over the ride, at a gross efficiency of 24 %. Each case
// keeps its Swift name and its figures.
import { describe, expect, it } from 'vitest'
import { RideEnergy } from './energy'

describe('RideEnergyTests', () => {
  /** `seconds` of 1 Hz samples at `power`, from the energy's last sample on. */
  function ride(energy: RideEnergy, from: number, seconds: number, power: number | undefined): void {
    for (let second = 1; second <= Math.max(1, seconds); second += 1) energy.add(power, from + second)
  }

  // MARK: The formula

  it('aKilojouleOfWorkCostsAboutAKilocalorie', () => {
    const oneKilojoule = RideEnergy.kilocalories(1_000)
    expect(Math.abs(oneKilojoule - 1_000 / 0.24 / 4_184)).toBeLessThan(1e-12)
    expect(Math.abs(oneKilojoule - 0.9959)).toBeLessThan(0.0001)
  })

  it('anHourAtTwoHundredWattsIsAboutSevenHundredAndSixteenKilocalories', () => {
    // 200 W for an hour is 720 kJ of work, which at 24 % efficiency is 3,000 kJ, 717 kcal.
    const work = 200 * 3_600
    expect(Math.round(RideEnergy.kilocalories(work))).toBe(717)
  })

  it('noWorkIsNoEnergyAndAFaultIsNeverNegative', () => {
    expect(RideEnergy.kilocalories(0)).toBe(0)
    expect(RideEnergy.kilocalories(-50)).toBe(0)
  })

  // MARK: Showing nothing until there is power

  it('thereIsNoFigureBeforeAnyPower', () => {
    const energy = new RideEnergy()
    expect(energy.kilocalories).toBeUndefined()
    energy.add(180, 0)
    expect(energy.kilocalories, 'the first sample has no seconds behind it yet').toBeUndefined()
    const silent = new RideEnergy()
    ride(silent, 0, 30, undefined)
    expect(silent.kilocalories, 'a ride without power never reads 0 kcal').toBeUndefined()
  })

  it('aZeroReadingIsPowerAndCountsAsNoWork', () => {
    const energy = new RideEnergy()
    energy.add(0, 0)
    ride(energy, 0, 5, 0)
    expect(energy.kilocalories).toBe(0)
  })

  // MARK: Counting seconds

  it('eachSampleCountsTheSecondsSinceThePreviousOne', () => {
    const energy = new RideEnergy()
    energy.add(200, 0)
    ride(energy, 0, 10, 200)
    expect(energy.workJoules).toBe(2_000)
    expect(Math.abs((energy.kilocalories ?? 0) - 2_000 / 0.24 / 4_184)).toBeLessThan(1e-9)
  })

  it('pausedTimeAddsNothing', () => {
    const energy = new RideEnergy()
    energy.add(200, 0)
    ride(energy, 0, 10, 200)
    // Paused: the workout clock stands still while samples keep arriving.
    for (let count = 0; count < 30; count += 1) energy.add(250, 10)
    expect(energy.workJoules).toBe(2_000)
    ride(energy, 10, 5, 100)
    expect(energy.workJoules, 'work resumes from where the clock stopped').toBe(2_500)
  })

  it('aGapBetweenSamplesIsNotFilledIn', () => {
    const energy = new RideEnergy()
    energy.add(200, 0)
    ride(energy, 0, 10, 200)
    // The app was suspended for a minute: those seconds carry no reading.
    energy.add(300, 70)
    expect(energy.workJoules).toBe(2_000)
    energy.add(300, 71)
    expect(energy.workJoules).toBe(2_300)
  })

  it('aMissedReadingBetweenSamplesLeavesThatSecondOut', () => {
    const energy = new RideEnergy()
    energy.add(200, 0)
    energy.add(200, 1)
    energy.add(undefined, 2)
    energy.add(200, 3)
    expect(energy.workJoules, 'the second with no reading is not estimated').toBe(400)
  })

  it('nonsenseReadingsAreIgnored', () => {
    const energy = new RideEnergy()
    energy.add(200, 0)
    energy.add(Number.NaN, 1)
    energy.add(Number.POSITIVE_INFINITY, 2)
    energy.add(-40, 3)
    energy.add(200, Number.NaN)
    expect(energy.workJoules).toBe(0)
  })
})
