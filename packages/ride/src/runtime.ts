// The workout clock and the rider's controls over it: pause, skip, extend and intensity. Ported
// from the Swift WorkoutRuntime and ReadOnlyRideDriver. UI- and device-independent: every
// observation reads the injected monotonic clock once, and nothing here talks to a trainer.

import { type FlatStep, type FlattenedWorkout, type TargetMode, WorkoutError } from '@openhammy/domain/workout'
import type { MonotonicTimeSource } from './clock'

export type RuntimeErrorKind = 'invalidTime' | 'clockWentBackwards' | 'invalidBias' | 'invalidCommand' | 'arithmeticOverflow'

export class RuntimeError extends Error {
  readonly kind: RuntimeErrorKind

  constructor(kind: RuntimeErrorKind) {
    super(kind)
    this.name = 'RuntimeError'
    this.kind = kind
  }
}

export type RuntimeEventKind =
  | { readonly type: 'stepEntered'; readonly index: number }
  | { readonly type: 'stepExited'; readonly index: number }
  | { readonly type: 'workoutCompleted' }
  | { readonly type: 'paused' }
  | { readonly type: 'resumed' }
  | { readonly type: 'skipped' }
  | { readonly type: 'extended'; readonly seconds: number }
  | { readonly type: 'biasChanged'; readonly multiplier: number }

export interface RuntimeEvent {
  readonly kind: RuntimeEventKind
  /** Monotonic timestamp, not wall time. No power/cadence samples are implied. */
  readonly monotonicSeconds: number
  readonly elapsedSeconds: number
}

export interface ResolvedTarget {
  readonly watts: number
  readonly lowerWatts: number
  readonly upperWatts: number
  readonly sourcePath: readonly number[]
}

export interface RuntimeState {
  readonly elapsedSeconds: number
  readonly stepIndex: number | null
  readonly stepElapsedSeconds: number
  readonly stepDurationSeconds: number | null
  readonly paused: boolean
  readonly completed: boolean
  /** This is a request to the future trainer controller, NOT a hardware command or safety guarantee. */
  readonly requestsTrainerIdleFloor: boolean
  readonly intensityBias: number
  readonly currentTarget: ResolvedTarget | null
  /** Target at the next step's boundary, never a pre-arm instruction. */
  readonly nextTarget: ResolvedTarget | null
}

/**
 * UI- and device-independent active clock. Each observation consumes the injected clock once.
 * Manual commands are stamped at their observation time, after elapsed time is advanced.
 */
export class WorkoutRuntime {
  static readonly extensionSeconds = 5

  private readonly workout: FlattenedWorkout
  private readonly ftpWatts: number | null
  private readonly clock: MonotonicTimeSource
  private lastTime: number
  private elapsed = 0
  private index = 0
  private stepElapsed = 0
  private addedSeconds = 0
  private isPaused = false
  private bias = 1
  private readonly log: RuntimeEvent[]

  /** `ftpWatts` may be absent only for a workout in absolute watts, which never scales by it. */
  constructor(workout: FlattenedWorkout, ftpWatts: number | null | undefined, clock: MonotonicTimeSource) {
    const ftp = ftpWatts ?? null
    const ftpUsable = ftp === null ? workout.mode === 'absolute' : Number.isFinite(ftp) && ftp > 0
    if (!ftpUsable) throw new WorkoutError('invalidFTP')
    const time = clock.now()
    if (!Number.isFinite(time)) throw new RuntimeError('invalidTime')
    // Check both ramp endpoints and every leaf before starting, including absolute workouts.
    WorkoutRuntime.checkSchedule(workout, ftp, 1)
    this.workout = workout
    this.ftpWatts = ftp
    this.clock = clock
    this.lastTime = time
    this.log = [{ kind: { type: 'stepEntered', index: 0 }, monotonicSeconds: time, elapsedSeconds: 0 }]
  }

  get events(): readonly RuntimeEvent[] {
    return [...this.log]
  }

  private get finished(): boolean {
    return this.index === this.workout.steps.length
  }

  private stepAt(index: number): FlatStep {
    return this.workout.steps[index] as FlatStep
  }

  private get duration(): number {
    return this.stepAt(this.index).seconds + this.addedSeconds
  }

  /** Refreshes from monotonic time, including when no observation happened during backgrounding. */
  state(): RuntimeState {
    this.advance()
    const current = this.finished ? null : this.target(this.index, Math.min(this.stepElapsed, this.stepAt(this.index).seconds))
    const next = this.index + 1 < this.workout.steps.length ? this.target(this.index + 1, 0) : null
    return {
      elapsedSeconds: this.elapsed,
      stepIndex: this.finished ? null : this.index,
      stepElapsedSeconds: this.stepElapsed,
      stepDurationSeconds: this.finished ? null : this.duration,
      paused: this.isPaused,
      completed: this.finished,
      requestsTrainerIdleFloor: this.isPaused,
      intensityBias: this.bias,
      currentTarget: current,
      nextTarget: next,
    }
  }

  pause(): void {
    const time = this.advance()
    if (this.finished || this.isPaused) throw new RuntimeError('invalidCommand')
    this.isPaused = true
    this.record({ type: 'paused' }, time)
  }

  resume(): void {
    const time = this.advance()
    if (!this.isPaused || this.finished) throw new RuntimeError('invalidCommand')
    this.isPaused = false
    this.record({ type: 'resumed' }, time)
  }

  skip(): void {
    const time = this.advance()
    if (this.finished || this.isPaused) throw new RuntimeError('invalidCommand')
    this.record({ type: 'skipped' }, time)
    this.enterNextStep(time)
  }

  /**
   * Ends the current step and enters step `target`, passing over the steps between without
   * entering them. The current step is recorded as skipped. Allowed while paused (the workout
   * stays paused until resumed), unlike `skip()`: it is how a rider ends an open-ended effort.
   */
  skipTo(target: number): void {
    const time = this.advance()
    // Swift's `Int` is always whole; a fractional step can only come from here.
    if (this.finished || !Number.isInteger(target) || !(target > this.index) || !(target < this.workout.steps.length)) {
      throw new RuntimeError('invalidCommand')
    }
    this.record({ type: 'skipped' }, time)
    this.enterStep(target, time)
  }

  extend(seconds: number = WorkoutRuntime.extensionSeconds): void {
    if (!(Number.isFinite(seconds) && seconds > 0)) throw new RuntimeError('invalidCommand')
    const time = this.advance()
    if (this.finished || this.isPaused) throw new RuntimeError('invalidCommand')
    const extended = this.duration + seconds
    if (!(Number.isFinite(extended) && extended > this.duration)) throw new RuntimeError('arithmeticOverflow')
    this.addedSeconds += seconds
    this.record({ type: 'extended', seconds }, time)
  }

  /** Positive multiplier (1 = 100%). No policy limits are implied by this arithmetic layer. */
  setIntensityBias(multiplier: number): void {
    if (!(Number.isFinite(multiplier) && multiplier > 0)) throw new RuntimeError('invalidBias')
    const time = this.advance()
    if (this.finished) throw new RuntimeError('invalidCommand')
    // Verify the full schedule before changing the multiplier, not only the current step.
    WorkoutRuntime.checkSchedule(this.workout, this.ftpWatts, multiplier)
    this.bias = multiplier
    this.record({ type: 'biasChanged', multiplier }, time)
  }

  private static checkSchedule(workout: FlattenedWorkout, ftp: number | null, bias: number): void {
    for (const step of workout.steps) {
      WorkoutRuntime.resolve(step, 0, workout.mode, workout.tolerance, ftp, bias)
      WorkoutRuntime.resolve(step, step.seconds, workout.mode, workout.tolerance, ftp, bias)
    }
  }

  private record(kind: RuntimeEventKind, time: number): void {
    this.log.push({ kind, monotonicSeconds: time, elapsedSeconds: this.elapsed })
  }

  private enterNextStep(time: number): void {
    this.enterStep(this.index + 1, time)
  }

  private enterStep(next: number, time: number): void {
    this.record({ type: 'stepExited', index: this.index }, time)
    this.index = next
    this.stepElapsed = 0
    this.addedSeconds = 0
    if (this.finished) {
      this.record({ type: 'workoutCompleted' }, time)
    } else {
      this.record({ type: 'stepEntered', index: this.index }, time)
    }
  }

  private advance(): number {
    const now = this.clock.now()
    if (!Number.isFinite(now)) throw new RuntimeError('invalidTime')
    if (!(now >= this.lastTime)) throw new RuntimeError('clockWentBackwards')
    const delta = now - this.lastTime
    if (!Number.isFinite(delta)) throw new RuntimeError('arithmeticOverflow')
    if (!this.isPaused && !this.finished) {
      let remaining = delta
      let consumed = 0
      while (!this.finished) {
        const available = this.duration - this.stepElapsed
        if (remaining < available) {
          this.stepElapsed += remaining
          break
        }
        remaining -= available
        consumed += available
        const newElapsed = this.elapsed + available
        if (!Number.isFinite(newElapsed)) throw new RuntimeError('arithmeticOverflow')
        this.elapsed = newElapsed
        this.enterNextStep(this.lastTime + consumed)
        if (remaining === 0) break
      }
      if (!this.finished) {
        const newElapsed = this.elapsed + remaining
        if (!Number.isFinite(newElapsed)) throw new RuntimeError('arithmeticOverflow')
        this.elapsed = newElapsed
      }
    }
    this.lastTime = now
    return now
  }

  private target(index: number, position: number): ResolvedTarget {
    return WorkoutRuntime.resolve(this.stepAt(index), position, this.workout.mode, this.workout.tolerance, this.ftpWatts, this.bias)
  }

  private static resolve(
    step: FlatStep,
    position: number,
    mode: TargetMode,
    tolerance: number,
    ftp: number | null,
    bias: number,
  ): ResolvedTarget {
    let raw: number
    if (step.target.kind === 'steady') {
      raw = step.target.value
    } else {
      const fraction = position / step.seconds
      raw = step.target.from * (1 - fraction) + step.target.to * fraction
    }
    const scale = mode === 'relative' ? ftp : 1
    if (scale === null) throw new WorkoutError('invalidFTP')
    const watts = raw * scale * bias
    const lower = watts * (1 - tolerance)
    const upper = watts * (1 + tolerance)
    if (!(Number.isFinite(watts) && Number.isFinite(lower) && Number.isFinite(upper) && watts >= 0)) {
      throw new RuntimeError('arithmeticOverflow')
    }
    return { watts, lowerWatts: lower, upperWatts: upper, sourcePath: step.sourcePath }
  }
}

/** One read of the ride: the workout's state. */
export interface RideSnapshot {
  readonly workout: RuntimeState
}

/** Workout timing and rider controls only. Does not issue trainer commands. */
export class ReadOnlyRideDriver {
  private readonly runtime: WorkoutRuntime

  constructor(workout: FlattenedWorkout, ftpWatts: number | null | undefined, clock: MonotonicTimeSource) {
    this.runtime = new WorkoutRuntime(workout, ftpWatts, clock)
  }

  get workoutEvents(): readonly RuntimeEvent[] {
    return this.runtime.events
  }

  poll(): RideSnapshot {
    return { workout: this.runtime.state() }
  }

  pause(): RideSnapshot {
    return this.apply((runtime) => runtime.pause())
  }

  resumeWorkout(): RideSnapshot {
    return this.apply((runtime) => runtime.resume())
  }

  skip(): RideSnapshot {
    return this.apply((runtime) => runtime.skip())
  }

  skipTo(step: number): RideSnapshot {
    return this.apply((runtime) => runtime.skipTo(step))
  }

  extend(seconds: number): RideSnapshot {
    return this.apply((runtime) => runtime.extend(seconds))
  }

  setIntensityBias(bias: number): RideSnapshot {
    return this.apply((runtime) => runtime.setIntensityBias(bias))
  }

  private apply(action: (runtime: WorkoutRuntime) => void): RideSnapshot {
    const state = this.runtime.state()
    if (state.completed) return { workout: state }
    action(this.runtime)
    return this.poll()
  }
}
