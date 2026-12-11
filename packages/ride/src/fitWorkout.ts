// Encodes a workout as a FIT workout file that head units, trainer apps and openHammy's own importer
// (`fitWorkoutImport.ts`) read. Written by hand like `fit.ts`, with no FIT SDK, and it uses that file's
// `FitWriter`. The file holds, in order, `file_id`, `workout` and one `workout_step` per step, and
// nothing else.
//
// What a step becomes:
//   - A steady step is one time step with a power target. A relative workout writes the target as a
//     percent of FTP (custom values 0 to 1000, which FIT reads as a share of FTP); a fixed-watts
//     workout writes watts plus 1000 (which FIT reads as watts). The target is a band around it of the
//     workout's tolerance, symmetric, so a reader that takes the middle of the band gets the target back
//     to the nearest half unit (half a percent, half a watt).
//   - FIT has no ramp target, so a ramp is sent as one-minute steps (the last may be shorter), each at
//     the mean target of its slice: the same rule the plan sync follows for devices without one.
//   - A repeat is a step that repeats from the index of its first step, with a repeat count in the
//     step's target value; repeats nest.
//   - A cadence is a secondary cadence target: one number as a band of zero width, a range as given.
//   - A name is the step's name; every slice of a ramp carries it. The step's intensity (warm-up,
//     cool-down, recovery, active) follows where it sits and how hard it is.

import { type Cadence, type Step, type Workout, WorkoutError, flatten } from '@openhammy/domain'
import { type FitField, FitWriter, developmentManufacturer, fitField as field, productID } from './fit'

// MARK: Failures

export type FitWorkoutFailureKind =
  /** The document can't be ridden (it doesn't flatten), or a target can't be written. */
  | 'invalidWorkout'
  /** More than 10,000 steps once repeats are played out and ramps are sliced. */
  | 'tooLong'
  /** Repeats nested deeper than 8. */
  | 'nestedTooDeep'
  /** A repeat count outside 1…50. */
  | 'repeatCountOutOfRange'

export class FitWorkoutFailure extends Error {
  readonly kind: FitWorkoutFailureKind

  constructor(kind: FitWorkoutFailureKind) {
    super(fitWorkoutFailureText(kind))
    this.name = 'FitWorkoutFailure'
    this.kind = kind
  }
}

/** What a rider reads when a workout cannot be exported. */
export function fitWorkoutFailureText(kind: FitWorkoutFailureKind): string {
  switch (kind) {
    case 'invalidWorkout':
      return "This workout can't be written to a FIT file."
    case 'tooLong':
      return 'This workout has more than 10,000 steps once its repeats are played out and its ramps are cut into minutes.'
    case 'nestedTooDeep':
      return 'This workout nests repeats deeper than a FIT file from openHammy can.'
    case 'repeatCountOutOfRange':
      return 'This workout has a repeat outside 1 to 50 times.'
  }
}

// MARK: Options

export interface FitWorkoutOptions {
  /** When the file is made: the file's creation time. */
  readonly createdAt?: Date
  /** Shown by tools as the creating product. */
  readonly productName?: string
  /** The rider's FTP, used only to judge how hard a fixed-watts step is (for its intensity). */
  readonly ftpWatts?: number | null
}

/** The part of a library workout the file needs. */
export interface ExportableWorkout {
  readonly id: string
  readonly name: string
  readonly document: Workout
}

// MARK: Layout

/** Global message numbers, field numbers and enum values from the FIT profile that this encoder writes. */
const fit = {
  fileID: 0,
  workout: 26,
  workoutStep: 27,
  messageIndex: 254,
  fileTypeWorkout: 5,
  sportCycling: 2,
  subSportIndoorCycling: 6,
  durationTime: 0,
  durationRepeatUntilStepsComplete: 6,
  /** An open target: the device holds nothing, as in a free ride block. */
  targetOpen: 2,
  targetPower: 4,
  targetCadence: 3,
  intensityActive: 0,
  intensityWarmup: 2,
  intensityCooldown: 3,
  intensityRecovery: 4,
} as const

/** FIT seconds from the Unix epoch to 1989-12-31 00:00:00 UTC. */
const epochOffset = 631_065_600
const maxUint32 = 4_294_967_295
const maximumSteps = 10_000
const maximumDepth = 8
/** The length of the steps a ramp is cut into. */
const sliceSeconds = 60

function serial(id: string): number {
  const bytes = [...new TextEncoder().encode(id)]
  let folded = 0
  bytes.forEach((byte, index) => {
    folded = (folded + byte * (index + 1)) % maxUint32
  })
  return folded === 0 ? 1 : folded
}

// MARK: Steps

/** A time step as the file will hold it. */
interface Slice {
  readonly seconds: number
  /** The target at the middle of the step: a share of FTP, or watts for a fixed-watts workout. */
  readonly target: number
  readonly cadence: Cadence | undefined
  readonly name: string | undefined
  readonly intensity: number
  /** A free ride block: written with an open target, because the rider sets the resistance. */
  readonly free?: true
}

type Node = { readonly kind: 'step'; readonly slice: Slice } | { readonly kind: 'repeat'; readonly times: number; readonly children: readonly Node[] }

/** The one-minute slices of a ramp, each at the mean target of its part of the ramp. */
function rampSlices(seconds: number, from: number, to: number): { seconds: number; target: number }[] {
  const count = Math.ceil(seconds / sliceSeconds)
  if (!Number.isFinite(count) || count > maximumSteps) throw new FitWorkoutFailure('tooLong')
  return Array.from({ length: count }, (_, index) => {
    const start = index * sliceSeconds
    const length = Math.min(sliceSeconds, seconds - start)
    return { seconds: length, target: from + ((to - from) * (start + length / 2)) / seconds }
  })
}

/** How hard a step is for its intensity: a share of FTP, or null when a fixed-watts step has no FTP to be judged against. */
const share = (target: number, relative: boolean, ftpWatts: number | null): number | null => (relative ? target : ftpWatts === null ? null : target / ftpWatts)

const easyBelow = 0.6

function intensityOf(mean: number | null, position: 'first' | 'last' | 'middle'): number {
  if (mean === null || !(mean < easyBelow)) return fit.intensityActive
  if (position === 'first') return fit.intensityWarmup
  if (position === 'last') return fit.intensityCooldown
  return fit.intensityRecovery
}

function nodesOf(steps: readonly Step[], relative: boolean, ftpWatts: number | null, depth: number): Node[] {
  if (depth > maximumDepth) throw new FitWorkoutFailure('nestedTooDeep')
  return steps.flatMap((step, index): Node[] => {
    const position = depth === 0 && index === 0 ? 'first' : depth === 0 && index === steps.length - 1 ? 'last' : 'middle'
    switch (step.type) {
      case 'steady':
        return [{ kind: 'step', slice: { seconds: step.seconds, target: step.target, cadence: step.cadence, name: step.name, intensity: intensityOf(share(step.target, relative, ftpWatts), position), ...(step.free === true ? { free: true as const } : {}) } }]
      case 'ramp': {
        const slices = rampSlices(step.seconds, step.from, step.to)
        const mean = share((step.from + step.to) / 2, relative, ftpWatts)
        const startsEasy = share(step.from, relative, ftpWatts)
        const endsEasy = share(step.to, relative, ftpWatts)
        // A ramp is a warm-up when it starts easy (it is the first step), a cool-down when it ends easy (the last).
        const intensity = position === 'first' && startsEasy !== null && startsEasy < easyBelow ? fit.intensityWarmup : position === 'last' && endsEasy !== null && endsEasy < easyBelow ? fit.intensityCooldown : intensityOf(mean, 'middle')
        return slices.map((slice): Node => ({ kind: 'step', slice: { ...slice, cadence: step.cadence, name: step.name, intensity } }))
      }
      case 'repeat':
        if (!Number.isInteger(step.times) || step.times < 1 || step.times > 50) throw new FitWorkoutFailure('repeatCountOutOfRange')
        return [{ kind: 'repeat', times: step.times, children: nodesOf(step.steps, relative, ftpWatts, depth + 1) }]
    }
  })
}

/** The steps once repeats are played out, as the importer counts them. */
function playedOut(nodes: readonly Node[]): number {
  let total = 0
  for (const node of nodes) {
    total += node.kind === 'step' ? 1 : playedOut(node.children) * node.times
    if (total > maximumSteps) throw new FitWorkoutFailure('tooLong')
  }
  return total
}

// MARK: Targets

/** The custom low and high of a band around `total / 2`, symmetric, as whole numbers: the middle of the two is exactly `total / 2`. The band is `half` wide on each side, narrowed to stay within `minimum`…`maximum`. */
function band(total: number, half: number, minimum: number, maximum: number): { low: number; high: number } {
  let width = 2 * Math.max(0, Math.round(half))
  if ((total - width) % 2 !== 0) width += 1
  width = Math.min(width, total - 2 * minimum, 2 * maximum - total)
  if ((total - width) % 2 !== 0) width -= 1
  if (width < 0) throw new FitWorkoutFailure('invalidWorkout')
  return { low: (total - width) / 2, high: (total + width) / 2 }
}

/** The custom power band of a target: percent of FTP (0…1000) or watts plus 1000 (above 1000). */
function powerBand(target: number, relative: boolean, tolerance: number): { low: number; high: number } {
  if (!Number.isFinite(target)) throw new FitWorkoutFailure('invalidWorkout')
  const spread = Number.isFinite(tolerance) ? Math.max(0, tolerance) : 0
  if (relative) {
    const total = Math.round(target * 200) // twice the percent: the middle is exact to half a percent
    if (total < 0 || total > 2_000) throw new FitWorkoutFailure('invalidWorkout')
    return band(total, target * 100 * spread, 0, 1_000)
  }
  const total = Math.round(target * 2) // twice the watts
  if (total < 2 || total > 2 * (maxUint32 - 1_000)) throw new FitWorkoutFailure('invalidWorkout')
  const { low, high } = band(total, target * spread, 1, maxUint32 - 1_000)
  return { low: low + 1_000, high: high + 1_000 }
}

function cadenceBand(cadence: Cadence): { low: number; high: number } | undefined {
  const [low, high] = typeof cadence === 'number' ? [cadence, cadence] : [cadence.min, cadence.max]
  if (!Number.isFinite(low) || !Number.isFinite(high)) return undefined
  const first = Math.max(1, Math.round(Math.min(low, high)))
  const last = Math.max(first, Math.round(Math.max(low, high)))
  return last > 254 ? undefined : { low: first, high: last }
}

// MARK: Encoder

/** The FIT workout file for `workout`. Throws a `FitWorkoutFailure` for a workout that can't be written. */
export function encodeFitWorkout(workout: ExportableWorkout, options: FitWorkoutOptions = {}): Uint8Array {
  let relative: boolean
  let tolerance: number
  try {
    flatten(workout.document)
    relative = workout.document.structure.targetMode === 'relative'
    tolerance = workout.document.structure.tolerance
  } catch (error) {
    if (error instanceof WorkoutError) throw new FitWorkoutFailure('invalidWorkout')
    throw error
  }
  const ftpWatts = options.ftpWatts !== undefined && options.ftpWatts !== null && Number.isFinite(options.ftpWatts) && options.ftpWatts > 0 ? options.ftpWatts : null
  const nodes = nodesOf(workout.document.structure.steps, relative, ftpWatts, 0)
  playedOut(nodes)

  const writer = new FitWriter()
  const created = Math.min(maxUint32 - 1, Math.max(0, Math.floor((options.createdAt ?? new Date()).getTime() / 1_000) - epochOffset))
  const productName = options.productName ?? 'openHammy'

  // The messages come first, so the workout can say how many steps it has.
  const messages: (readonly (FitField | undefined)[])[] = []
  const append = (nodes: readonly Node[]): void => {
    for (const node of nodes) {
      if (node.kind === 'step') {
        messages.push(stepFields(messages.length, node.slice, relative, tolerance))
      } else {
        const first = messages.length
        append(node.children)
        messages.push([field.uint16(fit.messageIndex, messages.length), field.enumeration(1, fit.durationRepeatUntilStepsComplete), field.uint32(2, first), field.uint32(4, node.times)])
      }
    }
  }
  append(nodes)
  if (messages.length > 65_534) throw new FitWorkoutFailure('tooLong')

  writer.append(fit.fileID, [
    field.enumeration(0, fit.fileTypeWorkout),
    field.uint16(1, developmentManufacturer),
    field.uint16(2, productID),
    field.uint32z(3, serial(workout.id)),
    field.uint32(4, created),
    field.string(8, productName),
  ])
  writer.append(fit.workout, [field.enumeration(4, fit.sportCycling), field.uint16(6, messages.length), field.enumeration(11, fit.subSportIndoorCycling), field.string(8, workout.name.trim(), 64)])
  for (const fields of messages) writer.append(fit.workoutStep, fields)
  return writer.finish()
}

function stepFields(index: number, slice: Slice, relative: boolean, tolerance: number): (FitField | undefined)[] {
  const power = slice.free === true ? undefined : powerBand(slice.target, relative, tolerance)
  const milliseconds = Math.round(slice.seconds * 1_000)
  if (!(milliseconds > 0) || milliseconds > maxUint32 - 1) throw new FitWorkoutFailure('invalidWorkout')
  const cadence = slice.cadence === undefined ? undefined : cadenceBand(slice.cadence)
  const name = slice.name?.trim()
  return [
    field.uint16(fit.messageIndex, index),
    name === undefined || name === '' ? undefined : field.string(0, name, 32),
    field.enumeration(1, fit.durationTime),
    field.uint32(2, milliseconds),
    ...(power === undefined
      ? [field.enumeration(3, fit.targetOpen), field.uint32(4, 0)]
      : [
          field.enumeration(3, fit.targetPower),
          field.uint32(4, 0), // 0: the target is the custom range below
          field.uint32(5, power.low),
          field.uint32(6, power.high),
        ]),
    field.enumeration(7, slice.intensity),
    ...(cadence === undefined
      ? []
      : [field.enumeration(19, fit.targetCadence), field.uint32(20, 0), field.uint32(21, cadence.low), field.uint32(22, cadence.high)]),
  ]
}

/** Letters and digits with single dashes between, cut to 60 characters; `fallback` when nothing is left. */
export function fileNameSlug(text: string, fallback: string): string {
  const kept = text.replace(/[^\p{Alphabetic}\p{N}]+/gu, '-').replace(/^-+|-+$/gu, '')
  const cut = [...kept].slice(0, 60).join('').replace(/-+$/u, '')
  return cut === '' ? fallback : cut
}

/** `<workout name>.fit`, the name cut to letters and digits with dashes between. */
export function fitWorkoutFileName(name: string): string {
  return `${fileNameSlug(name, 'Workout')}.fit`
}
