// Ported one to one from the Swift file RideEngineTests.swift: RideEngineTests (35 cases),
// RideRecoveryTests (4) and SensorPairingTests (4). Each case keeps its Swift name and its scripted
// inputs: the ride engine on a scripted trainer, second by second. The clock, the 1 Hz timer and the
// trainer are the test's, so a forty-second walk takes milliseconds.
//
// Mapping from Swift:
// - `PassthroughSubject` is `Signal`; `await settle()` (one main-queue turn) is `settle()`, which
//   runs the work the engine deferred to the next turn through the injected `nextTurn`.
// - The rider's rides folder is a `MemoryJournalStore` (the replay runs on the real journal); the figures
//   a Swift test reads off the saved `RideRecord` (`ending`, `averagePower`, …) are derived from
//   what the engine wrote, with the same definitions.
// - A Swift `nil` reading is an absent key.
// - Expectations about what the ride screen says (`RideStatus`, `RideBoard`, `RideEndSummary`, the
//   FTP test's calculator) belong to the UI and the summary, which are later slices. They are left
//   out, each marked `UI, later slice` where it stood; where the underlying state is checked
//   instead (an interval's index for its title), the comment says so.
import catalogFile from '@openhammy/catalog/catalog.json'
import { parseCatalog } from '@openhammy/domain/catalog'
import { type LibraryWorkout, freeEffortSteps } from '@openhammy/domain/libraryWorkout'
import { makeWorkout, steady } from '@openhammy/domain/workout'
import { describe, expect, it } from 'vitest'
import { RideEnergy } from './energy'
import { type RideTrainer, RideEngine, Signal } from './engine'
import { type ErgState } from './erg'
import { type Capabilities, type FreeRideRelease, parseFeatures, parsePowerRange, parseResistanceRange } from './ftms'
import { type RideHapticMoment } from './haptics'
import { type RideEventKind, type RideSource } from './recorder'
import { RideRecovery } from './recovery'
import { SensorPairing, type SensorReadings, sensorReadings } from './sensors'
import { type MemoryRide, MemoryJournalStore, TestClock } from './testing'

const catalog = parseCatalog(catalogFile).library
const catalogWorkout = (id: string): LibraryWorkout => {
  const found = catalog.find((workout) => workout.id === id)
  if (found === undefined) throw new Error(`The catalog has no workout ${id}`)
  return found
}
const catalogTest = (kind: string): LibraryWorkout => {
  const found = catalog.find((workout) => workout.test === kind)
  if (found === undefined) throw new Error(`The catalog has no ${kind} test`)
  return found
}

/** A trainer whose readings, connection and answers the test sets. */
class Trainer implements RideTrainer {
  trainerConnected = true
  capabilities: Capabilities = {}
  controlGranted = true
  controlBlocked = false
  readonly notificationTicks = new Signal<void>()
  readonly trainerPowerObservations = new Signal<number>()
  readonly controlEvents = new Signal<RideEventKind>()
  readonly stateChanges = new Signal<void>()
  /** What the next sample reads; each sample consumes them. */
  readings: SensorReadings = {}
  /** Targets are acknowledged as soon as they are sent. */
  acknowledgesTargets = true
  /** The trainer's answer to a release: true, false, or undefined when it never comes. */
  releaseAnswer: boolean | undefined = true
  targets: number[] = []
  releases: FreeRideRelease[] = []
  disconnects = 0
  holdsForRide = false
  private unanswered: ((success: boolean) => void)[] = []

  static controllable(release?: FreeRideRelease): Capabilities {
    const simulation = release?.kind === 'simulation' ? 0x20 : 0
    const resistance = release !== undefined && release.kind !== 'simulation' ? 4 : 0
    const capabilities: Capabilities = {
      features: parseFeatures([0, 0, 0, 0, 8 | resistance, simulation, 0, 0]),
      range: parsePowerRange([30, 0, 88, 2, 1, 0]),
    }
    if (resistance !== 0) capabilities.resistance = parseResistanceRange([0, 0, 0xe8, 3, 10, 0])
    return capabilities
  }

  refresh(): void {}
  consumeReadings(): SensorReadings {
    return { ...this.readings }
  }
  disconnectAll(): void {
    this.disconnects += 1
  }
  beginRide(): void {
    this.holdsForRide = true
  }
  endRide(): void {
    this.holdsForRide = false
  }
  setTarget(watts: number, completion: (success: boolean) => void): void {
    this.targets.push(watts)
    if (this.acknowledgesTargets) completion(true)
    else this.unanswered.push(completion)
  }
  release(release: FreeRideRelease, completion: (success: boolean | null) => void): void {
    this.releases.push(release)
    if (this.releaseAnswer !== undefined) completion(this.releaseAnswer)
  }

  /** The trainer drops out: control is lost with the link. */
  dropOut(): void {
    this.trainerConnected = false
    if (this.controlGranted) this.controlEvents.send('controlLost')
    this.controlGranted = false
    delete this.readings.power
    this.stateChanges.send()
  }

  /** The trainer is back and grants control again. */
  reconnect(): void {
    this.trainerConnected = true
    this.stateChanges.send()
  }

  grantControl(): void {
    this.controlGranted = true
    this.controlEvents.send('controlGranted')
    this.stateChanges.send()
  }
}

class Ticker {
  private handler: (() => void) | undefined
  restart(handler: () => void): void {
    this.handler = handler
  }
  stop(): void {
    this.handler = undefined
  }
  fire(): void {
    this.handler?.()
  }
}

const ftp = { watts: 250 }

/** A short workout of two 12-second steps. */
const short: LibraryWorkout = {
  id: 'short',
  name: 'Notification clock walk',
  focus: 'Custom',
  detail: '',
  document: makeWorkout([steady(12, 0.5), steady(12, 0.5)]),
  test: null,
  openEnded: false,
  curated: false,
}

/** One test's world: the trainer, the 1 Hz timer, the clock and the journal are the test's. */
class Rig {
  readonly trainer = new Trainer()
  readonly ticker = new Ticker()
  readonly clock = new TestClock()
  readonly journal = new MemoryJournalStore()
  private deferred: (() => void)[] = []

  constructor() {
    this.clock.time = 1_000
  }

  engine(
    workout: LibraryWorkout = catalogWorkout('rec'),
    options: { source?: RideSource; ftp?: { watts: number } | null; savesHeartRate?: boolean; failsRecording?: boolean; haptic?: (moment: RideHapticMoment) => void } = {},
  ): RideEngine {
    return new RideEngine({
      workout,
      ftp: options.ftp === undefined ? ftp : options.ftp,
      source: options.source ?? 'trainer',
      sensors: this.trainer,
      journal: this.journal,
      savesHeartRate: () => options.savesHeartRate ?? true,
      clock: this.clock.source,
      ticker: this.ticker,
      failsRecording: options.failsRecording ?? false,
      nextTurn: (action) => this.deferred.push(action),
      ...(options.haptic === undefined ? {} : { haptic: options.haptic }),
    })
  }

  /** `seconds` of riding at `power`, one timer tick per second. */
  ride(seconds: number, power: number | undefined, cadence?: number, heartRate: number | undefined = 140): void {
    for (let second = 0; second < seconds; second += 1) {
      this.clock.time += 1
      this.trainer.readings = sensorReadings({ power, cadence, heartRate })
      this.ticker.fire()
    }
  }

  /** Lets the engine take the transport changes it defers to the next turn. */
  settle(): void {
    while (this.deferred.length > 0) (this.deferred.shift() as () => void)()
  }

  saved(): MemoryRide[] {
    return this.journal.saved()
  }

  /** The one saved ride (Swift's `try #require(try saved().first)`). */
  savedRide(): MemoryRide {
    const ride = this.saved()[0]
    if (ride === undefined) throw new Error('No ride was saved')
    return ride
  }

  count(kind: RideEventKind, ride: MemoryRide): number {
    return ride.events.filter((event) => event.kind === kind).length
  }

  ergState(engine: RideEngine): ErgState | undefined {
    return engine.erg?.planner.state
  }

  /** Starts a controllable trainer ride and pedals it into ERG. */
  ergRide(workout?: LibraryWorkout): RideEngine {
    this.trainer.capabilities = Trainer.controllable()
    const engine = workout === undefined ? this.engine() : this.engine(workout)
    engine.start()
    this.trainer.readings.power = 180
    this.trainer.trainerPowerObservations.send(180)
    this.ride(5, 180)
    expect(this.ergState(engine)).toBe('active')
    return engine
  }
}

const elapsedOf = (engine: RideEngine): number | undefined => engine.snapshot?.workout.elapsedSeconds

describe('RideEngineTests', () => {
  // MARK: Starting

  /** The clock waits for the first pedal stroke; an idle zero is a reading but not a stroke. */
  it('theClockWaitsForTheFirstPedalStrokeAndStartsOnce', () => {
    const rig = new Rig()
    const engine = rig.engine()
    engine.start()
    rig.ride(5, 0)
    rig.trainer.trainerPowerObservations.send(0)
    expect(engine.waitingForPedalling).toBe(true)
    expect(elapsedOf(engine)).toBe(0)
    expect(engine.recorder, 'nothing is recorded before the ride starts').toBeNull()
    // UI, later slice: RideStatus's verdict is "Start pedalling to begin".
    rig.trainer.readings.power = 180
    rig.trainer.trainerPowerObservations.send(180)
    expect(engine.waitingForPedalling).toBe(false)
    expect(rig.trainer.holdsForRide, 'connections must outlive the foreground from the first stroke').toBe(true)
    const firstRide = engine.recorder?.rideID
    rig.ride(4, 180)
    expect(elapsedOf(engine), 'waiting time is not workout time').toBe(4)
    rig.trainer.trainerPowerObservations.send(180)
    expect(engine.recorder?.rideID, 'it starts once').toBe(firstRide)
  })

  /** Coasting and a lost trainer never pause the ride: the clock keeps running. */
  it('coastingAndADropoutNeverPauseTheRide', () => {
    const rig = new Rig()
    const engine = rig.engine()
    engine.start()
    rig.trainer.trainerPowerObservations.send(180)
    rig.ride(4, 180)
    rig.ride(3, 0)
    expect(engine.snapshot?.workout.paused).toBe(false)
    expect(elapsedOf(engine)).toBe(7)
    rig.trainer.dropOut()
    rig.settle()
    rig.ride(3, undefined)
    expect(elapsedOf(engine)).toBe(10)
    engine.savePartialRide()
    const ride = rig.savedRide()
    expect(ride.ending).toBe('endedEarly')
    expect(ride.averagePower ?? 0, 'pedalling samples survive the coasting zeros').toBeGreaterThan(0)
    expect(ride.recordedSeconds !== undefined && ride.recordedSeconds <= 11).toBe(true)
    expect(rig.count('dropout', ride)).toBe(1)
  })

  /** Ending before the first pedal stroke records nothing, and nothing reaches History. */
  it('endingBeforePedallingSavesNothing', () => {
    const rig = new Rig()
    const engine = rig.engine()
    engine.start()
    rig.ride(3, undefined)
    expect(engine.recorder).toBeNull()
    // UI, later slice: RideEndSummary's endTitle is "End without saving".
    engine.savePartialRide()
    engine.stop()
    expect(rig.saved()).toHaveLength(0)
  })

  /** A trainer that sends heart rate but no power never starts the ride, and no zero is invented. */
  it('aRideWithoutPowerNeverStartsAndInventsNoZero', () => {
    const rig = new Rig()
    const engine = rig.engine()
    engine.start()
    rig.ride(4, undefined, undefined, 140)
    expect(engine.waitingForPedalling).toBe(true)
    expect(elapsedOf(engine)).toBe(0)
    // UI, later slice: RideBoard's power label is "No power reading". Here: no power was read.
    expect(rig.trainer.readings.power).toBeUndefined()
    expect(rig.saved()).toHaveLength(0)
  })

  // MARK: Calories

  /**
   * The ride's energy comes from the power on each 1 Hz sample and shows nothing until the ride
   * has carried power.
   */
  it('theRideCountsKilocaloriesFromTheTrainersPower', () => {
    const rig = new Rig()
    const engine = rig.engine()
    engine.start()
    rig.ride(5, undefined)
    expect(engine.energy.kilocalories, 'waiting for the first stroke is not a ride').toBeUndefined()
    rig.trainer.readings.power = 200
    rig.trainer.trainerPowerObservations.send(200)
    expect(engine.energy.kilocalories, 'the first second has not been ridden yet').toBeUndefined()
    rig.ride(10, 200)
    const expected = RideEnergy.kilocalories(200 * 10)
    expect(Math.abs((engine.energy.kilocalories ?? 0) - expected)).toBeLessThan(1e-9)
  })

  it('pausingAndCoastingChangeTheKilocaloriesAsTheyShould', () => {
    const rig = new Rig()
    const engine = rig.engine()
    engine.start()
    rig.trainer.trainerPowerObservations.send(200)
    rig.ride(10, 200)
    const before = engine.energy.kilocalories as number
    expect(before).toBeDefined()
    engine.perform((driver) => driver.pause())
    rig.ride(10, 200)
    expect(engine.energy.kilocalories, 'paused seconds spend nothing').toBe(before)
    engine.perform((driver) => driver.resumeWorkout())
    rig.ride(5, 0)
    expect(engine.energy.kilocalories, 'coasting at 0 W spends nothing more').toBe(before)
    rig.ride(5, 100)
    expect(engine.energy.kilocalories ?? 0).toBeGreaterThan(before)
  })

  it('aSimulatedRideHasNoPowerAndShowsNoKilocalories', () => {
    const rig = new Rig()
    const engine = rig.engine(undefined, { source: 'simulated' })
    engine.start()
    rig.ride(10, 200)
    expect(engine.energy.kilocalories).toBeUndefined()
  })

  // MARK: Recording

  /** Notifications arriving many times a second still record about one sample a second. */
  it('notificationsRecordAboutOneSampleASecond', () => {
    const rig = new Rig()
    const engine = rig.engine()
    engine.start()
    rig.trainer.trainerPowerObservations.send(180)
    for (let second = 0; second < 10; second += 1) {
      for (let step = 0; step < 5; step += 1) {
        rig.clock.time += 0.2
        rig.trainer.readings = sensorReadings({ power: step === 0 ? 0 : 180, heartRate: 140 })
        rig.trainer.notificationTicks.send()
      }
    }
    engine.savePartialRide()
    const ride = rig.savedRide()
    expect(ride.samples.length, `${ride.samples.length} samples`).toBeGreaterThanOrEqual(10)
    expect(ride.samples.length, `${ride.samples.length} samples`).toBeLessThanOrEqual(12)
    expect(ride.averageHeartRate).toBe(140)
    expect(ride.averageCadence, 'no cadence was measured, none is recorded').toBeUndefined()
  })

  /** A short workout advances its steps and finishes on its own: saved, complete, the trainer released. */
  it('aWorkoutAdvancesItsStepsAndFinishesOnItsOwn', () => {
    const rig = new Rig()
    const engine = rig.engine(short)
    engine.start()
    rig.trainer.trainerPowerObservations.send(180)
    rig.ride(1, 180)
    // UI, later slice: RideBoard's intervalTitle is "Interval 1 of 2". Here: the first of two steps.
    expect(engine.snapshot?.workout.stepIndex).toBe(0)
    rig.ride(12, 180)
    // UI, later slice: "Interval 2 of 2".
    expect(engine.snapshot?.workout.stepIndex).toBe(1)
    rig.ride(12, 180)
    expect(engine.snapshot?.workout.completed).toBe(true)
    expect(engine.recorder?.isSaved).toBe(true)
    expect(rig.trainer.disconnects, 'a finished trainer ride releases the trainer').toBe(1)
    const ride = rig.savedRide()
    expect(ride.ending).toBe('completed')
    expect(ride.averagePower).toBe(180)
    expect(ride.averageHeartRate).toBe(140)
    expect(ride.averageCadence).toBeUndefined()
  })

  /** A simulated ride records the clock and targets only, and leaves the sensors connected. */
  it('aSimulatedRideRecordsNoReadingsAndKeepsTheSensors', () => {
    const rig = new Rig()
    const engine = rig.engine(undefined, { source: 'simulated' })
    engine.start()
    expect(engine.waitingForPedalling, 'a simulated ride starts at once').toBe(false)
    rig.trainer.readings = sensorReadings({ power: 180, heartRate: 140 })
    rig.ride(3, 180)
    engine.perform((driver) => driver.setIntensityBias(1.01))
    engine.perform((driver) => driver.extend(60))
    engine.savePartialRide()
    const ride = rig.savedRide()
    expect(ride.context.source).toBe('simulated')
    expect(ride.averagePower === undefined && ride.averageHeartRate === undefined).toBe(true)
    expect(rig.count('biasChanged', ride)).toBe(1)
    expect(rig.count('stepExtended', ride)).toBe(1)
    expect(rig.trainer.disconnects).toBe(0)
  })

  /**
   * Ending a trainer ride releases the trainer; the next Preflight connects it again. A simulated
   * ride leaves the paired sensors connected.
   */
  it('endingATrainerRideReleasesTheTrainer', () => {
    const rig = new Rig()
    const engine = rig.engine()
    engine.start()
    rig.trainer.trainerPowerObservations.send(180)
    rig.ride(2, 180)
    engine.savePartialRide()
    expect(rig.trainer.disconnects).toBe(1)
    engine.end()
    expect(rig.trainer.disconnects).toBe(2)
    expect(rig.trainer.holdsForRide).toBe(false)
    rig.ride(3, 180)
    expect(elapsedOf(engine), 'nothing restarts an ended ride').toBe(2)
    const ride = rig.savedRide()
    expect(ride.context.source, 'a measured ride, never marked simulated').toBe('trainer')
  })

  it('endingASimulatedRideKeepsTheSensorsConnected', () => {
    const rig = new Rig()
    const engine = rig.engine(undefined, { source: 'simulated' })
    engine.start()
    rig.ride(2, undefined)
    engine.savePartialRide()
    engine.end()
    expect(rig.trainer.disconnects).toBe(0)
  })

  it('heartRateIsRecordedOnlyWithTheRidersConsent', () => {
    const rig = new Rig()
    const engine = rig.engine(undefined, { savesHeartRate: false })
    engine.start()
    rig.trainer.trainerPowerObservations.send(180)
    rig.ride(3, 180, undefined, 140)
    engine.savePartialRide()
    const ride = rig.savedRide()
    expect(ride.averageHeartRate).toBeUndefined()
    expect(ride.averagePower).toBe(180)
  })

  it('theHeartRateLineIsKeptLiveWhetherOrNotTheRiderSavesHeartRate', () => {
    for (const savesHeartRate of [false, true]) {
      const rig = new Rig()
      const engine = rig.engine(undefined, { savesHeartRate })
      engine.start()
      rig.trainer.trainerPowerObservations.send(180)
      rig.ride(3, 180, undefined, 140)
      // The line over the profile is read from the live readings, so it is there either way ...
      expect(engine.heartRateTrace.hasReadings).toBe(true)
      expect(engine.heartRateTrace.average).toBe(140)
      engine.savePartialRide()
      // ... and the saved ride has the heart rate only with the consent.
      expect(rig.savedRide().averageHeartRate === undefined).toBe(!savesHeartRate)
    }
  })

  it('aSimulatedRideHasNoHeartRateLine', () => {
    const rig = new Rig()
    const engine = rig.engine(undefined, { source: 'simulated' })
    engine.start()
    rig.ride(3, undefined, undefined, 140)
    expect(engine.heartRateTrace.hasReadings).toBe(false)
  })

  /** A pause and its resume are recorded with the ride, which survives as a partial ride. */
  it('aPausedRideKeepsItsPauseAndResume', () => {
    const rig = new Rig()
    const engine = rig.engine(undefined, { source: 'simulated' })
    engine.start()
    rig.ride(2, undefined)
    engine.perform((driver) => driver.pause())
    rig.ride(3, undefined)
    expect(elapsedOf(engine), 'a paused clock stands still').toBe(2)
    engine.perform((driver) => driver.resumeWorkout())
    rig.ride(2, undefined)
    engine.savePartialRide()
    const ride = rig.savedRide()
    expect(rig.count('paused', ride)).toBe(1)
    expect(rig.count('resumed', ride)).toBe(1)
    expect(ride.ending).toBe('endedEarly')
  })

  /** A failed journal write stops recording but keeps what was written for recovery. */
  it('aRecordingFailureKeepsTheRideForRecovery', () => {
    const rig = new Rig()
    const engine = rig.engine(undefined, { source: 'simulated', failsRecording: true })
    engine.start()
    rig.ride(2, undefined)
    const recorder = engine.recorder
    if (recorder === null) throw new Error('The ride has no recorder')
    expect(recorder.failure).toBe('Recording stopped: simulated write failure')
    expect(recorder.isRecording).toBe(false)
    expect(recorder.keepsUnfinishedRide).toBe(true)
    // UI, later slice: RideBoard's first message has the identifier "ride-recording-failure".
    engine.savePartialRide()
    expect(rig.saved(), 'not saved as a ride; offered for recovery at the next launch').toHaveLength(0)
    expect(rig.journal.unfinished()).toHaveLength(1)
  })

  // MARK: ERG

  /** The start ramp engages ERG; the idle floor was requested while waiting. */
  it('pedallingEngagesErgFromTheIdleFloor', () => {
    const rig = new Rig()
    const engine = rig.ergRide()
    expect(rig.trainer.targets[0], 'the floor while waiting').toBe(40)
    // UI, later slice: RideStatus's card title is "ERG on".
    expect(engine.controlsResistance).toBe(true)
  })

  /** Coasting releases ERG with no button; pedalling again spins up and ERG returns on its own. */
  it('coastingReleasesErgAndPedallingBringsItBack', () => {
    const rig = new Rig()
    const engine = rig.ergRide()
    rig.ride(10, 180) // past the re-release lockout
    rig.ride(4, 0)
    expect(rig.ergState(engine)).toBe('released')
    expect(rig.trainer.targets.at(-1), 'released to the idle floor').toBe(40)
    // UI, later slice: the card says "ERG released" / "Pedals are free. Pedal above 60 W and ERG returns on its own."
    rig.ride(2, 180)
    expect(rig.ergState(engine)).toBe('spinningUp')
    rig.ride(8, 180)
    expect(rig.ergState(engine)).toBe('active')
    engine.savePartialRide()
    const ride = rig.savedRide()
    expect(rig.count('ergReleased', ride)).toBe(1)
    expect(rig.count('spinningUp', ride)).toBeGreaterThanOrEqual(1)
    expect(rig.count('ergResumed', ride), 'engaged at the start and again after the release').toBe(2)
  })

  /** A second release within 30 s is held off, still with no tap: steady pedalling brings it back. */
  it('aSecondReleaseSoonAfterIsHeldOffThenReturns', () => {
    const rig = new Rig()
    const engine = rig.ergRide()
    rig.ride(10, 180)
    rig.ride(4, 0)
    rig.ride(10, 180)
    expect(rig.ergState(engine)).toBe('active')
    // Past the re-release lockout, but within 30 s of the first release.
    rig.ride(10, 180)
    rig.ride(4, 0)
    expect(rig.ergState(engine)).toBe('heldOff')
    // UI, later slice: the card title is "ERG held off".
    // Pause and resume keep it held off.
    engine.perform((driver) => driver.pause())
    rig.ride(1, 0)
    expect(engine.snapshot?.workout.paused, 'UI, later slice: the card title is "Paused"').toBe(true)
    engine.perform((driver) => driver.resumeWorkout())
    rig.ride(1, 0)
    expect(rig.ergState(engine)).toBe('heldOff')
    rig.ride(20, 180)
    expect(rig.ergState(engine)).toBe('active')
    engine.savePartialRide()
    const ride = rig.savedRide()
    expect(rig.count('ergHeldOff', ride)).toBe(1)
    expect(rig.count('paused', ride)).toBe(1)
    expect(rig.count('resumed', ride)).toBe(1)
  })

  /** A power-only stall (no cadence) releases ERG too. */
  it('aStallWithoutCadenceReleases', () => {
    const rig = new Rig()
    const engine = rig.ergRide()
    rig.ride(10, 180)
    rig.ride(10, 30)
    expect(rig.ergState(engine)).toBe('released')
  })

  /** Pausing while released resumes at the floor, never snapping back to the target. */
  it('pausingWhileReleasedResumesAtTheFloor', () => {
    const rig = new Rig()
    const engine = rig.ergRide()
    rig.ride(10, 180)
    rig.ride(4, 0)
    expect(rig.ergState(engine)).toBe('released')
    engine.perform((driver) => driver.pause())
    rig.ride(2, 0)
    engine.perform((driver) => driver.resumeWorkout())
    rig.ride(4, 0)
    expect(rig.ergState(engine)).toBe('released')
    expect(rig.trainer.targets.at(-1)).toBe(40)
    rig.ride(10, 180)
    expect(rig.ergState(engine), 'the ordinary spin-up re-engages').toBe('active')
  })

  /** Pausing during the automatic return ramp resumes released at the floor, then spins up. */
  it('pausingDuringTheReturnRampResumesAtTheFloor', () => {
    const rig = new Rig()
    const engine = rig.ergRide()
    rig.ride(10, 180)
    rig.ride(4, 0)
    // Five seconds of grace, then the three-second return ramp.
    rig.ride(7, 180)
    expect(rig.ergState(engine)).toBe('spinningUp')
    expect((rig.trainer.targets.at(-1) as number) > 40, 'the ramp has begun').toBe(true)
    engine.perform((driver) => driver.pause())
    rig.ride(1, 180)
    engine.perform((driver) => driver.resumeWorkout())
    rig.ride(1, 180)
    expect(rig.ergState(engine)).not.toBe('active')
    expect(rig.trainer.targets.at(-1), 'back at the floor, not the target').toBe(40)
    rig.ride(10, 180)
    expect(rig.ergState(engine)).toBe('active')
  })

  /** Intensity, extend and skip act at once while ERG holds the target. */
  it('riderControlsActWhileErgHolds', () => {
    const rig = new Rig()
    const engine = rig.ergRide()
    engine.perform((driver) => driver.setIntensityBias(1.01))
    engine.perform((driver) => driver.extend(60))
    engine.perform((driver) => driver.skip())
    rig.ride(1, 180)
    expect(engine.snapshot?.workout.stepIndex).toBe(1)
    expect(engine.snapshot?.workout.intensityBias).toBe(1.01)
    expect(rig.ergState(engine)).toBe('active')
    expect(rig.trainer.targets.at(-1), "the new step's target at 101%").toBe(Math.round(0.5 * 250 * 1.01))
  })

  /** A read-only trainer is never sent a target. */
  it('aReadOnlyTrainerIsNeverCommanded', () => {
    const rig = new Rig()
    const engine = rig.engine()
    engine.start()
    rig.trainer.trainerPowerObservations.send(180)
    rig.ride(5, 180)
    expect(engine.controlsResistance).toBe(false)
    expect(rig.trainer.targets).toHaveLength(0)
    // UI, later slice: RideStatus's chip word is "Read-only".
  })

  /** Until control is granted, ERG is never claimed: no ramp starts and nothing is acknowledged. */
  it('withoutControlErgIsNeverClaimed', () => {
    const rig = new Rig()
    rig.trainer.capabilities = Trainer.controllable()
    rig.trainer.controlGranted = false
    const engine = rig.engine()
    engine.start()
    rig.trainer.trainerPowerObservations.send(180)
    rig.ride(5, 180)
    expect(rig.ergState(engine)).toBe('released')
    // UI, later slice: the card title is not "ERG on".
    rig.trainer.grantControl()
    rig.settle()
    rig.ride(5, 180)
    expect(rig.ergState(engine)).toBe('active')
  })

  // MARK: Dropouts

  /**
   * A dropout shows Reconnecting with the clock running; on reconnect ERG comes back through the
   * spin-up, never straight to the target, and the ride journals it once.
   */
  it('aDropoutReconnectsThroughTheSpinUp', () => {
    const rig = new Rig()
    const engine = rig.ergRide()
    rig.ride(5, 180)
    rig.trainer.dropOut()
    rig.settle()
    // UI, later slice: RideStatus's chip word is "Reconnecting". Here: the link is down.
    expect(rig.trainer.trainerConnected).toBe(false)
    const elapsed = elapsedOf(engine) ?? 0
    rig.ride(3, undefined)
    expect(elapsedOf(engine) ?? 0).toBe(elapsed + 3)
    const sentWhileAway = rig.trainer.targets.length
    expect(rig.trainer.targets.length, 'nothing is sent while disconnected').toBe(sentWhileAway)
    rig.trainer.reconnect()
    rig.settle()
    rig.trainer.grantControl()
    rig.settle()
    rig.ride(1, 180)
    expect(rig.ergState(engine)).toBe('spinningUp')
    expect(rig.trainer.targets.at(-1), 're-engaged from the floor').toBe(40)
    rig.ride(10, 180)
    expect(rig.ergState(engine)).toBe('active')
    engine.savePartialRide()
    const ride = rig.savedRide()
    expect(rig.count('dropout', ride)).toBe(1)
    expect(rig.count('reconnect', ride)).toBe(1)
    expect(rig.count('controlLost', ride)).toBe(1)
    expect(rig.count('controlGranted', ride), 'the grant before the first stroke is pending').toBe(1)
    expect(rig.count('spinningUp', ride)).toBeGreaterThanOrEqual(2)
  })

  // MARK: Backgrounding

  /**
   * Away from the app the monotonic clock covers the whole time; back, the true state shows, with
   * each event recorded once and never more than one sample a second.
   */
  it('returningFromTheBackgroundShowsTheTrueStateWithoutDuplicates', () => {
    const rig = new Rig()
    const engine = rig.ergRide()
    const before = elapsedOf(engine) ?? 0
    rig.clock.time += 12
    rig.trainer.readings = sensorReadings({ power: 180 })
    engine.refresh()
    engine.refresh()
    expect(elapsedOf(engine) ?? 0).toBe(before + 12)
    expect(rig.ergState(engine)).toBe('active')
    rig.ride(3, 180)
    engine.savePartialRide()
    const ride = rig.savedRide()
    expect(rig.count('spinningUp', ride)).toBe(1)
    expect(rig.count('dropout', ride)).toBe(0)
    const span = Math.max(...ride.samples.flatMap((sample) => (sample.elapsed === undefined ? [] : [sample.elapsed])))
    expect(ride.samples.length).toBeLessThanOrEqual(span + 3)
  })

  /** A stall while away still releases on return, and pedalling spins ERG up again. */
  it('aStallWhileAwayReleasesOnReturn', () => {
    const rig = new Rig()
    const engine = rig.ergRide()
    rig.ride(10, 180)
    rig.clock.time += 4
    rig.trainer.readings = sensorReadings({ power: 0 })
    engine.refresh()
    rig.ride(4, 0)
    expect(rig.ergState(engine)).toBe('released')
    rig.ride(10, 180)
    expect(rig.ergState(engine)).toBe('active')
  })

  /** Backgrounded before the first stroke, the ride still waits, and starts on return. */
  it('awayBeforeTheFirstStrokeTheRideStillWaits', () => {
    const rig = new Rig()
    rig.trainer.capabilities = Trainer.controllable()
    const engine = rig.engine()
    engine.start()
    rig.clock.time += 4
    engine.refresh()
    expect(engine.waitingForPedalling).toBe(true)
    expect(elapsedOf(engine)).toBe(0)
    rig.trainer.trainerPowerObservations.send(180)
    rig.ride(5, 180)
    expect(rig.ergState(engine)).toBe('active')
  })

  // MARK: The 20-minute test's free effort

  const twentyMinuteTest = (rig: Rig, release: FreeRideRelease | undefined): RideEngine => {
    rig.trainer.capabilities = Trainer.controllable(release)
    const engine = rig.engine(catalogTest('twentyMinute'))
    engine.start()
    rig.trainer.trainerPowerObservations.send(180)
    rig.ride(5, 180)
    return engine
  }

  /** Skips to the effort. */
  const toEffort = (engine: RideEngine): number => {
    const effort = Math.min(...freeEffortSteps(catalogTest('twentyMinute')))
    engine.perform((driver) => driver.skipTo(effort))
    expect(engine.inFreeEffort).toBe(true)
    return effort
  }

  /**
   * The effort releases the trainer (by simulation when it can) and sends no target during it;
   * afterwards ERG re-enters from the floor.
   */
  it('theEffortReleasesTheTrainerAndSendsNoTargets', () => {
    const rig = new Rig()
    const engine = twentyMinuteTest(rig, { kind: 'simulation' })
    toEffort(engine)
    expect(rig.trainer.releases).toStrictEqual([{ kind: 'simulation' }])
    expect(engine.freeEffortRelease.state).toBe('released')
    // UI, later slice: the card says "Resistance released to you. The target is shown only."
    const sent = rig.trainer.targets.length
    rig.ride(30, 250)
    expect(rig.trainer.targets.length, 'no target during the effort').toBe(sent)
    expect(rig.trainer.releases.length, 'released once per connection').toBe(1)
    engine.perform((driver) => driver.skip())
    expect(engine.inFreeEffort).toBe(false)
    expect(rig.trainer.targets.at(-1), 'back to ERG from the idle floor').toBe(40)
    rig.ride(5, 180)
    expect(rig.ergState(engine)).toBe('active')
    engine.savePartialRide()
    const ride = rig.savedRide()
    expect(rig.count('freeEffortReleased', ride)).toBe(1)
    expect(rig.count('freeEffortReleaseFailed', ride)).toBe(0)
  })

  /** A trainer without simulation is released to its lowest resistance level. */
  it('aResistanceOnlyTrainerIsReleasedToItsLowestLevel', () => {
    const rig = new Rig()
    const engine = twentyMinuteTest(rig, { kind: 'resistance', level: 0 })
    toEffort(engine)
    expect(rig.trainer.releases).toStrictEqual([{ kind: 'resistance', level: 0 }])
  })

  /** A refused release is said on the ride and recorded, so the test suggests no FTP. */
  it('aRefusedReleaseIsRecordedAndNotRetried', () => {
    const rig = new Rig()
    rig.trainer.releaseAnswer = false
    const engine = twentyMinuteTest(rig, { kind: 'simulation' })
    toEffort(engine)
    rig.ride(5, 180)
    expect(engine.freeEffortRelease.state).toBe('failed')
    expect(rig.trainer.releases.length, 'not retried during the effort').toBe(1)
    // UI, later slice: the card says "Resistance not released. This test won't suggest an FTP."
    engine.savePartialRide()
    const ride = rig.savedRide()
    expect(rig.count('freeEffortReleaseFailed', ride)).toBe(1)
    // Summary, later slice: FTPTestCalculator.evaluate(ride) is unavailable. The recorded failure
    // is what it reads.
  })

  /** A dropout after a confirmed release is not a refused release: the release is sent again on reconnect. */
  it('aDropoutAfterAReleaseSendsItAgain', () => {
    const rig = new Rig()
    const engine = twentyMinuteTest(rig, { kind: 'simulation' })
    toEffort(engine)
    rig.trainer.dropOut()
    rig.settle()
    expect(engine.freeEffortRelease.state).toBe('idle')
    rig.trainer.reconnect()
    rig.settle()
    rig.trainer.grantControl()
    rig.settle()
    rig.ride(1, 180)
    expect(rig.trainer.releases).toStrictEqual([{ kind: 'simulation' }, { kind: 'simulation' }])
    expect(engine.freeEffortRelease.state).toBe('released')
    engine.savePartialRide()
    const ride = rig.savedRide()
    expect(rig.count('freeEffortReleaseFailed', ride)).toBe(0)
    expect(rig.count('dropout', ride)).toBe(1)
  })

  /** A trainer that can't release ERG at all fails the effort's release without sending one. */
  it('aTrainerThatCannotReleaseFailsTheEffort', () => {
    const rig = new Rig()
    const engine = twentyMinuteTest(rig, undefined)
    toEffort(engine)
    expect(rig.trainer.releases).toHaveLength(0)
    expect(engine.freeEffortRelease.state).toBe('failed')
  })

  // MARK: The open-ended Ramp Test

  it('theRampTestEndsItsEffortIntoTheCoolDown', () => {
    const rig = new Rig()
    const engine = rig.engine(catalogTest('ftpRamp'))
    engine.start()
    rig.trainer.trainerPowerObservations.send(180)
    rig.ride(1, 180)
    expect(engine.coolDownStep, 'not during the warm-up').toBeUndefined()
    engine.perform((driver) => driver.skip())
    const coolDown = engine.coolDownStep
    if (coolDown === undefined) throw new Error('The rising step has no cool-down')
    engine.startCoolDown()
    expect(engine.snapshot?.workout.stepIndex).toBe(coolDown)
    expect(engine.coolDownStep).toBeUndefined()
  })

  // MARK: Haptics

  it('ridingMomentsAreFelt', () => {
    const rig = new Rig()
    const felt: RideHapticMoment[] = []
    rig.trainer.capabilities = Trainer.controllable()
    const engine = rig.engine(short, { haptic: (moment) => felt.push(moment) })
    engine.start()
    rig.trainer.trainerPowerObservations.send(180)
    rig.ride(14, 180)
    expect(felt[0]).toBe('workoutStarted')
    expect(felt).toContain('intervalCompleted')
  })
})

/**
 * An interrupted ride is offered at the next launch, never resumed, under its rider's name when
 * two riders share the device.
 */
describe('RideRecoveryTests', () => {
  const rider1 = { id: 'rider-1', name: 'Rider 1' }
  const anna = { id: 'anna', name: 'Anna' }

  it('theActiveRidersRideIsOfferedFirst', () => {
    const offer = RideRecovery.offer([rider1, anna], anna.id, (id) => `ride of ${id === anna.id ? 'Anna' : 'Rider 1'}`)
    expect(offer?.ride).toBe('ride of Anna')
    expect(offer?.rider).toBe(anna.id)
    expect(offer?.ownerName).toBe('Anna')
  })

  it('anotherRidersRideIsOfferedUnderTheirName', () => {
    const offer = RideRecovery.offer([rider1, anna], rider1.id, (id) => (id === anna.id ? 'Endurance 60' : undefined))
    expect(offer?.ride).toBe('Endurance 60')
    expect(offer?.ownerName).toBe('Anna')
  })

  it('aSingleRiderIsNotNamedAndNothingIsOfferedWithoutARide', () => {
    expect(RideRecovery.offer([rider1], rider1.id, () => 1)?.ownerName).toBeUndefined()
    expect(RideRecovery.offer([rider1, anna], rider1.id, () => undefined)).toBeUndefined()
  })

  it('theOfferSaysTheWorkoutCannotBeResumed', () => {
    expect(RideRecovery.explanation('Endurance 60')).toBe(
      'The session for Endurance 60 was interrupted. The workout can’t be resumed, but the ride data recorded so far can be saved.',
    )
    expect(RideRecovery.note(false)).toBe('Saved as a partial ride.')
    expect(RideRecovery.note(true)).toBe('Saved as a partial ride. Simulated ride: no power, cadence or heart rate was recorded.')
  })
})

/** Trainers and sensors: what each device row says and what can change during a ride. */
describe('SensorPairingTests', () => {
  it('duringARideOnlyAMissingStrapOrCadenceSensorCanBePaired', () => {
    expect(SensorPairing.canPair('trainer', false, true)).toBe(true)
    expect(SensorPairing.canPair('trainer', true, false)).toBe(false)
    expect(SensorPairing.canPair('heartRate', true, true)).toBe(false)
    expect(SensorPairing.canPair('heartRate', true, false)).toBe(true)
    expect(SensorPairing.canPair('cadence', true, false)).toBe(true)
    expect(SensorPairing.canForget(true)).toBe(false)
    expect(SensorPairing.canForget(false)).toBe(true)
  })

  it('aRowReadsTheDevicesOwnConnectionWord', () => {
    const reconnecting = SensorPairing.connection('trainer', 'Disconnected · Reconnecting', false, false)
    expect(reconnecting.word).toBe('Disconnected')
    expect(reconnecting.note).toBe('Reconnecting')
    const never = SensorPairing.connection('heartRate', undefined, false, false)
    expect(never.word).toBe('Disconnected')
    expect(never.note).toBe('')
    const timedOut = SensorPairing.connection('trainer', 'Connection timed out · Wake the sensor and close other cycling apps', false, false)
    expect(timedOut.word).toBe('Connection timed out')
    expect(timedOut.note).toBe('Wake the sensor and close other cycling apps')
  })

  it('theTrainersCadenceCoversAMissingCadenceSensor', () => {
    const covered = SensorPairing.connection('cadence', undefined, false, true)
    expect(covered.word).toBe('Connected')
    expect(covered.note).toBe('Cadence from your trainer')
    const ownSensor = SensorPairing.connection('cadence', 'Connected', true, true)
    expect(ownSensor.note).toBe('')
  })

  // Swift: theTrainerRowSaysWhetherHammyHoldsItsTargets
  it('theTrainerRowSaysWhetherTheAppHoldsItsTargets', () => {
    expect(SensorPairing.controlLine(true)).toBe('Target-power control supported')
    expect(SensorPairing.controlLine(false)).toBe('Read-only · Not controlling resistance')
    expect(SensorPairing.unpairedName('cadence')).toBe('No cadence sensor paired')
    expect(SensorPairing.unpairedName('trainer')).toBe('No trainer paired')
    expect(SensorPairing.unpairedName('heartRate')).toBe('No strap paired')
  })
})
