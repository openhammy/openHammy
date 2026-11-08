// Not a Swift port: Swift tests the engine on a scripted `RideTrainer`, and the app's Bluetooth
// adapter that implements it has no test of its own. These cases implement `RideTrainer` over the
// merged `TrainerControlSession`, the scripted FTMS trainer and `SensorObservationBuffer`, the way
// the Web Bluetooth adapter will, and check that the engine's commands, acknowledgements and
// control events fit them: ERG engaged over the real control point, a refused target dropping
// the link, and the free effort's release answered (or refused) by the trainer.
import catalogFile from '@openhammy/catalog/catalog.json'
import { parseCatalog } from '@openhammy/domain/catalog'
import { freeEffortSteps } from '@openhammy/domain/libraryWorkout'
import { describe, expect, it } from 'vitest'
import { type RideTrainer, RideEngine, Signal } from './engine'
import {
  type Capabilities,
  type ControlEventKind,
  type FreeRideRelease,
  type TrainerControlLink,
  TrainerControlSession,
  parseFeatures,
  parsePowerRange,
} from './ftms'
import type { RideEventKind } from './recorder'
import { SensorObservationBuffer, type SensorReadings } from './sensors'
import { SimulatedFtmsTrainer, type SimulatedTrainerScript } from './simulatedTrainer'
import { MemoryJournalStore, ScriptedTimers } from './testing'

const setTargetPower = 0x05
const library = parseCatalog(catalogFile).library

/** The trainer and sensors of a ride, over a real control session and a scripted trainer. */
class SessionTrainer implements RideTrainer, TrainerControlLink {
  trainerConnected = true
  capabilities: Capabilities
  controlPointReady = true
  awaitsControlPoint = false
  readonly notificationTicks = new Signal<void>()
  readonly trainerPowerObservations = new Signal<number>()
  readonly controlEvents = new Signal<RideEventKind>()
  readonly stateChanges = new Signal<void>()
  readonly timers = new ScriptedTimers()
  readonly buffer = new SensorObservationBuffer()
  readonly session: TrainerControlSession
  readonly trainer: SimulatedFtmsTrainer
  readonly written: number[][] = []
  drops = 0

  constructor(script: SimulatedTrainerScript, simulation: boolean) {
    this.capabilities = {
      features: parseFeatures([0, 0, 0, 0, 8, simulation ? 0x20 : 0, 0, 0]),
      range: parsePowerRange([30, 0, 88, 2, 1, 0]),
    }
    this.session = new TrainerControlSession(this, this.timers.schedule)
    this.trainer = new SimulatedFtmsTrainer({
      schedule: this.timers.schedule,
      respond: (bytes) => this.session.handleResponse(bytes),
      isCurrent: (generation) => generation === this.session.generation,
      script,
    })
  }

  get controlGranted(): boolean {
    return this.session.granted
  }
  get controlBlocked(): boolean {
    return this.session.blocked
  }
  refresh(): void {}
  consumeReadings(): SensorReadings {
    return this.buffer.consume(this.timers.seconds)
  }
  disconnectAll(): void {
    this.trainerConnected = false
    this.session.invalidate()
  }
  beginRide(): void {}
  endRide(): void {
    this.session.endRideControl()
  }
  setTarget(watts: number, completion: (success: boolean) => void): void {
    // A command dropped before it was written was never answered; nothing acknowledges it.
    this.session.send({ kind: 'power', watts }, (result) => {
      if (result !== null) completion(result)
    })
  }
  release(release: FreeRideRelease, completion: (success: boolean | null) => void): void {
    this.session.send({ kind: 'release', release }, completion)
  }

  write(bytes: readonly number[], generation: number): void {
    this.written.push([...bytes])
    this.trainer.write(bytes, generation)
  }
  dropConnection(): void {
    this.drops += 1
    this.trainerConnected = false
    this.stateChanges.send()
  }
  reenableControlPoint(): void {}
  controlEvent(kind: ControlEventKind): void {
    this.controlEvents.send(kind)
  }
  controlStateWillChange(): void {}
  controlGrantChanged(): void {
    this.stateChanges.send()
  }

  get targetWrites(): number[] {
    return this.written.filter((bytes) => bytes[0] === setTargetPower).map((bytes) => (bytes[1] as number) | ((bytes[2] as number) << 8))
  }
}

class Rig {
  readonly link: SessionTrainer
  readonly journal = new MemoryJournalStore()
  readonly engine: RideEngine
  private tick: (() => void) | undefined
  private deferred: (() => void)[] = []

  constructor(workoutTest: string | undefined, script: SimulatedTrainerScript = {}, simulation = true) {
    this.link = new SessionTrainer(script, simulation)
    const workout = library.find((candidate) => (workoutTest === undefined ? candidate.id === 'rec' : candidate.test === workoutTest))
    if (workout === undefined) throw new Error('No such workout in the catalog')
    this.engine = new RideEngine({
      workout,
      ftp: { watts: 250 },
      source: 'trainer',
      sensors: this.link,
      journal: this.journal,
      clock: { now: () => this.link.timers.seconds },
      ticker: { restart: (handler) => (this.tick = handler), stop: () => (this.tick = undefined) },
      nextTurn: (action) => this.deferred.push(action),
    })
  }

  /** One second of the ride: time moves on (responses arrive), the sensors read, the ride turns once. */
  second(): void {
    this.link.timers.advance(1)
    const now = this.link.timers.seconds
    if (this.link.trainerConnected) this.link.buffer.receive({ power: this.link.trainer.watts, heartRate: 140 }, now)
    this.tick?.()
    while (this.deferred.length > 0) (this.deferred.shift() as () => void)()
  }

  seconds(count: number): void {
    for (let index = 0; index < count; index += 1) this.second()
  }

  /** The first pedal stroke, then `count` seconds of pedalling. */
  pedal(count: number): void {
    this.engine.start()
    this.link.buffer.receive({ power: 180 }, this.link.timers.seconds)
    this.link.trainerPowerObservations.send(180)
    this.seconds(count)
  }

  get events(): RideEventKind[] {
    return (this.journal.journals[0]?.events ?? []).map((event) => event.kind)
  }
}

describe('the ride engine over the FTMS control session', () => {
  it('requests control, writes the floor, ramps to the workout target and journals what happened', () => {
    const rig = new Rig(undefined)
    rig.pedal(14)
    expect(rig.link.written[0]).toStrictEqual([0x00])
    expect(rig.link.targetWrites[0]).toBe(40)
    expect(rig.link.session.granted).toBe(true)
    expect(rig.engine.erg?.planner.state).toBe('active')
    expect(rig.link.session.lastWrittenWatts).toBe(rig.engine.erg?.planner.request.watts)
    expect(rig.link.targetWrites.every((watts, index, all) => index === 0 || watts >= (all[index - 1] as number))).toBe(true)
    expect(rig.events).toContain('controlGranted')
    expect(rig.events).toContain('spinningUp')
    expect(rig.events).toContain('ergResumed')
    expect(rig.events).not.toContain('dropout')
  })

  it('a refused target drops the link, releases ERG to the floor and journals the failure and the dropout', () => {
    const rig = new Rig(undefined, { failTargetPower: true })
    rig.pedal(10)
    expect(rig.link.drops).toBeGreaterThanOrEqual(1)
    expect(rig.engine.erg?.planner.state).toBe('released')
    expect(rig.engine.erg?.planner.request.watts).toBe(40)
    expect(rig.events).toContain('commandFailed')
    expect(rig.events).toContain('controlLost')
    expect(rig.events).toContain('dropout')
    // The clock ran on regardless.
    expect(rig.engine.snapshot?.workout.elapsedSeconds).toBe(10)
  })

  it('the free effort releases the trainer through the control point and journals the answer', () => {
    const rig = new Rig('twentyMinute')
    rig.pedal(8)
    const effort = Math.min(...freeEffortSteps(rig.engine.workout))
    rig.engine.perform((driver) => driver.skipTo(effort))
    expect(rig.engine.inFreeEffort).toBe(true)
    rig.seconds(2)
    expect(rig.link.session.lastWrittenRelease).toStrictEqual({ kind: 'simulation' })
    expect(rig.engine.freeEffortRelease.state).toBe('released')
    expect(rig.events).toContain('freeEffortReleased')
    // No target power is written during the effort.
    const written = rig.link.targetWrites.length
    rig.seconds(10)
    expect(rig.link.targetWrites.length).toBe(written)
  })

  it('a refused release is journalled as failed and is not retried during the effort', () => {
    const rig = new Rig('twentyMinute', { refuseRelease: true })
    rig.pedal(8)
    const effort = Math.min(...freeEffortSteps(rig.engine.workout))
    rig.engine.perform((driver) => driver.skipTo(effort))
    rig.seconds(10)
    expect(rig.engine.freeEffortRelease.state).toBe('failed')
    expect(rig.events).toContain('freeEffortReleaseFailed')
    expect(rig.events).not.toContain('freeEffortReleased')
    expect(rig.link.written.filter((bytes) => bytes[0] === 0x04 || bytes[0] === 0x11)).toHaveLength(1)
  })
})
