// A scripted transport for tests and demos, ported from the Swift DebugSimulatedTrainer (a DEBUG-only
// type there). It neither discovers devices nor sends BLE commands. The caller serializes access,
// advances its injected monotonic clock, and explicitly supplies observations and command outcomes.
// No outcome or sensor value is synthesized.
//
// It scripts the ERG bail-out planner and the workout runtime together; `SimulatedFtmsTrainer`
// (simulatedTrainer.ts) scripts the trainer's wire protocol instead.

import type { MonotonicTimeSource } from './clock'
import { ErgBailout, type ErgEvent, type ErgRequest, type ErgState } from './erg'
import { RuntimeError, type RuntimeEvent, type RuntimeState, WorkoutRuntime } from './runtime'
import type { FlattenedWorkout } from '@openhammy/domain/workout'

export interface DebugObservation {
  readonly powerWatts: number | null | undefined
  readonly cadenceRPM: number | null | undefined
}

export interface DebugCommandOutcome {
  readonly requestID: number
  readonly success: boolean
  readonly monotonicSeconds: number
}

export interface DebugSnapshot {
  readonly workout: RuntimeState
  readonly safetyState: ErgState
  readonly floorAcknowledged: boolean
  /** Only newly issued target-power requests. The consumer must deliver these explicitly. */
  readonly commands: readonly ErgRequest[]
}

export class DebugSimulatedTrainerError extends Error {
  readonly kind: 'unknownRequest'

  constructor(kind: 'unknownRequest') {
    super(kind)
    this.name = 'DebugSimulatedTrainerError'
    this.kind = kind
  }
}

export class DebugSimulatedTrainer {
  private readonly clock: MonotonicTimeSource
  /** The time the runtime and the planner read: the clock's, as of the last observation. */
  private readonly box: { time: number }
  private readonly ftpWatts: number | null
  private readonly runtime: WorkoutRuntime
  private readonly planner: ErgBailout
  private lastIssuedID = 0
  private readonly issuedIDs = new Set<number>()
  private readonly respondedIDs = new Set<number>()
  readonly outcomes: DebugCommandOutcome[] = []

  constructor(workout: FlattenedWorkout, ftpWatts: number | null, clock: MonotonicTimeSource) {
    const start = clock.now()
    const box = { time: start }
    const runtime = new WorkoutRuntime(workout, ftpWatts, { now: () => box.time })
    const initial = runtime.state()
    const planner = new ErgBailout(start, initial.currentTarget?.watts ?? 0, ftpWatts)
    // Make the first deliverable request a floor, not the planner's sentinel ID 0.
    planner.dropout(start)
    this.clock = clock
    this.box = box
    this.ftpWatts = ftpWatts
    this.runtime = runtime
    this.planner = planner
  }

  /** The initial floor request is returned on the first poll; an absent value means missing data, not zero. */
  poll(observation?: DebugObservation): DebugSnapshot {
    const state = this.refresh()
    if (state.paused || state.completed) {
      this.holdFloor()
    } else if (state.currentTarget !== null) {
      const target = state.currentTarget.watts
      this.planner.tick(this.box.time, target)
      if (observation !== undefined) {
        this.planner.sample(this.box.time, observation.cadenceRPM, observation.powerWatts, target, this.ftpWatts)
      }
    }
    return this.snapshot(state)
  }

  /** A transport disconnect invalidates the pending high request before emitting a new floor. */
  dropout(): DebugSnapshot {
    const state = this.refresh()
    this.planner.dropout(this.box.time)
    return this.snapshot(state)
  }

  /** Scripted first pedal stroke: requests the start ramp. It implies no acknowledgement. */
  manualResume(): DebugSnapshot {
    const state = this.refresh()
    if (!state.paused && !state.completed && state.currentTarget !== null) {
      this.planner.start(this.box.time, state.currentTarget.watts)
    }
    return this.snapshot(state)
  }

  pause(): DebugSnapshot {
    const completed = this.updateRuntime((runtime) => runtime.pause())
    if (completed !== undefined) return completed
    const state = this.runtime.state()
    this.planner.dropout(this.box.time)
    return this.snapshot(state)
  }

  resumeWorkout(): DebugSnapshot {
    return this.updateRuntime((runtime) => runtime.resume()) ?? this.pollAtCurrentTime()
  }

  skip(): DebugSnapshot {
    return this.updateRuntime((runtime) => runtime.skip()) ?? this.pollAtCurrentTime()
  }

  extend(seconds: number = WorkoutRuntime.extensionSeconds): DebugSnapshot {
    return this.updateRuntime((runtime) => runtime.extend(seconds)) ?? this.pollAtCurrentTime()
  }

  setIntensityBias(multiplier: number): DebugSnapshot {
    return this.updateRuntime((runtime) => runtime.setIntensityBias(multiplier)) ?? this.pollAtCurrentTime()
  }

  /**
   * Feed only transport-reported results for requests actually returned to the caller. Late
   * results are recorded but cannot acknowledge a newer planner request.
   */
  respond(requestID: number, success: boolean): DebugSnapshot {
    const state = this.refresh()
    if (state.paused || state.completed) {
      this.holdFloor()
    } else if (state.currentTarget !== null) {
      this.planner.tick(this.box.time, state.currentTarget.watts)
    }
    if (!this.issuedIDs.has(requestID) || this.respondedIDs.has(requestID)) {
      throw new DebugSimulatedTrainerError('unknownRequest')
    }
    this.respondedIDs.add(requestID)
    this.outcomes.push({ requestID, success, monotonicSeconds: this.box.time })
    this.planner.acknowledge(requestID, success, this.box.time)
    return this.snapshot(state)
  }

  get safetyEvents(): readonly ErgEvent[] {
    return this.planner.events
  }

  get workoutEvents(): readonly RuntimeEvent[] {
    return this.runtime.events
  }

  private holdFloor(): void {
    if (this.planner.state !== 'released' && this.planner.state !== 'heldOff') {
      this.planner.dropout(this.box.time)
    }
  }

  private advance(): void {
    const time = this.clock.now()
    if (!Number.isFinite(time)) throw new RuntimeError('invalidTime')
    if (!(time >= this.box.time)) throw new RuntimeError('clockWentBackwards')
    this.box.time = time
  }

  private refresh(): RuntimeState {
    this.advance()
    const state = this.runtime.state()
    if (state.completed) this.holdFloor()
    return state
  }

  private updateRuntime(action: (runtime: WorkoutRuntime) => void): DebugSnapshot | undefined {
    this.advance()
    const state = this.runtime.state()
    if (state.completed) {
      this.holdFloor()
      return this.snapshot(state)
    }
    action(this.runtime)
    return undefined
  }

  private pollAtCurrentTime(): DebugSnapshot {
    const state = this.runtime.state()
    if (state.paused || state.completed) {
      this.holdFloor()
    } else if (state.currentTarget !== null) {
      this.planner.tick(this.box.time, state.currentTarget.watts)
    }
    return this.snapshot(state)
  }

  private snapshot(state: RuntimeState): DebugSnapshot {
    const request = this.planner.request
    const commands: ErgRequest[] = []
    if (request.id !== this.lastIssuedID) {
      this.lastIssuedID = request.id
      this.issuedIDs.add(request.id)
      commands.push(request)
    }
    return { workout: state, safetyState: this.planner.state, floorAcknowledged: this.planner.floorAcknowledged, commands }
  }
}
