// The energy a ride has spent, read from the trainer's power over the ride's 1 Hz samples. Ported
// from the Swift RideEnergy. It is the one calorie computation: the ride screen's Calories tile
// adds samples as they arrive, and a saved ride's figures (History, Completion, the FIT file) read
// the saved samples through `RideEnergy.fromSamples`, so every figure for a ride agrees.
//
// Calories come from mechanical work, never from heart rate or weight:
//
//     work (kJ)  = sum of power (W) x seconds / 1000
//     energy     = work / gross efficiency            (what the body spends to produce it)
//     kcal       = energy (kJ) / 4.184
//
// The gross efficiency is 24 %, the middle of the 20-25 % that cycling studies report for trained
// riders. Since 4.184 x 0.24 is almost exactly 1, a ride's kilocalories come out within half a
// percent of its kilojoules of work, the rule of thumb cyclists use.
//
// The time model is the ride summary's: a sample covers the seconds since the previous one and
// carries its own reading; samples that do not advance the workout clock were taken while paused
// and add nothing; a spacing above `maximumSampleSpacing` (the app was suspended) is time without a
// power reading, which is left out, never filled in from the next reading.

/** The longest spacing between samples that still counts as the 1 Hz stream (`RideSummaryMetrics.maximumSampleSpacing`). */
export const maximumSampleSpacing = 2

export class RideEnergy {
  /** What share of the energy the body spends reaches the pedals. */
  static readonly grossEfficiency = 0.24
  /** Joules in a kilocalorie. */
  static readonly joulesPerKilocalorie = 4_184

  /** The kilocalories a ride's mechanical work, in joules, costs the body. */
  static kilocalories(workJoules: number): number {
    return Math.max(0, workJoules) / RideEnergy.grossEfficiency / RideEnergy.joulesPerKilocalorie
  }

  /** The energy of a recorded ride, from the samples it saved. */
  static fromSamples(samples: readonly { power?: number | null | undefined; elapsed?: number | null | undefined }[]): RideEnergy {
    const energy = new RideEnergy()
    for (const sample of samples) {
      if (sample.elapsed === undefined || sample.elapsed === null) continue
      energy.add(sample.power, sample.elapsed)
    }
    return energy
  }

  /** The mechanical work so far, in joules. */
  workJoules = 0
  /** Whether any second of the ride has carried a power reading. */
  hasPower = false
  private lastElapsed: number | undefined

  /** Takes the next 1 Hz sample: the power read (absent without a reading) at the workout clock's `elapsed` seconds. */
  add(power: number | null | undefined, elapsed: number): void {
    if (!Number.isFinite(elapsed)) return
    if (this.lastElapsed === undefined) {
      this.lastElapsed = elapsed
      return
    }
    const seconds = elapsed - this.lastElapsed
    // A sample that does not advance the workout clock was taken while paused.
    if (!(seconds > 0)) return
    this.lastElapsed = elapsed
    if (seconds > maximumSampleSpacing || power === null || power === undefined || !Number.isFinite(power)) return
    this.workJoules += Math.max(0, power) * seconds
    this.hasPower = true
  }

  /** The kilocalories spent so far; undefined until a second of the ride has carried power. */
  get kilocalories(): number | undefined {
    return this.hasPower ? RideEnergy.kilocalories(this.workJoules) : undefined
  }
}
