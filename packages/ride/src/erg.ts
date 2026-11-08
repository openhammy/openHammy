// ERG control: when to ask the trainer for the idle floor and when for the workout target. Ported
// from the Swift ErgBailout and ErgRideControl (see docs/erg-control.md there). A pure request
// planner, not a trainer controller: the caller owns the monotonic timeline, persists events,
// sends the requests (through a `TrainerControlSession`) and reports their actual control-point
// acknowledgements. Neither a floor request nor an acknowledgement proves that physical
// resistance has changed.

import { type PowerRange, clampPower } from './ftms'
import type { RuntimeState } from './runtime'
import type { SensorReadings } from './sensors'

/** A reading that may be missing: an absent power is not zero. */
type Reading = number | null | undefined

export interface ErgConfiguration {
  idleWatts: number
  stoppedCadence: number
  stalledCadence: number
  highTargetFTP: number
  stoppedPower: number
  stalledPowerFraction: number
  resumeCadence: number
  resumePower: number
  stopSeconds: number
  stallSeconds: number
  powerStallSeconds: number
  graceSeconds: number
  rampSeconds: number
  lockoutSeconds: number
  /** A rider release (stop or stall) this soon after the previous one holds ERG off. */
  heldOffWindowSeconds: number
  /** Steady pedalling needed before a held-off target ramps back, instead of `graceSeconds`. */
  heldOffSeconds: number
  /** Observations farther apart do not establish continuous evidence. */
  maximumSampleGapSeconds: number
}

/** The thresholds and timings in force by default (a new object each time, so it can be adjusted). */
export function ergConfiguration(): ErgConfiguration {
  return {
    idleWatts: 40,
    stoppedCadence: 20,
    stalledCadence: 55,
    highTargetFTP: 0.85,
    stoppedPower: 15,
    stalledPowerFraction: 0.5,
    resumeCadence: 60,
    resumePower: 60,
    stopSeconds: 3,
    stallSeconds: 5,
    powerStallSeconds: 8,
    graceSeconds: 5,
    rampSeconds: 3,
    lockoutSeconds: 10,
    heldOffWindowSeconds: 30,
    heldOffSeconds: 10,
    maximumSampleGapSeconds: 2,
  }
}

function validConfiguration(config: ErgConfiguration): boolean {
  return Object.values(config).every((value) => Number.isFinite(value) && value > 0) && config.idleWatts >= 30 && config.idleWatts <= 50
}

/**
 * `heldOff` is a release that came too soon after the previous one: the floor stays requested
 * until the rider has pedalled steadily for `heldOffSeconds`, then the target ramps back through
 * `spinningUp` as after any release.
 */
export type ErgState = 'released' | 'heldOff' | 'spinningUp' | 'active'

export type ErgReason = 'stopped' | 'stalled' | 'dropout' | 'commandFailed' | 'sampleGap'

export type ErgEventKind =
  | { readonly type: 'stateChanged'; readonly from: ErgState; readonly to: ErgState }
  | { readonly type: 'released'; readonly reason: ErgReason }
  | { readonly type: 'resumed' }
  | { readonly type: 'dropout' }

export interface ErgEvent {
  readonly time: number
  readonly kind: ErgEventKind
}

export interface ErgRequest {
  readonly id: number
  readonly watts: number
  /** This is always a target-power request, never a mode switch. */
  readonly time: number
}

export type ErgBailoutErrorKind = 'invalidConfiguration' | 'invalidInput' | 'timeWentBackwards'

export class ErgBailoutError extends Error {
  readonly kind: ErgBailoutErrorKind

  constructor(kind: ErgBailoutErrorKind) {
    super(kind)
    this.name = 'ErgBailoutError'
    this.kind = kind
  }
}

const validFtp = (ftpWatts: Reading): boolean => ftpWatts === null || ftpWatts === undefined || (Number.isFinite(ftpWatts) && ftpWatts > 0)

/** Spin-up evidence: the cadence when there is one, otherwise the power; undefined without either. */
function spinningEvidence(config: ErgConfiguration, cadence: Reading, power: Reading): boolean | undefined {
  if (cadence !== null && cadence !== undefined) return cadence >= config.resumeCadence
  if (power !== null && power !== undefined) return power >= config.resumePower
  return undefined
}

export class ErgBailout {
  private current: ErgState = 'released'
  private log: ErgEvent[] = []
  private latest: ErgRequest
  private acknowledgedFloor = false

  private readonly config: ErgConfiguration
  private lastTime: number
  private lastSampleTime: number | undefined
  private sampleCutoff: number
  private hasControlBoundary = false
  private stopStart: number | undefined
  private stallStart: number | undefined
  private evidenceUsesCadence: boolean | undefined
  private spinStart: number | undefined
  private rampStart: number | undefined
  private completedRampRequestID: number | undefined
  /**
   * The start ramp and an unpause back to the target are driven by the clock, not by spin-up
   * evidence: no stall check, and acknowledgement needs no recent sample.
   */
  private manualRamp = false
  /** Set only for a workout unpause straight to the target; it must not arm the lockout. */
  private resumedWithoutLockout = false
  /**
   * A pause taken while fully engaged resumes straight to the target; any other pause resumes
   * released and re-engages through the ordinary spin-up path.
   */
  private pausedWhileActive = false
  private lockoutUntil = -Infinity
  /** When the rider last stopped or stalled out of ERG; pauses, dropouts and failures don't count. */
  private lastRiderRelease: number | undefined
  private nextID = 1
  private lastTarget: number

  /**
   * `ftpWatts` is absent for a ride without an FTP (the Ramp Test before one is entered). No
   * target can then be judged high, so the cadence stall never applies and a stall is judged on
   * power, as without cadence. Everything else is unchanged.
   */
  constructor(time: number, targetWatts: number, ftpWatts: Reading, configuration: ErgConfiguration = ergConfiguration()) {
    if (!validConfiguration(configuration)) throw new ErgBailoutError('invalidConfiguration')
    if (!(Number.isFinite(time) && Number.isFinite(targetWatts) && targetWatts >= 0 && validFtp(ftpWatts))) {
      throw new ErgBailoutError('invalidInput')
    }
    // A copy, as Swift's value type is: adjusting the caller's object later changes nothing here.
    this.config = { ...configuration }
    this.lastTime = time
    this.sampleCutoff = time
    this.lastTarget = targetWatts
    this.latest = { id: 0, watts: configuration.idleWatts, time }
  }

  /** An independent copy at this moment, as assigning a Swift struct makes one. */
  copy(): ErgBailout {
    const duplicate = Object.create(ErgBailout.prototype) as ErgBailout
    Object.assign(duplicate, this)
    duplicate.log = [...this.log]
    return duplicate
  }

  get state(): ErgState {
    return this.current
  }

  get events(): readonly ErgEvent[] {
    return [...this.log]
  }

  get request(): ErgRequest {
    return this.latest
  }

  get floorAcknowledged(): boolean {
    return this.acknowledgedFloor
  }

  /** The thresholds and timings in force, for a screen that explains them. */
  get configuration(): ErgConfiguration {
    return { ...this.config }
  }

  /**
   * While held off, the seconds of steady pedalling counted towards `heldOffSeconds` so far.
   * Measured to the last sample, never to the present: when readings stop, the count stops with
   * them instead of running on without evidence. Undefined in any other state.
   */
  get heldOffPedalling(): number | undefined {
    if (this.current !== 'heldOff') return undefined
    return this.pedalling(this.config.heldOffSeconds)
  }

  /**
   * While spinning up after a release and before the return ramp starts, the seconds of
   * pedalling counted towards `graceSeconds`, measured to the last sample as `heldOffPedalling`
   * is. Undefined in any other state, and once the ramp is running.
   */
  get spinUpPedalling(): number | undefined {
    if (this.current !== 'spinningUp' || this.rampStart !== undefined) return undefined
    return this.pedalling(this.config.graceSeconds)
  }

  /** How far the target has returned on a running return ramp, from 0 to 1. Undefined when no ramp is running. */
  get returnRampProgress(): number | undefined {
    if (this.current !== 'spinningUp' || this.rampStart === undefined) return undefined
    return Math.min(1, Math.max(0, (this.lastTime - this.rampStart) / this.config.rampSeconds))
  }

  /**
   * When the planner entered its current state, on the caller's timeline; undefined while it is
   * still in the state it started in.
   */
  get stateEnteredAt(): number | undefined {
    return this.log.findLast((event) => event.kind.type === 'stateChanged')?.time
  }

  private pedalling(limit: number): number {
    if (this.spinStart === undefined || this.lastSampleTime === undefined) return 0
    return Math.min(limit, Math.max(0, this.lastSampleTime - this.spinStart))
  }

  /**
   * Provide actual samples only. An absent cadence uses the power fallback; an absent power is not
   * zero. Samples must be newer than the last sample and, after a control-state boundary, newer
   * than that boundary. Samples delayed behind ordinary ticks still count as evidence, but cannot
   * replace the tick's current target. Missing samples do not establish a stop or stall; tick
   * progresses the ramp and releases an automatic ramp if spin-up evidence expires.
   */
  sample(time: number, cadence: Reading, power: Reading, targetWatts: number, ftpWatts: Reading): void {
    if (
      !(
        Number.isFinite(time) &&
        Number.isFinite(targetWatts) &&
        targetWatts >= 0 &&
        validFtp(ftpWatts) &&
        (cadence === null || cadence === undefined || (Number.isFinite(cadence) && cadence >= 0)) &&
        (power === null || power === undefined || (Number.isFinite(power) && power >= 0))
      )
    ) {
      throw new ErgBailoutError('invalidInput')
    }
    const config = this.config
    if (
      !(
        time >= this.sampleCutoff &&
        (!this.hasControlBoundary || time > this.sampleCutoff) &&
        time > (this.lastSampleTime ?? -Infinity)
      )
    ) {
      return
    }
    const controlTime = Math.max(time, this.lastTime)
    const contiguous = this.lastSampleTime === undefined ? false : time - this.lastSampleTime <= config.maximumSampleGapSeconds
    this.expireAutomaticRamp(controlTime)
    if (this.hasControlBoundary && !(time > this.sampleCutoff)) return
    if (this.current === 'spinningUp' && this.rampStart !== undefined && !this.manualRamp && contiguous) {
      if (spinningEvidence(config, cadence, power) !== true) this.release(controlTime, 'stalled')
    }
    if (this.hasControlBoundary && !(time > this.sampleCutoff)) return
    this.tick(controlTime, time < this.lastTime ? this.lastTarget : targetWatts)
    this.lastSampleTime = time
    if (!contiguous) {
      this.stopStart = undefined
      this.stallStart = undefined
      this.spinStart = undefined
    }
    const stopping =
      cadence !== null && cadence !== undefined
        ? cadence < config.stoppedCadence
        : power !== null && power !== undefined
          ? power < config.stoppedPower
          : undefined
    const cadenceStall =
      cadence !== null && cadence !== undefined && ftpWatts !== null && ftpWatts !== undefined
        ? cadence < config.stalledCadence && this.lastTarget > config.highTargetFTP * ftpWatts
        : undefined
    const stalling =
      cadenceStall ?? (power !== null && power !== undefined ? power < config.stalledPowerFraction * this.lastTarget : undefined)
    if (this.current === 'active' && time >= this.lockoutUntil) {
      if (stopping !== undefined) {
        const usesCadence = cadence !== null && cadence !== undefined
        if (this.evidenceUsesCadence !== usesCadence) {
          this.stopStart = undefined
          this.stallStart = undefined
        }
        this.evidenceUsesCadence = usesCadence
      } else {
        this.evidenceUsesCadence = undefined
      }
      this.stopStart = stopping === true ? (this.stopStart ?? time) : undefined
      this.stallStart = stalling === true ? (this.stallStart ?? time) : undefined
      if (this.stopStart !== undefined && time - this.stopStart >= config.stopSeconds) {
        this.release(controlTime, 'stopped')
      } else if (
        this.stallStart !== undefined &&
        time - this.stallStart >= (cadenceStall === undefined ? config.powerStallSeconds : config.stallSeconds)
      ) {
        this.release(controlTime, 'stalled')
      }
    } else if (this.current === 'heldOff') {
      if (spinningEvidence(config, cadence, power) === true) {
        this.spinStart = this.spinStart ?? time
        if (time - this.spinStart >= config.heldOffSeconds) {
          // The held-off wait replaces the grace period: the target ramps back at once.
          this.transition('spinningUp', controlTime)
          this.rampStart = controlTime
          this.manualRamp = false
          this.issue(config.idleWatts, controlTime)
        }
      } else {
        this.spinStart = undefined
      }
    } else if (this.current === 'released' || (this.current === 'spinningUp' && this.rampStart === undefined)) {
      if (spinningEvidence(config, cadence, power) === true) {
        if (this.current === 'released') this.transition('spinningUp', controlTime)
        this.spinStart = this.spinStart ?? time
        if (time - this.spinStart >= config.graceSeconds) {
          this.rampStart = controlTime
          this.manualRamp = false
          this.issue(config.idleWatts, controlTime)
        }
      } else {
        this.spinStart = undefined
        if (this.current === 'spinningUp') {
          this.rampStart = undefined
          this.transition('released', controlTime)
        }
      }
    }
  }

  /**
   * The workout runtime supplies the current (possibly ramping) target at every observation. A
   * large time jump cannot infer missing samples; ramp progress follows elapsed clock time.
   */
  tick(time: number, targetWatts: number): void {
    if (!(Number.isFinite(time) && Number.isFinite(targetWatts) && targetWatts >= 0)) throw new ErgBailoutError('invalidInput')
    if (!(time >= this.lastTime)) throw new ErgBailoutError('timeWentBackwards')
    this.lastTime = time
    this.lastTarget = targetWatts
    this.expireAutomaticRamp(time)
    const idle = this.config.idleWatts
    if (this.current === 'spinningUp' && this.rampStart !== undefined) {
      const start = this.rampStart
      const fraction = Math.min(1, (time - start) / this.config.rampSeconds)
      const watts = idle + (targetWatts - idle) * fraction
      if (this.latest.watts !== watts || (fraction === 1 && this.latest.time < start + this.config.rampSeconds)) {
        this.issue(watts, time)
      }
      if (fraction === 1) this.completedRampRequestID = this.completedRampRequestID ?? this.latest.id
    } else if (this.current === 'active' && this.latest.watts !== targetWatts) {
      this.issue(targetWatts, time)
    }
  }

  /** Start on the first pedal stroke: bypass grace, but retain the acknowledged ramp. */
  start(time: number, targetWatts: number): void {
    this.tick(time, targetWatts)
    if (!(this.current === 'released' || (this.current === 'spinningUp' && this.rampStart === undefined))) return
    this.sampleCutoff = time
    this.hasControlBoundary = true
    this.spinStart = undefined
    this.rampStart = time
    this.completedRampRequestID = undefined
    this.manualRamp = true
    this.resumedWithoutLockout = false
    this.transition('spinningUp', time)
    this.issue(this.config.idleWatts, time)
  }

  /**
   * Ends a stretch in which the trainer was deliberately out of ERG (a free effort): earlier
   * samples and requests no longer apply, and the idle floor is requested until `start` ramps
   * back to the target. Leaving the earlier state is neither a release nor a resume, so it
   * records no event.
   */
  resetToFloor(time: number): void {
    if (!Number.isFinite(time)) throw new ErgBailoutError('invalidInput')
    if (!(time >= this.lastTime)) throw new ErgBailoutError('timeWentBackwards')
    this.lastTime = time
    this.current = 'released'
    this.lastRiderRelease = undefined
    this.sampleCutoff = time
    this.hasControlBoundary = true
    this.lastSampleTime = undefined
    this.rampStart = undefined
    this.completedRampRequestID = undefined
    this.manualRamp = false
    this.resumedWithoutLockout = false
    this.pausedWhileActive = false
    this.spinStart = undefined
    this.stopStart = undefined
    this.stallStart = undefined
    this.evidenceUsesCadence = undefined
    this.acknowledgedFloor = false
    this.issue(this.config.idleWatts, time)
  }

  /** Manual pause is not a failed spin-up and is not a release. A held-off ERG stays held off. */
  pause(time: number): void {
    if (!(Number.isFinite(time) && time >= this.lastTime)) throw new ErgBailoutError('invalidInput')
    this.lastTime = time
    this.sampleCutoff = time
    this.hasControlBoundary = true
    this.pausedWhileActive = this.current === 'active'
    this.rampStart = undefined
    this.completedRampRequestID = undefined
    this.spinStart = undefined
    this.stopStart = undefined
    this.stallStart = undefined
    this.acknowledgedFloor = false
    if (this.current !== 'heldOff') this.transition('released', time)
    this.log.push({ time, kind: { type: 'released', reason: 'stopped' } })
    this.issue(this.config.idleWatts, time)
  }

  /**
   * Unpausing restores what was in force when the clock stopped: a fully engaged ERG returns
   * straight to the current target, while anything else stays at the floor and re-engages only
   * through the ordinary spin-up path. An unpause never arms the re-release lockout.
   */
  resumeWorkout(time: number, targetWatts: number): void {
    this.tick(time, targetWatts)
    const wasActive = this.pausedWhileActive
    this.pausedWhileActive = false
    if (!(wasActive && this.current === 'released')) return
    this.manualRamp = true
    this.resumedWithoutLockout = true
    this.lockoutUntil = -Infinity
    this.sampleCutoff = time
    this.hasControlBoundary = true
    this.spinStart = undefined
    this.rampStart = time - this.config.rampSeconds
    this.transition('spinningUp', time)
    this.issue(targetWatts, time)
    this.completedRampRequestID = this.latest.id
  }

  /** Dropout invalidates any pending high target. The floor remains a request, not a claim. */
  dropout(time: number): void {
    if (!Number.isFinite(time)) throw new ErgBailoutError('invalidInput')
    if (!(time >= this.lastTime)) throw new ErgBailoutError('timeWentBackwards')
    this.lastTime = time
    this.pausedWhileActive = false
    this.log.push({ time, kind: { type: 'dropout' } })
    this.release(time, 'dropout')
  }

  /**
   * An acknowledgement of a completed return-ramp command permits `active`. Later workout targets
   * can already be queued (especially in a continuously ramping step). Pre-completion commands
   * and all commands from before a control boundary cannot activate.
   */
  acknowledge(id: number, success: boolean, time: number): void {
    if (!Number.isFinite(time)) throw new ErgBailoutError('invalidInput')
    if (!(time >= this.lastTime)) throw new ErgBailoutError('timeWentBackwards')
    this.lastTime = time
    this.expireAutomaticRamp(time)
    const completedRampAck =
      this.current === 'spinningUp' &&
      this.completedRampRequestID !== undefined &&
      id >= this.completedRampRequestID &&
      id <= this.latest.id
    if (!(id === this.latest.id || completedRampAck)) return
    if (!success) {
      this.release(time, 'commandFailed')
      return
    }
    if (this.current === 'released' || this.current === 'heldOff') this.acknowledgedFloor = true
    if (
      this.current === 'spinningUp' &&
      this.rampStart !== undefined &&
      time - this.rampStart >= this.config.rampSeconds &&
      completedRampAck &&
      (this.manualRamp ||
        (this.lastSampleTime !== undefined && time - this.lastSampleTime <= this.config.maximumSampleGapSeconds))
    ) {
      this.rampStart = undefined
      this.spinStart = undefined
      if (!this.resumedWithoutLockout) this.lockoutUntil = time + this.config.lockoutSeconds
      this.resumedWithoutLockout = false
      this.transition('active', time)
      this.log.push({ time, kind: { type: 'resumed' } })
    }
  }

  private expireAutomaticRamp(time: number): void {
    if (
      this.current === 'spinningUp' &&
      this.rampStart !== undefined &&
      !this.manualRamp &&
      this.lastSampleTime !== undefined &&
      time - this.lastSampleTime > this.config.maximumSampleGapSeconds
    ) {
      this.release(time, 'sampleGap')
    }
  }

  private release(time: number, reason: ErgReason): void {
    this.sampleCutoff = time
    this.hasControlBoundary = true
    if (this.current === 'released' || this.current === 'heldOff') {
      // Invalidate pending requests on failures and dropouts.
      if (reason === 'commandFailed' || reason === 'dropout') {
        this.spinStart = undefined
        this.acknowledgedFloor = false
        this.issue(this.config.idleWatts, time)
      }
      return
    }
    const byRider = reason === 'stopped' || reason === 'stalled'
    const holdOff =
      byRider && this.lastRiderRelease !== undefined && time - this.lastRiderRelease <= this.config.heldOffWindowSeconds
    if (byRider) this.lastRiderRelease = time
    this.rampStart = undefined
    this.completedRampRequestID = undefined
    this.manualRamp = false
    this.resumedWithoutLockout = false
    this.spinStart = undefined
    this.stopStart = undefined
    this.stallStart = undefined
    this.evidenceUsesCadence = undefined
    this.acknowledgedFloor = false
    this.transition('released', time)
    this.log.push({ time, kind: { type: 'released', reason } })
    if (holdOff) this.transition('heldOff', time)
    this.issue(this.config.idleWatts, time)
  }

  private transition(next: ErgState, time: number): void {
    if (this.current === next) return
    this.log.push({ time, kind: { type: 'stateChanged', from: this.current, to: next } })
    this.current = next
  }

  private issue(watts: number, time: number): void {
    // Overflow cannot silently wrap a command identity into an old acknowledgement.
    if (!(this.nextID < Number.MAX_SAFE_INTEGER && Number.isFinite(watts) && watts >= 0)) {
      throw new Error('request identity or target exhausted')
    }
    this.latest = { id: this.nextID, watts, time }
    this.nextID += 1
  }
}

/**
 * Bridges workout state and actual sample/acknowledgement input to the safety planner. Transport
 * connectivity gates delivery, never fabricates an acknowledgement.
 */
export class ErgRideControl {
  private readonly bailout: ErgBailout
  private started = false
  private wasPaused = false

  /** `ftp` is absent for a ride without an FTP; see `ErgBailout`. */
  constructor(time: number, target: number, ftp: Reading, configuration: ErgConfiguration = ergConfiguration()) {
    this.bailout = new ErgBailout(time, target, ftp, configuration)
  }

  get planner(): ErgBailout {
    return this.bailout
  }

  update(
    time: number,
    workout: RuntimeState,
    waiting: boolean,
    readings: SensorReadings | null | undefined,
    ftp: Reading,
    supportedRange?: PowerRange,
  ): void {
    const desired = workout.currentTarget?.watts ?? 0
    const target = supportedRange === undefined ? desired : clampPower(supportedRange, desired)
    if (waiting) return
    if (!this.started) {
      this.started = true
      this.bailout.start(time, target)
    }
    if (workout.paused || workout.completed) {
      if (!this.wasPaused || this.bailout.state === 'active' || this.bailout.state === 'spinningUp') {
        this.bailout.pause(time)
      }
    } else if (this.wasPaused) {
      this.bailout.resumeWorkout(time, target)
    } else {
      this.bailout.tick(time, target)
      if (readings !== null && readings !== undefined) {
        this.bailout.sample(time, readings.cadence, readings.power, target, ftp)
      }
    }
    this.wasPaused = workout.paused || workout.completed
  }

  /**
   * After a free effort the idle floor is requested at once, and the next update that may
   * command the trainer re-enters ERG through the start ramp, whatever state ERG was in before.
   */
  endFreeEffort(time: number): void {
    this.started = false
    this.wasPaused = false
    this.bailout.resetToFloor(time)
  }

  dropout(time: number): void {
    // A pause followed by loss of control must not leave an immediate-resume command deferred
    // until reconnect. A still-paused workout will establish a new pause boundary.
    this.wasPaused = false
    this.bailout.dropout(time)
  }

  acknowledge(id: number, success: boolean, time: number): void {
    this.bailout.acknowledge(id, success, time)
  }
}

/** What the ride journals about a free effort's release from ERG. */
export type FreeEffortReleaseEvent = 'freeEffortReleased' | 'freeEffortReleaseFailed'

export type FreeEffortReleaseState = 'idle' | 'releasing' | 'released' | 'failed'

/**
 * Where a trainer's release from ERG stands during a free effort. The release is sent once per
 * connection, only while the control point can take it, and only the trainer's response to the
 * written command decides it: a release dropped before it was written is sent again later.
 */
export class FreeEffortRelease {
  private current: FreeEffortReleaseState = 'idle'

  get state(): FreeEffortReleaseState {
    return this.current
  }

  /** Whether to send the release now. Never while control is failing or blocked, and never again after a failure in this effort. */
  begin(canCommand: boolean): boolean {
    if (this.current !== 'idle' || !canCommand) return false
    this.current = 'releasing'
    return true
  }

  /**
   * The trainer's response to the written release, or null when it was dropped before being
   * written. Returns the event to journal.
   */
  complete(success: boolean | null): FreeEffortReleaseEvent | undefined {
    if (this.current !== 'releasing') return undefined
    if (success === true) {
      this.current = 'released'
      return 'freeEffortReleased'
    }
    if (success === false) {
      this.current = 'failed'
      return 'freeEffortReleaseFailed'
    }
    this.current = 'idle'
    return undefined
  }

  /** The trainer has no way to release ERG. */
  unavailable(): FreeEffortReleaseEvent | undefined {
    if (this.current !== 'idle') return undefined
    this.current = 'failed'
    return 'freeEffortReleaseFailed'
  }

  /** A confirmed release no longer holds once the trainer or its control is lost. */
  controlLost(): void {
    if (this.current === 'released') this.current = 'idle'
  }
}
