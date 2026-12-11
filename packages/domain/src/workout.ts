// The portable workout document (schema v1), its validation and its expansion into the flat list of
// blocks every chart and metric reads. A port of `Workout.swift` in the app's WorkoutDomain package:
// the JSON it reads and writes is the same document the iPhone syncs, so keys, bounds and error
// cases follow the Swift code.

export type TargetMode = 'relative' | 'absolute'

/** The tolerance band every workout uses unless it says otherwise (±5% of the target). */
export const defaultTolerance = 0.05

/** A cadence hint in rpm: one number, or a range. Kept as written; the web never edits it. */
export type Cadence = number | { readonly min: number; readonly max: number }

export interface SteadyStep {
  readonly type: 'steady'
  readonly seconds: number
  readonly target: number
  readonly cadence?: Cadence
  readonly name?: string
  /**
   * A free ride block: the trainer leaves ERG and the rider sets the resistance with virtual gears.
   * `target` is then the aim shown and counted in planned TSS and IF, never held. Only a steady step
   * can be free, and `false` is never stored: the key is absent or true.
   */
  readonly free?: true
}

export interface RampStep {
  readonly type: 'ramp'
  readonly seconds: number
  readonly from: number
  readonly to: number
  readonly cadence?: Cadence
  readonly name?: string
}

export interface RepeatStep {
  readonly type: 'repeat'
  readonly times: number
  readonly steps: readonly Step[]
}

export type Step = SteadyStep | RampStep | RepeatStep

export interface WorkoutStructure {
  readonly targetMode: TargetMode
  readonly tolerance: number
  readonly steps: readonly Step[]
}

/** Portable workout-v1 envelope. Metadata and device limits are not part of this document. */
export interface Workout {
  readonly schemaVersion: 1
  readonly structure: WorkoutStructure
}

export type WorkoutErrorKind =
  | 'unsupportedVersion'
  | 'invalidStructure'
  | 'invalidDuration'
  | 'invalidTarget'
  | 'invalidCadence'
  | 'arithmeticOverflow'
  | 'invalidFTP'
  | 'invalidPosition'

export class WorkoutError extends Error {
  readonly kind: WorkoutErrorKind

  constructor(kind: WorkoutErrorKind) {
    super(kind)
    this.name = 'WorkoutError'
    this.kind = kind
  }
}

export function makeWorkout(
  steps: readonly Step[],
  targetMode: TargetMode = 'relative',
  tolerance: number = defaultTolerance,
): Workout {
  return { schemaVersion: 1, structure: { targetMode, tolerance, steps } }
}

export const steady = (seconds: number, target: number, extra: { cadence?: Cadence; name?: string; free?: true } = {}): SteadyStep => ({
  type: 'steady',
  seconds,
  target,
  ...extra,
})

export const ramp = (
  seconds: number,
  from: number,
  to: number,
  extra: { cadence?: Cadence; name?: string } = {},
): RampStep => ({ type: 'ramp', seconds, from, to, ...extra })

export const repeat = (times: number, steps: readonly Step[]): RepeatStep => ({ type: 'repeat', times, steps })

/** The rider's name for a steady step or a ramp; undefined for an unnamed step and for a repeat. */
export function stepName(step: Step): string | undefined {
  return step.type === 'repeat' ? undefined : step.name
}

/** Whether a step is a free ride block; only a steady step can be. */
export const isFreeStep = (step: Step): boolean => step.type === 'steady' && step.free === true

/** The step as a free ride block, or as an ordinary one; a ramp and a repeat are unchanged. */
export function freed(step: Step, free: boolean): Step {
  if (step.type !== 'steady') return step
  const { free: _old, ...rest } = step
  return free ? { ...rest, free: true } : rest
}

/** The step under `name`, trimmed; a blank name removes it. A repeat has no name. */
export function named(step: Step, name: string | undefined): Step {
  if (step.type === 'repeat') return step
  const trimmed = name?.trim()
  const { name: _old, ...rest } = step
  return trimmed ? { ...rest, name: trimmed } : rest
}

// MARK: Reading the document

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function readNumber(value: unknown): number {
  if (typeof value !== 'number') throw new WorkoutError('invalidStructure')
  return value
}

function readCadence(value: unknown): Cadence | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'number') return value
  if (isRecord(value)) return { min: readNumber(value.min), max: readNumber(value.max) }
  throw new WorkoutError('invalidStructure')
}

function readName(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new WorkoutError('invalidStructure')
  return value
}

function readFree(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value !== 'boolean') throw new WorkoutError('invalidStructure')
  return value
}

function readStep(value: unknown): Step {
  if (!isRecord(value)) throw new WorkoutError('invalidStructure')
  const cadence = readCadence(value.cadence)
  const name = readName(value.name)
  const extra = { ...(cadence === undefined ? {} : { cadence }), ...(name === undefined ? {} : { name }) }
  switch (value.type) {
    case 'steady':
      return {
        type: 'steady',
        seconds: readNumber(value.seconds),
        target: readNumber(value.target),
        ...extra,
        ...(readFree(value.free) ? { free: true as const } : {}),
      }
    case 'ramp':
      return {
        type: 'ramp',
        seconds: readNumber(value.seconds),
        from: readNumber(value.from),
        to: readNumber(value.to),
        ...extra,
      }
    case 'repeat': {
      const times = readNumber(value.times)
      if (!Number.isInteger(times) || !Array.isArray(value.steps)) throw new WorkoutError('invalidStructure')
      return { type: 'repeat', times, steps: value.steps.map(readStep) }
    }
    default:
      throw new WorkoutError('invalidStructure')
  }
}

/**
 * Reads a workout document the way the app decodes one: every field of the envelope is required,
 * the version must be 1, and anything else throws. Unknown keys are dropped, as the app drops them.
 */
export function parseWorkout(value: unknown): Workout {
  if (!isRecord(value)) throw new WorkoutError('invalidStructure')
  if (value.schemaVersion !== 1) {
    if (typeof value.schemaVersion !== 'number') throw new WorkoutError('invalidStructure')
    throw new WorkoutError('unsupportedVersion')
  }
  const structure = value.structure
  if (!isRecord(structure)) throw new WorkoutError('invalidStructure')
  const mode = structure.targetMode
  if (mode !== 'relative' && mode !== 'absolute') throw new WorkoutError('invalidStructure')
  if (!Array.isArray(structure.steps)) throw new WorkoutError('invalidStructure')
  return makeWorkout(structure.steps.map(readStep), mode, readNumber(structure.tolerance))
}

function writeStep(step: Step): Record<string, unknown> {
  switch (step.type) {
    case 'steady':
      return {
        type: 'steady',
        seconds: step.seconds,
        target: step.target,
        ...(step.cadence === undefined ? {} : { cadence: step.cadence }),
        ...(step.name === undefined ? {} : { name: step.name }),
        ...(step.free === true ? { free: true } : {}),
      }
    case 'ramp':
      return {
        type: 'ramp',
        seconds: step.seconds,
        from: step.from,
        to: step.to,
        ...(step.cadence === undefined ? {} : { cadence: step.cadence }),
        ...(step.name === undefined ? {} : { name: step.name }),
      }
    case 'repeat':
      return { type: 'repeat', times: step.times, steps: step.steps.map(writeStep) }
  }
}

/** The document as the plain JSON the app and the `workouts.document` column hold. */
export function workoutToJSON(workout: Workout): Record<string, unknown> {
  return {
    schemaVersion: workout.schemaVersion,
    structure: {
      targetMode: workout.structure.targetMode,
      tolerance: workout.structure.tolerance,
      steps: workout.structure.steps.map(writeStep),
    },
  }
}

// MARK: Flattening

export type FlatTarget =
  | { readonly kind: 'steady'; readonly value: number }
  | { readonly kind: 'ramp'; readonly from: number; readonly to: number }

export interface FlatStep {
  /** The step's place in the authored workout, as `sourcePath` in the app. */
  readonly sourcePath: readonly number[]
  readonly startSeconds: number
  readonly seconds: number
  readonly target: FlatTarget
  /** A free ride block: the rider sets the resistance and the target is only an aim. */
  readonly free?: true
}

export const endSeconds = (step: FlatStep): number => step.startSeconds + step.seconds

export interface FlattenedWorkout {
  readonly mode: TargetMode
  readonly tolerance: number
  readonly steps: readonly FlatStep[]
  readonly totalSeconds: number
}

/** The most blocks a document may expand to before it is refused as unusable (a guard for untrusted data). */
const expansionGuard = 1_000_000

function checkCadence(cadence: Cadence | undefined): void {
  if (cadence === undefined) return
  if (typeof cadence === 'number') {
    if (!Number.isFinite(cadence) || cadence < 0) throw new WorkoutError('invalidCadence')
    return
  }
  const { min, max } = cadence
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || min > max) throw new WorkoutError('invalidCadence')
}

/** Validation and expansion are atomic: no partially usable leaves are returned. */
export function flatten(workout: Workout): FlattenedWorkout {
  if (workout.schemaVersion !== 1) throw new WorkoutError('unsupportedVersion')
  const { structure } = workout
  if (!Number.isFinite(structure.tolerance) || structure.tolerance < 0) throw new WorkoutError('invalidStructure')
  if (structure.steps.length === 0) throw new WorkoutError('invalidStructure')
  const leaves: FlatStep[] = []
  let elapsed = 0

  const append = (target: FlatTarget, seconds: number, cadence: Cadence | undefined, path: readonly number[], free = false): void => {
    if (!Number.isFinite(seconds) || seconds <= 0) throw new WorkoutError('invalidDuration')
    checkCadence(cadence)
    const values = target.kind === 'steady' ? [target.value] : [target.from, target.to]
    if (!values.every((value) => Number.isFinite(value) && value >= 0)) throw new WorkoutError('invalidTarget')
    const end = elapsed + seconds
    if (!Number.isFinite(end) || !(end > elapsed)) throw new WorkoutError('arithmeticOverflow')
    if (leaves.length >= expansionGuard) throw new WorkoutError('invalidStructure')
    leaves.push({ sourcePath: path, startSeconds: elapsed, seconds, target, ...(free ? { free: true as const } : {}) })
    elapsed = end
  }

  const visit = (steps: readonly Step[], path: readonly number[]): void => {
    if (steps.length === 0) throw new WorkoutError('invalidStructure')
    steps.forEach((step, index) => {
      const childPath = [...path, index]
      switch (step.type) {
        case 'steady':
          append({ kind: 'steady', value: step.target }, step.seconds, step.cadence, childPath, step.free === true)
          break
        case 'ramp':
          append({ kind: 'ramp', from: step.from, to: step.to }, step.seconds, step.cadence, childPath)
          break
        case 'repeat':
          if (!(step.times > 0) || step.steps.length === 0) throw new WorkoutError('invalidStructure')
          for (let pass = 0; pass < step.times; pass += 1) visit(step.steps, childPath)
          break
      }
    })
  }

  visit(structure.steps, [])
  return { mode: structure.targetMode, tolerance: structure.tolerance, steps: leaves, totalSeconds: elapsed }
}

/** The target at the middle of the step: its value, or the middle of a ramp. */
export function meanTarget(step: FlatStep): number {
  return step.target.kind === 'steady' ? step.target.value : (step.target.from + step.target.to) / 2
}

/** A flat step's start and end target. */
export function targetEnds(step: FlatStep): readonly [number, number] {
  return step.target.kind === 'steady' ? [step.target.value, step.target.value] : [step.target.from, step.target.to]
}

/** The steps at `indices`, in that order, laid end to end from 0: part of the workout as a chart draws it. */
export function laidOut(flat: FlattenedWorkout, indices: readonly number[]): FlatStep[] {
  let start = 0
  return indices.map((index) => {
    const step = flat.steps[index]!
    const placed: FlatStep = { ...step, startSeconds: start }
    start += step.seconds
    return placed
  })
}

// MARK: Editing limits

/** The repetitions a repeat row's stepper offers. */
export const repeatTimesRange = { min: 1, max: 20 } as const

/**
 * The editor's resource bound, which does not change the portable contract: nesting at most 8 deep,
 * repeats of 1 to 50, at most 10,000 blocks once expanded, and a document that flattens.
 */
export function isEditable(steps: readonly Step[]): boolean {
  const count = (list: readonly Step[], depth: number): number | null => {
    if (depth > 8 || list.length === 0) return null
    let total = 0
    for (const step of list) {
      if (step.type === 'repeat') {
        if (!Number.isInteger(step.times) || step.times < 1 || step.times > 50) return null
        const inner = count(step.steps, depth + 1)
        if (inner === null || inner > Math.floor(10_000 / step.times)) return null
        total += inner * step.times
      } else {
        total += 1
      }
      if (total > 10_000) return null
    }
    return total
  }
  if (count(steps, 0) === null) return false
  try {
    flatten(makeWorkout(steps))
    return true
  } catch {
    return false
  }
}

/** Whether `steps` are the same list, by value. Documents are plain data, so a deep compare is enough. */
export function sameSteps(a: readonly Step[], b: readonly Step[]): boolean {
  return JSON.stringify(a.map(writeStep)) === JSON.stringify(b.map(writeStep))
}
