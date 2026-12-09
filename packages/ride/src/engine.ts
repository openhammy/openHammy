// The ride: workout clock, step advancement, ERG control and 1 Hz recording. Ported from the Swift
// RideEngine, with Combine and Dispatch replaced by a plain event loop: a `Signal` for each
// publisher, a `RideTicking` for the once-a-second timer, and an injected `nextTurn` for the one
// place the engine defers work to the next turn of the loop. Nothing here touches the DOM or the
// Web Bluetooth API; the adapter that does is a `RideTrainer`.
//
// The engine owns every piece of ride state and advances from three independent drivers: the
// sensor notifications, its own timer, and a refresh when the page returns to the foreground. None
// of them depends on a view being on screen, and elapsed time always comes from the monotonic
// clock, never from counting ticks, so a delayed or missing tick only delays what is shown and
// recorded, never what the clock says. `ReadOnlyRideDriver.poll()` is idempotent: calling it often
// cannot advance a step twice or duplicate an event.

import { type LibraryWorkout, coolDownStep, durationOf, freeEffortSteps, isFreeRide, profileOf } from '@openhammy/domain/libraryWorkout'
import { type MonotonicTimeSource, PedallingStartGate, RideSampleSchedule, systemRideClock } from './clock'
import { ErgRideControl, FreeEffortRelease } from './erg'
import { type Capabilities, type FreeRideRelease, controllable, freeRideRelease } from './ftms'
import { RideEnergy } from './energy'
import { GearControl, type GearTrainer, gearCount, gearTrainerOf } from './gears'
import { HeartRateTrace } from './heartRateTrace'
import { type RideHapticMoment, ergEventMoment, stepChangeMoment } from './haptics'
import {
  type RideEventKind,
  type RideJournalStore,
  RideRecorder,
  type RideSource,
  describeError,
} from './recorder'
import { ReadOnlyRideDriver, type RideSnapshot, type RuntimeState } from './runtime'
import { type SensorReadings, sensorReadings } from './sensors'

// MARK: The event loop

/** A publisher that never fails and holds no value (Combine's `PassthroughSubject`). Listeners run in the order they subscribed. */
export class Signal<Value = void> {
  private listeners: ((value: Value) => void)[] = []

  /** Calls `listener` on every `send` from now on; the returned function stops it. */
  subscribe(listener: (value: Value) => void): () => void {
    this.listeners.push(listener)
    return () => {
      this.listeners = this.listeners.filter((candidate) => candidate !== listener)
    }
  }

  send(value: Value): void {
    for (const listener of [...this.listeners]) listener(value)
  }
}

/** What drives the engine's clock once a second when no notification does. */
export interface RideTicking {
  /** Starts (or realigns) the ticks; each calls `handler`. */
  restart(handler: () => void): void
  stop(): void
}

interface HostTimers {
  setInterval(handler: () => void, milliseconds: number): unknown
  clearInterval(handle: unknown): void
  setTimeout(handler: () => void, milliseconds: number): unknown
}

function hostTimers(): HostTimers {
  const host = globalThis as unknown as Partial<HostTimers>
  if (host.setInterval === undefined || host.clearInterval === undefined || host.setTimeout === undefined) {
    throw new Error('This environment has no timers')
  }
  return host as HostTimers
}

/**
 * A repeating one-second deadline owned by the engine, not by any view. A restart realigns its
 * cadence, and `stop` cancels it.
 */
export class IntervalRideTicker implements RideTicking {
  private handle: unknown

  restart(handler: () => void): void {
    this.stop()
    this.handle = hostTimers().setInterval(handler, 1000)
  }

  stop(): void {
    if (this.handle === undefined) return
    hostTimers().clearInterval(this.handle)
    this.handle = undefined
  }
}

/** Runs `action` on a later turn of the event loop, after the code that caused it has finished. */
export type NextTurn = (action: () => void) => void

const defaultNextTurn: NextTurn = (action) => {
  hostTimers().setTimeout(action, 0)
}

// MARK: The trainer as a ride sees it

/**
 * The trainer and sensors as a ride sees them: their connection and control state, the readings
 * collected since the last sample, the two trainer commands and the events that wake the ride. The
 * browser's Bluetooth adapter is one; tests drive a scripted one.
 */
export interface RideTrainer {
  readonly trainerConnected: boolean
  readonly capabilities: Capabilities
  readonly controlGranted: boolean
  /** Set while a control failure is being handled; no new command should be queued meanwhile. */
  readonly controlBlocked: boolean
  /** Fires on every sensor notification. */
  readonly notificationTicks: Signal<void>
  /** The trainer's measured power as each reading arrives, for the first pedal stroke. */
  readonly trainerPowerObservations: Signal<number>
  /** Control granted, lost and failed commands, journalled with the ride. */
  readonly controlEvents: Signal<RideEventKind>
  /** The connection, capabilities or control grant changed. */
  readonly stateChanges: Signal<void>
  /** The live readings, with the trainer's speed; virtual gears follow it. Absent where there is no speed. */
  readonly readings?: SensorReadings
  /** Brings the readings up to date from the transport. */
  refresh(): void
  /** The readings since the last call: the ride's next sample. */
  consumeReadings(): SensorReadings
  /** Releases every sensor at the end of a ride. */
  disconnectAll(): void
  /** From the first pedal stroke the connections must survive locking and backgrounding. */
  beginRide(): void
  endRide(): void
  /** Asks the trainer to hold `watts`; `completion` reports its response. */
  setTarget(watts: number, completion: (success: boolean) => void): void
  /**
   * Leaves ERG for a free effort; `completion` is the trainer's response, or null when the command
   * was dropped before it was written.
   */
  release(release: FreeRideRelease, completion: (success: boolean | null) => void): void
}

/** The FTP captured at start; absent only for the Ramp Test ridden before an FTP was entered, and for a free ride, which has no target to scale. */
export interface RideFtp {
  readonly watts: number
}

export interface RideEngineOptions {
  readonly workout: LibraryWorkout
  readonly ftp: RideFtp | null
  readonly source: RideSource
  readonly sensors: RideTrainer
  /** Where the ride is journalled, fixed when the ride is started (the Swift `ridesDirectory`). */
  readonly journal: RideJournalStore
  /** The plan entry the ride was started from, recorded with the ride so the plan marks it Done. */
  readonly planEntryId?: string
  /**
   * Whether the rider allows saving their heart rate. The screen shows the live reading either
   * way; the recorded ride has one only when this says yes as the sample is taken.
   */
  readonly savesHeartRate?: () => boolean
  /** The monotonic clock the ride is measured on; the system's by default. */
  readonly clock?: MonotonicTimeSource
  readonly ticker?: RideTicking
  /** Plays a ride moment's haptic. */
  readonly haptic?: (moment: RideHapticMoment) => void
  /** The simulated journal write failure of debug builds. */
  readonly failsRecording?: boolean
  /** The wall clock that labels what is journalled; never measures time. */
  readonly wallDate?: () => Date
  /** Where work deferred to the next turn runs; a timer of 0 ms by default. */
  readonly nextTurn?: NextTurn
}

/** The rider's virtual gear while they set the resistance. */
export interface GearState {
  readonly gear: number
  readonly count: number
  readonly canShiftDown: boolean
  readonly canShiftUp: boolean
}

export class RideEngine {
  readonly workout: LibraryWorkout
  /** The FTP captured at start; null only for the Ramp Test ridden before an FTP was entered, and for a free ride, which has no target to scale. */
  readonly ftp: RideFtp | null
  readonly source: RideSource
  readonly sensors: RideTrainer
  readonly journalStore: RideJournalStore
  /** The plan entry the ride was started from. */
  readonly planEntryId: string | undefined

  /** Fires after every turn that may have changed the state below (the Swift `@Published` properties). */
  readonly changes = new Signal<void>()

  snapshot: RideSnapshot | null = null
  error: string | null = null
  recorder: RideRecorder | null = null
  startGate = new PedallingStartGate()
  erg: ErgRideControl | null = null
  /** Where the trainer's release from ERG stands during the free effort; idle outside it. */
  freeEffortRelease = new FreeEffortRelease()
  /** The rider's virtual gear; nothing is sent to the trainer until their first shift. */
  readonly gears = new GearControl()
  /** The energy spent so far, from the power on each 1 Hz sample. Not recorded with the ride. */
  energy = new RideEnergy()
  /** The heart rate read so far, for the line over the ride's profile. Live only: kept whether or not the rider saves heart rate, and not recorded with the ride. */
  heartRateTrace = new HeartRateTrace()
  /** The power read each second of the ride so far, drawn as the free ride's line. */
  readonly powerTrace: number[] = []

  private readonly savesHeartRate: () => boolean
  private readonly clock: MonotonicTimeSource
  private readonly haptic: (moment: RideHapticMoment) => void
  private readonly failsRecording: boolean
  private readonly wallDate: () => Date
  private readonly nextTurn: NextTurn
  private readonly ticker: RideTicking
  private readonly freeEffort: ReadonlySet<number>

  private driver: ReadOnlyRideDriver | null = null
  private schedule = new RideSampleSchedule()
  private lastErgRequest: number | null = null
  private handledSafetyEvents = 0
  private pendingControlEvents: { kind: RideEventKind; date: Date }[] = []
  private lastTrainerConnected = false
  private lastCapabilities: Capabilities = {}
  private lastControlGranted = false
  private stopped = false
  /** The free effort was in progress at the last ERG update. */
  private heldFreeEffort = false
  private subscriptions: (() => void)[] = []

  constructor(options: RideEngineOptions) {
    this.workout = options.workout
    this.ftp = options.ftp
    this.source = options.source
    this.sensors = options.sensors
    this.journalStore = options.journal
    this.planEntryId = options.planEntryId
    this.savesHeartRate = options.savesHeartRate ?? (() => false)
    this.clock = options.clock ?? systemRideClock().source
    this.ticker = options.ticker ?? new IntervalRideTicker()
    this.haptic = options.haptic ?? (() => {})
    this.failsRecording = options.failsRecording ?? false
    this.wallDate = options.wallDate ?? (() => new Date())
    this.nextTurn = options.nextTurn ?? defaultNextTurn
    this.freeEffort = freeEffortSteps(options.workout)
  }

  private get ftpWatts(): number | null {
    return this.ftp === null ? null : this.ftp.watts
  }

  private now(): number {
    return this.clock.now()
  }

  get controlsResistance(): boolean {
    return this.source === 'trainer' && controllable(this.sensors.capabilities)
  }

  get waitingForPedalling(): boolean {
    return this.source === 'trainer' && !this.startGate.started
  }

  get ergReleased(): boolean {
    return this.controlsResistance && !this.inFreeEffort && this.erg?.planner.state !== 'active'
  }

  /**
   * The 20-minute test's effort leaves resistance to the rider: its target is shown, the trainer
   * is released from ERG, no target power is sent and the ERG bail-out stays out of the way.
   */
  get inFreeEffort(): boolean {
    const state = this.snapshot?.workout
    if (this.source !== 'trainer' || state === undefined || state.completed || state.stepIndex === null) return false
    return this.freeEffort.has(state.stepIndex)
  }

  /**
   * The gear the rider is in, when they can shift: they set the resistance and the trainer takes
   * simulation or resistance levels. Absent for a trainer ERG can't leave, or after a release failed.
   */
  get gearState(): GearState | undefined {
    const trainer = this.gearTrainer()
    if (trainer === undefined || this.freeEffortRelease.state === 'failed') return undefined
    const gear = this.gears.gear(trainer)
    return { gear, count: gearCount, canShiftDown: gear > 1, canShiftUp: gear < gearCount }
  }

  /** Shifts `delta` gears (negative is easier); nothing happens at the end of the range or where gears aren't available. */
  shiftGear(delta: number): void {
    const trainer = this.gearTrainer()
    if (trainer === undefined || this.waitingForPedalling || this.stopped || this.freeEffortRelease.state === 'failed') return
    this.observeGears()
    if (this.gears.shift(delta, trainer) === undefined) return
    const command = this.gears.command(trainer, this.sensors.readings?.speed)
    if (command !== undefined && this.freeEffortRelease.state === 'released') this.sendGear(command)
    this.changes.send()
  }

  private gearTrainer(): GearTrainer | undefined {
    if (!this.controlsResistance || !this.inFreeEffort) return undefined
    return gearTrainerOf(this.sensors.capabilities, freeRideRelease(this.sensors.capabilities))
  }

  private observeGears(): void {
    const readings = this.sensors.readings
    if (readings !== undefined) this.gears.observe(readings.speed, readings.cadence)
  }

  private sendGear(command: FreeRideRelease): void {
    if (!this.sensors.trainerConnected || this.sensors.controlBlocked) return
    this.gears.sent(command, this.now())
    this.sensors.release(command, () => this.changes.send())
  }

  /** The road steepness a ratio gear needs moves with the trainer's speed: sent when it has, at most once a second. */
  private followGears(): void {
    if (!this.gears.hasShifted || this.freeEffortRelease.state !== 'released') return
    const trainer = this.gearTrainer()
    if (trainer === undefined) return
    const command = this.gears.follow(trainer, this.sensors.readings?.speed, this.now())
    if (command !== undefined) this.sendGear(command)
  }

  /**
   * The cool-down an open-ended test goes to when the rider ends the effort now: set while a
   * rising step of the Ramp Test is current, undefined in its warm-up and cool-down and in every
   * other workout.
   */
  get coolDownStep(): number | undefined {
    const state = this.snapshot?.workout
    if (this.stopped || this.waitingForPedalling || state === undefined || state.completed || state.stepIndex === null) return undefined
    return coolDownStep(this.workout, state.stepIndex)
  }

  /** Every flattened step the ride has entered so far. */
  get enteredSteps(): number[] {
    const entered: number[] = []
    for (const event of this.driver?.workoutEvents ?? []) {
      if (event.kind.type === 'stepEntered') entered.push(event.kind.index)
    }
    return entered
  }

  /** The saved ride's identity once recording has begun. */
  get rideID(): string | undefined {
    return this.recorder?.rideID
  }

  /** Begins the ride. Called once, when the rider starts it. */
  start(): void {
    if (this.driver !== null || this.stopped) return
    this.lastTrainerConnected = this.sensors.trainerConnected
    this.lastCapabilities = this.sensors.capabilities
    this.lastControlGranted = this.sensors.controlGranted
    this.subscribe()
    this.ticker.restart(() => this.tick(true))
    this.sensors.consumeReadings()
    try {
      const rideClock: MonotonicTimeSource = this.waitingForPedalling ? { now: () => 0 } : this.clock
      this.driver = new ReadOnlyRideDriver(profileOf(this.workout), this.ftpWatts, rideClock)
      if (this.waitingForPedalling) {
        // Render the initial target/profile without advancing time or opening a journal.
        this.snapshot = this.driver.poll()
        this.updateErg()
      } else {
        this.createRecorder()
        this.perform((driver) => driver.poll())
        this.schedule.begin(this.now())
      }
    } catch (error) {
      this.error = describeError(error)
    }
    this.changes.send()
  }

  /** Stops all ride activity and stops asking for Bluetooth to outlive the foreground. */
  stop(): void {
    if (this.stopped) return
    this.stopped = true
    this.ticker.stop()
    for (const unsubscribe of this.subscriptions) unsubscribe()
    this.subscriptions = []
    this.sensors.endRide()
    this.changes.send()
  }

  /**
   * Ends the ride for good: all activity stops, and a trainer ride releases the trainer and the
   * sensors. A simulated ride leaves them connected.
   */
  end(): void {
    this.stop()
    if (this.source === 'trainer') this.sensors.disconnectAll()
  }

  /** Brings the visible state up to date, e.g. when the page returns to the foreground. */
  refresh(): void {
    this.tick(true)
  }

  // MARK: Drivers

  private subscribe(): void {
    const sensors = this.sensors
    this.subscriptions.push(
      sensors.notificationTicks.subscribe(() => this.tick(false)),
      sensors.trainerPowerObservations.subscribe((power) => this.beginPedalling(power)),
      sensors.controlEvents.subscribe((kind) => this.controlEvent(kind)),
      // Deferred one turn so the transport finishes the mutation that caused the change.
      sensors.stateChanges.subscribe(() => this.nextTurn(() => this.reconcileTransport())),
    )
  }

  private tick(refreshReadings: boolean): void {
    if (this.stopped) return
    const wasWaiting = this.waitingForPedalling
    if (refreshReadings) this.sensors.refresh()
    if (wasWaiting) {
      this.updateErg()
      this.changes.send()
      return
    }
    this.observeGears()
    this.followGears()
    const previousStep = this.snapshot?.workout.stepIndex
    this.perform((driver) => driver.poll(), { updateControl: false })
    const state = this.snapshot?.workout
    if (state === undefined) {
      this.changes.send()
      return
    }
    // Only the clock moving on counts: a rider's skip has its own hold feedback.
    this.play(stepChangeMoment(previousStep, state.stepIndex))
    if (state.completed) {
      this.updateErg()
    } else if (this.schedule.due(this.now())) {
      this.recordSample(state)
    } else {
      // Not a sample second, but a step change or ramp may still need a trainer target now.
      this.updateErg()
    }
    this.changes.send()
  }

  private reconcileTransport(): void {
    if (this.stopped) return
    const connected = this.sensors.trainerConnected
    if (connected !== this.lastTrainerConnected) {
      this.lastTrainerConnected = connected
      if (this.source === 'trainer') {
        this.recorder?.connectionChanged(connected, this.snapshot?.workout.elapsedSeconds)
        if (!connected) {
          this.loseControl()
        } else {
          this.updateErg()
        }
      }
    }
    if (!sameCapabilities(this.sensors.capabilities, this.lastCapabilities)) {
      this.lastCapabilities = this.sensors.capabilities
      this.updateErg()
    }
    if (this.sensors.controlGranted !== this.lastControlGranted) {
      this.lastControlGranted = this.sensors.controlGranted
      if (this.lastControlGranted) this.updateErg()
    }
    this.changes.send()
  }

  private controlEvent(kind: RideEventKind): void {
    if (kind === 'controlLost' || kind === 'commandFailed') this.loseControl()
    this.journal(kind)
    this.changes.send()
  }

  /**
   * ERG targets are invalid once the trainer or its control is lost. During the free effort ERG
   * is not held, so nothing is released; a confirmed release is sent again on reconnect.
   */
  private loseControl(): void {
    this.lastErgRequest = null
    if (this.inFreeEffort) {
      this.freeEffortRelease.controlLost()
      return
    }
    try {
      this.erg?.dropout(this.now())
    } catch {
      // `try?` in Swift: a dropout the planner refuses changes nothing.
    }
    this.logSafetyEvents()
  }

  private journal(kind: RideEventKind): void {
    if (this.recorder === null) {
      this.pendingControlEvents.push({ kind, date: this.wallDate() })
    } else {
      this.recorder.controlEvent(kind, this.snapshot?.workout.elapsedSeconds)
    }
  }

  // MARK: Starting

  private createRecorder(): void {
    this.recorder = new RideRecorder(
      {
        workoutId: this.workout.id,
        workoutName: this.workout.name,
        plannedSeconds: durationOf(this.workout),
        source: this.source,
        tolerance: profileOf(this.workout).tolerance,
        ...(this.planEntryId === undefined ? {} : { planEntryId: this.planEntryId }),
      },
      this.ftpWatts,
      this.journalStore,
      { failsRecording: this.failsRecording, wallDate: this.wallDate },
    )
    for (const { kind, date } of this.pendingControlEvents) this.recorder.controlEvent(kind, 0, date)
    this.pendingControlEvents = []
    this.play('workoutStarted')
  }

  private play(moment: RideHapticMoment | undefined): void {
    if (moment === undefined) return
    this.haptic(moment)
  }

  private beginPedalling(power: number): void {
    // Swift copies the gate and keeps the copy only once the ride has started. While waiting, the
    // gate is unstarted, so a fresh one is that copy.
    const gate = new PedallingStartGate()
    if (this.stopped || !this.waitingForPedalling || !gate.observe(power)) return
    if (this.driver === null) return
    try {
      const driver = new ReadOnlyRideDriver(profileOf(this.workout), this.ftpWatts, this.clock)
      // Discard observations collected during the waiting phase.
      this.sensors.consumeReadings()
      this.driver = driver
      this.startGate = gate
      // From the first stroke the connections must survive locking and backgrounding.
      this.sensors.beginRide()
      this.createRecorder()
      this.perform((current) => current.poll())
      const state = this.snapshot?.workout
      if (state !== undefined) {
        this.recorder?.sample(this.recordedState(state), { power })
        this.energy.add(power, state.elapsedSeconds)
      }
      this.schedule.begin(this.now())
      // Align cadence once to the actual start; subsequent notifications never reset it.
      this.ticker.restart(() => this.tick(true))
    } catch (error) {
      this.error = describeError(error)
    }
    this.changes.send()
  }

  // MARK: Rider actions

  /**
   * Runs one of the rider's actions on the workout (`pause`, `skip`, `extend`…), records the events
   * it caused, brings the trainer's target up to date and, if the workout is complete, saves the
   * ride. Does nothing while waiting for the first stroke.
   */
  perform(action: (driver: ReadOnlyRideDriver) => RideSnapshot, options: { updateControl?: boolean } = {}): void {
    const driver = this.driver
    if (this.waitingForPedalling || driver === null) return
    try {
      this.snapshot = action(driver)
      this.error = null
    } catch (error) {
      this.error = describeError(error)
    }
    this.recorder?.record(driver.workoutEvents)
    if (options.updateControl ?? true) this.updateErg()
    const state = this.snapshot?.workout
    if (state !== undefined && state.completed && this.recorder?.isRecording === true) {
      this.recordSample(state)
      if (this.source === 'trainer') this.sensors.disconnectAll()
      this.recorder.finish(false)
    }
    this.changes.send()
  }

  /**
   * Ends an open-ended test's effort: the rising steps stop and the cool-down starts at once, so
   * the ride goes on to its cool-down and finishes as a completed test ride.
   */
  startCoolDown(): void {
    const step = this.coolDownStep
    if (step === undefined) return
    this.perform((driver) => driver.skipTo(step))
  }

  /** Saves the ride so far to History and releases the trainer. A free ride has no planned end to fall short of, so End saves it as finished. */
  savePartialRide(): void {
    const state = this.snapshot?.workout
    if (state !== undefined) this.recordSample(state)
    if (this.source === 'trainer') this.sensors.disconnectAll()
    const elapsed = this.snapshot?.workout.elapsedSeconds
    if (isFreeRide(this.workout)) {
      this.recorder?.controlEvent('workoutCompleted', elapsed)
      this.recorder?.finish(false)
    } else {
      this.recorder?.finish(true, elapsed)
    }
    this.changes.send()
  }

  discardRide(): void {
    this.recorder?.discard()
    this.changes.send()
  }

  // MARK: Recording and ERG

  private recordSample(state: RuntimeState): void {
    const readings = this.source === 'trainer' ? this.sensors.consumeReadings() : {}
    this.updateErg(readings)
    if (readings.power !== undefined) this.powerTrace.push(readings.power)
    this.recorder?.sample(this.recordedState(state), recordedReadings(readings, this.savesHeartRate()))
    this.energy.add(readings.power, state.elapsedSeconds)
    this.heartRateTrace.add(readings.heartRate, state)
  }

  /** A free ride records no target power: the rider, not a target, sets the resistance. */
  private recordedState(state: RuntimeState): RuntimeState {
    return isFreeRide(this.workout) ? { ...state, currentTarget: null } : state
  }

  private updateErg(readings?: SensorReadings): void {
    const workout = this.snapshot?.workout
    if (!this.controlsResistance || workout === undefined) return
    // Free effort: the trainer leaves ERG and no target power is requested meanwhile.
    if (this.inFreeEffort) {
      this.heldFreeEffort = true
      this.releaseForFreeEffort()
      return
    }
    const now = this.now()
    try {
      if (this.heldFreeEffort) {
        // Back from the free effort: the idle floor first, then the start ramp to the target.
        this.heldFreeEffort = false
        this.freeEffortRelease = new FreeEffortRelease()
        this.erg?.endFreeEffort(now)
      }
      if (this.erg === null) {
        this.erg = new ErgRideControl(now, workout.currentTarget?.watts ?? 0, this.ftpWatts)
      }
      if (this.sensors.trainerConnected) {
        this.erg.update(
          now,
          workout,
          this.waitingForPedalling || !this.sensors.controlGranted,
          readings,
          this.ftpWatts,
          this.sensors.capabilities.range,
        )
      }
      this.logSafetyEvents()
      const request = this.erg.planner.request
      if (!this.sensors.trainerConnected || workout.completed || request.id === this.lastErgRequest) return
      this.lastErgRequest = request.id
      this.sensors.setTarget(request.watts, (success) => {
        try {
          this.erg?.acknowledge(request.id, success, this.now())
        } catch {
          // `try?` in Swift: an acknowledgement the planner refuses changes nothing.
        }
        this.logSafetyEvents()
        this.changes.send()
      })
    } catch (error) {
      this.error = describeError(error)
    }
  }

  /**
   * Sends the release once per connection and journals its acknowledged outcome. A failed release
   * is not retried during the effort; the ride screen and the result say so.
   */
  private releaseForFreeEffort(): void {
    const release = freeRideRelease(this.sensors.capabilities)
    if (release === undefined) {
      const kind = this.freeEffortRelease.unavailable()
      if (kind !== undefined) this.journal(kind)
      return
    }
    if (!this.freeEffortRelease.begin(this.sensors.trainerConnected && !this.sensors.controlBlocked)) return
    // After a shift, a release sent again (a new connection) carries the rider's gear, not the flat road.
    const trainer = gearTrainerOf(this.sensors.capabilities, release)
    const gearCommand = trainer === undefined ? undefined : this.gears.command(trainer, this.sensors.readings?.speed)
    const command = gearCommand ?? release
    this.gears.sent(command, this.now())
    this.sensors.release(command, (success) => {
      const kind = this.freeEffortRelease.complete(success)
      if (kind !== undefined) this.journal(kind)
      this.sendShiftedGear(command)
      this.changes.send()
    })
  }

  /**
   * A shift made while the release was still waiting is not sent over it: the trainer session keeps
   * one pending command and would drop the release's completion. Once released, the gear goes out.
   */
  private sendShiftedGear(releasedWith: FreeRideRelease): void {
    if (this.freeEffortRelease.state !== 'released') return
    const trainer = this.gearTrainer()
    const command = trainer === undefined ? undefined : this.gears.command(trainer, this.sensors.readings?.speed)
    if (command !== undefined && JSON.stringify(command) !== JSON.stringify(releasedWith)) this.sendGear(command)
  }

  private logSafetyEvents(): void {
    const events = this.erg?.planner.events
    if (events === undefined) return
    const pending = events.slice(this.handledSafetyEvents)
    for (const event of pending) {
      let kind: RideEventKind | undefined
      switch (event.kind.type) {
        case 'released':
          kind = 'ergReleased'
          break
        case 'resumed':
          kind = 'ergResumed'
          break
        case 'dropout':
          // Connection and pause are journalled separately.
          kind = undefined
          break
        case 'stateChanged': {
          const hasReleaseReason = pending.some((candidate) => candidate.time === event.time && candidate.kind.type === 'released')
          switch (event.kind.to) {
            case 'spinningUp':
              kind = 'spinningUp'
              break
            case 'heldOff':
              kind = 'ergHeldOff'
              break
            case 'released':
              kind = hasReleaseReason ? undefined : 'ergReleased'
              break
            case 'active':
              kind = undefined
              break
          }
          break
        }
      }
      if (kind !== undefined) {
        this.play(ergEventMoment(kind))
        const date = new Date(this.wallDate().getTime() + (event.time - this.now()) * 1000)
        if (this.recorder === null) {
          this.pendingControlEvents.push({ kind, date })
        } else {
          this.recorder.controlEvent(kind, this.snapshot?.workout.elapsedSeconds, date)
        }
      }
    }
    this.handledSafetyEvents = events.length
  }
}

/** What the ride records from these readings: the heart rate only for a rider who consents (`SensorReadings.recorded(savingHeartRate:)`). */
function recordedReadings(readings: SensorReadings, savingHeartRate: boolean): SensorReadings {
  if (savingHeartRate || readings.heartRate === undefined) return readings
  return sensorReadings({ power: readings.power, cadence: readings.cadence })
}

/** Whether two capability sets say the same (the Swift `!=` on a value type). */
function sameCapabilities(left: Capabilities, right: Capabilities): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}
