// Virtual gears for a ride where the rider sets the resistance (a free ride). The trainer stays in
// FTMS simulation, so gears work on any trainer openHammy controls, with no Zwift hardware or app.
//
// A gear is a ratio from Zwift's table of 24. The trainer's real speed and cadence give the ratio it
// really runs at; a gear is that real ratio scaled to the gear's, and the road steepness is worked
// out so the rider's power at 90 rpm is 50 W in gear 1 up to 1000 W in gear 24. Without
// speed or cadence, a gear is a plain road steepness instead, and a trainer that only takes
// resistance levels maps the gears onto its levels.

import { type Capabilities, type FreeRideRelease, simulationRollingResistance, simulationWindResistance } from './ftms'

export const gearCount = 24

/** Zwift's gear ratios, gear 1 first. */
export const gearRatios: readonly number[] = [
  0.75, 0.87, 0.99, 1.11, 1.23, 1.38, 1.53, 1.68, 1.86, 2.04, 2.22, 2.4, 2.61, 2.82, 3.03, 3.24, 3.49, 3.74, 3.99, 4.24, 4.54,
  4.84, 5.14, 5.49,
]

/** The gear that is the flat road when gears are plain road steepness. */
export const flatGear = 4

/** Each shift changes the road by this much without speed or cadence, in 0.01 %: gear 1 is -1.5 %, gear 24 is +10 %. */
const steepnessPerGear = 50

const wheelCircumference = 2.096
/** Rider and bike, in kg: the trainer's own figure is not known to the page. */
const systemMass = 80
const gravity = 9.81
/** The rolling and wind resistance `releaseCommand` sends, in their own units: 0.0001 and 0.01 kg/m. */
const rollingResistance = simulationRollingResistance / 10_000
const windResistance = simulationWindResistance / 100

const minimumCadence = 40
const smoothing = 0.2
/** Road steepness limits in 0.01 %, kept inside what trainers accept. */
const steepest = 2000
const gentlest = -1000

/** A change of road steepness smaller than this (0.05 %) is not worth a command. */
const smallestGradeChange = 5
/** Gear commands that follow the trainer's speed are at least this far apart, in seconds. */
const commandSpacing = 1

/** How the trainer takes a gear: a road steepness, or a resistance level in 0.1 steps on its grid of `increment`. */
export type GearTrainer = { kind: 'simulation' } | { kind: 'resistance'; lowest: number; highest: number; increment: number }

/** The gear mapping of a trainer; undefined when it cannot be released from ERG (a read-only trainer). */
export function gearTrainerOf(capabilities: Capabilities, release: FreeRideRelease | undefined): GearTrainer | undefined {
  if (release === undefined) return undefined
  if (release.kind === 'simulation') return { kind: 'simulation' }
  const range = capabilities.resistance
  const increment = range?.increment ?? 1
  const highest = Math.max(release.level, range?.highest ?? release.level)
  return { kind: 'resistance', lowest: release.level, highest, increment }
}

/** The ratio the trainer really runs at, from its speed in m/s and cadence in rpm; undefined when either is missing or implausible. */
export function realRatio(speed: number | undefined, cadence: number | undefined): number | undefined {
  if (speed === undefined || cadence === undefined || !(speed > 0) || !(cadence >= minimumCadence)) return undefined
  const ratio = speed / ((cadence / 60) * wheelCircumference)
  return ratio >= 0.3 && ratio <= 12 ? ratio : undefined
}

/** The gear (1...24) whose ratio is nearest to `ratio`. */
export function nearestGear(ratio: number): number {
  let best = 1
  for (let gear = 2; gear <= gearCount; gear += 1) {
    if (Math.abs((gearRatios[gear - 1] as number) - ratio) < Math.abs((gearRatios[best - 1] as number) - ratio)) best = gear
  }
  return best
}

/** The power a gear asks at 90 rpm, in watts: gear 1 and gear 24 are these, the gears between follow a power law in the ratio. */
const lightestPower = 50
const heaviestPower = 1000
const referenceCadence = 90
/** The trainer's measured pull-back: at 90 rpm a rider on one trainer rode 87 W where the flat-road formula said 14 W and 440 W where it said 155 W, so its power was about 52 W + 2.5 times the formula's. */
const trainerOffset = 52
const trainerGain = 2.5

/** What the gear asks of the rider, in watts, at the virtual speed `virtual` (m/s): the power law through gear 1 and gear 24 at 90 rpm. */
function gearPower(virtual: number): number {
  const slowest = (gearRatios[0] as number) * (referenceCadence / 60) * wheelCircumference
  const exponent = Math.log(heaviestPower / lightestPower) / Math.log((gearRatios[gearCount - 1] as number) / (gearRatios[0] as number))
  return lightestPower * (virtual / slowest) ** exponent
}

/**
 * The road steepness, in 0.01 %, that makes the rider's effort at the trainer's real `speed` (m/s)
 * what `gear` asks: 50 W in gear 1 to 1000 W in gear 24 at 90 rpm, scaled with the speed the gear would
 * have at the rider's cadence. The trainer's own rolling and wind power at the real speed and its measured
 * pull-back are taken off, and what is left is carried by the weight of rider and bike.
 */
export function gradeForGear(gear: number, ratio: number, speed: number): number {
  const weight = systemMass * gravity
  const virtual = (speed * (gearRatios[gear - 1] as number)) / ratio
  const formulaPower = (gearPower(virtual) - trainerOffset) / trainerGain
  const surplus = speed === 0 ? 0 : formulaPower / speed - weight * rollingResistance - windResistance * speed ** 2
  return Math.max(gentlest, Math.min(steepest, Math.round((surplus / weight) * 10_000)))
}

export function steepnessForGear(gear: number): number {
  return (gear - flatGear) * steepnessPerGear
}

/** The raw level (0.1 steps) of a resistance-only trainer for `gear`, on its grid: gear 1 is its lowest, gear 24 its highest level. */
export function levelForGear(gear: number, trainer: { lowest: number; highest: number; increment: number }): number {
  const steps = Math.floor((trainer.highest - trainer.lowest) / trainer.increment)
  return trainer.lowest + Math.round(((gear - 1) / (gearCount - 1)) * steps) * trainer.increment
}

/**
 * The rider's gear. Until the first shift nothing is sent: the trainer stays on the flat road the
 * release set, and the gear shown is the one nearest the ratio the trainer really runs at.
 */
export class GearControl {
  private estimate: number | undefined
  private lockedRatio: number | undefined
  private shifted = false
  private current = flatGear
  private lastGrade: number | undefined
  private lastSentAt: number | undefined

  /** The rider has shifted at least once, so gear commands replace the flat-road release. */
  get hasShifted(): boolean {
    return this.shifted
  }

  /** Learns the real ratio from the trainer's readings; it stops at the first shift. */
  observe(speed: number | undefined, cadence: number | undefined): void {
    if (this.shifted) return
    const ratio = realRatio(speed, cadence)
    if (ratio === undefined) return
    this.estimate = this.estimate === undefined ? ratio : this.estimate + smoothing * (ratio - this.estimate)
  }

  /** The gear now: the rider's after a shift, otherwise where the trainer's real ratio puts them. */
  gear(trainer: GearTrainer): number {
    if (this.shifted) return this.current
    if (trainer.kind === 'resistance') return 1
    return this.estimate === undefined ? flatGear : nearestGear(this.estimate)
  }

  /** Shifts by `delta` gears; the new gear, or undefined at the end of the range. */
  shift(delta: number, trainer: GearTrainer): number | undefined {
    const from = this.gear(trainer)
    const to = from + delta
    if (to < 1 || to > gearCount) return undefined
    if (!this.shifted) {
      this.shifted = true
      this.lockedRatio = trainer.kind === 'simulation' ? this.estimate : undefined
    }
    this.current = to
    return to
  }

  /** The command for the current gear; undefined before the first shift. */
  command(trainer: GearTrainer, speed: number | undefined): FreeRideRelease | undefined {
    if (!this.shifted) return undefined
    if (trainer.kind === 'resistance') return { kind: 'resistance', level: levelForGear(this.current, trainer) }
    if (this.lockedRatio === undefined) return { kind: 'simulation', grade: steepnessForGear(this.current) }
    return { kind: 'simulation', grade: gradeForGear(this.current, this.lockedRatio, speed ?? 0) }
  }

  /** Notes that `command` was sent at `now` (seconds), for `follow`. */
  sent(command: FreeRideRelease, now: number): void {
    this.lastGrade = command.kind === 'simulation' ? (command.grade ?? 0) : undefined
    this.lastSentAt = now
  }

  /**
   * A new command when the trainer's speed has moved the road steepness the gear needs, at most
   * once a second; undefined when nothing needs sending. Only ratio gears follow the speed.
   */
  follow(trainer: GearTrainer, speed: number | undefined, now: number): FreeRideRelease | undefined {
    if (this.lockedRatio === undefined || trainer.kind !== 'simulation') return undefined
    if (this.lastSentAt !== undefined && now - this.lastSentAt < commandSpacing) return undefined
    const command = this.command(trainer, speed)
    if (command?.kind !== 'simulation') return undefined
    if (this.lastGrade !== undefined && Math.abs((command.grade ?? 0) - this.lastGrade) < smallestGradeChange) return undefined
    return command
  }
}
