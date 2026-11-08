// What a workout asks for, computed from its targets at a given FTP: the planned load shown before a
// ride. A port of `WorkoutPlannedMetrics.swift`; it is a deterministic calculation from the workout,
// not a guess about the rider.
//
// The planned normalised power is the fourth root of the time-weighted mean of the targets' fourth
// powers, integrated exactly over ramps. A figure that needs watts or an FTP the caller does not have
// is `null`, never 0: relative workouts need an FTP for watts, and absolute workouts need one for IF
// and TSS.

import { roundHalfAway } from './format'
import {
  type FlatStep,
  type FlattenedWorkout,
  type TargetMode,
  type Workout,
  WorkoutError,
  flatten,
} from './workout'

export interface PlannedMetrics {
  /** Planned seconds, with every repeat expanded. */
  readonly duration: number
  readonly ftpWatts: number | null
  /** Null while an FTP is needed and not set. */
  readonly intensityFactor: number | null
  readonly trainingStressScore: number | null
  /** The highest target in watts; null while an FTP is needed and not set. */
  readonly peakWatts: number | null
  readonly mode: TargetMode
  /** IF to two decimals, TSS, watts and seconds to whole numbers, halves away from zero. */
  readonly displayed: {
    readonly duration: number
    readonly intensityFactor: number | null
    readonly trainingStressScore: number | null
    readonly peakWatts: number | null
  }
}

/** A step's highest target: a steady target, or the higher end of a ramp. */
function top(step: FlatStep): number {
  return step.target.kind === 'steady' ? step.target.value : Math.max(step.target.from, step.target.to)
}

function wattsScale(mode: TargetMode, ftpWatts: number | null): number | null {
  return mode === 'relative' ? ftpWatts : 1
}

/** `ftpWatts` is the rider's entered FTP, or null when none is set. Throws for a workout that can't be ridden. */
export function plannedMetrics(workout: Workout, ftpWatts: number | null): PlannedMetrics {
  if (ftpWatts !== null && !(Number.isFinite(ftpWatts) && ftpWatts > 0)) throw new WorkoutError('invalidFTP')
  return plannedMetricsOf(flatten(workout), ftpWatts)
}

export function plannedMetricsOf(flat: FlattenedWorkout, ftpWatts: number | null): PlannedMetrics {
  let sum = 0
  for (const step of flat.steps) {
    if (step.target.kind === 'steady') {
      sum += step.seconds * step.target.value ** 4
    } else {
      // The mean of x⁴ along a straight line from `from` to `to`; exact when they are equal.
      const { from, to } = step.target
      sum += (step.seconds * (from ** 4 + from ** 3 * to + from ** 2 * to ** 2 + from * to ** 3 + to ** 4)) / 5
    }
  }
  const fourthPowerMean = sum / flat.totalSeconds
  const normalized = fourthPowerMean ** 0.25
  const peak = flat.steps.reduce((highest, step) => Math.max(highest, top(step)), 0)

  const intensity = flat.mode === 'relative' ? normalized : ftpWatts === null ? null : normalized / ftpWatts
  const stress = intensity === null ? null : (flat.totalSeconds / 3600) * intensity * intensity * 100
  const scale = wattsScale(flat.mode, ftpWatts)
  const peakWatts = scale === null ? null : peak * scale

  // Every figure must stay a finite whole number when rounded for display.
  for (const figure of [flat.totalSeconds, normalized, intensity, stress, peakWatts]) {
    if (figure !== null && !(Number.isFinite(figure) && figure < 9.2e18)) throw new WorkoutError('arithmeticOverflow')
  }

  return {
    duration: flat.totalSeconds,
    ftpWatts,
    intensityFactor: intensity,
    trainingStressScore: stress,
    peakWatts,
    mode: flat.mode,
    displayed: {
      duration: roundHalfAway(flat.totalSeconds),
      intensityFactor: intensity === null ? null : roundHalfAway(intensity * 100) / 100,
      trainingStressScore: stress === null ? null : roundHalfAway(stress),
      peakWatts: peakWatts === null ? null : roundHalfAway(peakWatts),
    },
  }
}
