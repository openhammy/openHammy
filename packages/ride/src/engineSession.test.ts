// Not a Swift port: Swift tests the engine on a scripted `RideTrainer`, and the app's Bluetooth
// adapter that implements it has no test of its own. These cases implement `RideTrainer` over the
// merged `TrainerControlSession`, the scripted FTMS trainer and `SensorObservationBuffer`, the way
// the Web Bluetooth adapter will, and check that the engine's commands, acknowledgements and
// control events fit them: ERG engaged over the real control point, a refused target dropping
// the link, and the free effort's release answered (or refused) by the trainer.
import catalogFile from '@openhammy/catalog/catalog.json'
import { parseCatalog } from '@openhammy/domain/catalog'
import { type LibraryWorkout, freeEffortSteps, freeRideWorkout } from '@openhammy/domain/libraryWorkout'
import { makeWorkout, steady } from '@openhammy/domain/workout'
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
import { SensorObservationBuffer, type SensorReadings, sensorReadings } from './sensors'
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
  get readings(): SensorReadings {
    return this.buffer.display(this.timers.seconds)
  }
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

  constructor(workoutTest: string | LibraryWorkout | undefined, script: SimulatedTrainerScript = {}, simulation = true, ftp: { watts: number } | null = { watts: 250 }) {
    this.link = new SessionTrainer(script, simulation)
    const workout =
      typeof workoutTest === 'object'
        ? workoutTest
        : library.find((candidate) => (workoutTest === undefined ? candidate.id === 'rec' : candidate.test === workoutTest))
    if (workout === undefined) throw new Error('No such workout in the catalog')
    this.engine = new RideEngine({
      workout,
      ftp,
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

  /** A quarter of a second with the ride turning, for a trainer that notifies faster than the clock counts seconds. */
  quarter(): void {
    this.link.timers.advance(0.25)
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

// Intent: virtual gears on a free ride (Zwift's 24 ratios over FTMS simulation; road steepness
// without speed or cadence; resistance levels on a resistance-only trainer).
describe('virtual gears on a free ride', () => {
  /** 2.4 × 90 rpm × 2.096 m: a real ratio that is exactly Zwift's gear 12. */
  const speed = (2.4 * 1.5 * 2.096)

  function rideAt(rig: Rig, metersPerSecond: number | undefined, cadence: number | undefined, count = 1): void {
    for (let index = 0; index < count; index += 1) {
      rig.link.buffer.receive(sensorReadings({ speed: metersPerSecond, cadence }), rig.link.timers.seconds)
      rig.second()
    }
  }

  const gearWrites = (rig: Rig): number[][] => rig.link.written.filter((bytes) => bytes[0] === 0x11 || bytes[0] === 0x04)

  it('sends only the flat road until the first shift, then one command for each shift', () => {
    const rig = new Rig(freeRideWorkout)
    rig.pedal(2)
    rideAt(rig, speed, 90, 3)
    expect(rig.engine.inFreeEffort).toBe(true)
    expect(gearWrites(rig)).toStrictEqual([[0x11, 0, 0, 0, 0, 0x28, 0x33]])
    expect(rig.engine.gearState).toStrictEqual({ gear: 12, count: 24, canShiftDown: true, canShiftUp: true })
    rig.engine.shiftGear(1)
    rig.seconds(1)
    expect(rig.engine.gearState?.gear).toBe(13)
    // Gear 13 is 2.61 against the real 2.4, at 7.54 m/s: 8.2 m/s virtual, 326.6 W asked, 110 W for the trainer's formula, 14.6 N; less 32.2 N of its own rolling and wind, over 784.8 N: -2.25 %, -225 as a signed 16-bit value.
    expect(gearWrites(rig).at(-1)).toStrictEqual([0x11, 0, 0, 31, 255, 0x28, 0x33])
    expect(gearWrites(rig)).toHaveLength(2)
  })

  it('follows the trainer speed at most once a second, however often the ride turns', () => {
    const rig = new Rig(freeRideWorkout)
    rig.pedal(2)
    rideAt(rig, speed, 90, 3)
    rig.engine.shiftGear(1)
    rig.seconds(1)
    const before = gearWrites(rig).length
    // Speed steady: nothing more is sent.
    rideAt(rig, speed, 90, 5)
    expect(gearWrites(rig)).toHaveLength(before)
    // Speed rising at every quarter of a second for four seconds: one command a second, not one a turn.
    for (let step = 1; step <= 16; step += 1) {
      rig.link.buffer.receive(sensorReadings({ speed: speed + step * 0.25, cadence: 90 }), rig.link.timers.seconds)
      rig.quarter()
    }
    expect(gearWrites(rig).length - before).toBe(4)
  })

  it('shifts by road steepness when the trainer reports no speed or cadence', () => {
    const rig = new Rig(freeRideWorkout)
    rig.pedal(3)
    expect(rig.engine.gearState?.gear).toBe(4)
    rig.engine.shiftGear(1)
    rig.seconds(1)
    expect(gearWrites(rig).at(-1)).toStrictEqual([0x11, 0, 0, 50, 0, 0x28, 0x33])
    rig.engine.shiftGear(-1)
    rig.engine.shiftGear(-1)
    rig.engine.shiftGear(-1)
    rig.seconds(1)
    // Gear 2 is -1 %: -100 in 0.01 % is 0xff9c.
    expect(rig.engine.gearState?.gear).toBe(2)
    expect(gearWrites(rig).at(-1)).toStrictEqual([0x11, 0, 0, 0x9c, 0xff, 0x28, 0x33])
  })

  it('stops at gears 1 and 24', () => {
    const rig = new Rig(freeRideWorkout)
    rig.pedal(3)
    for (let count = 0; count < 30; count += 1) rig.engine.shiftGear(-1)
    expect(rig.engine.gearState).toMatchObject({ gear: 1, canShiftDown: false, canShiftUp: true })
    for (let count = 0; count < 30; count += 1) rig.engine.shiftGear(1)
    expect(rig.engine.gearState).toMatchObject({ gear: 24, canShiftDown: true, canShiftUp: false })
  })

  it('maps the gears onto the levels of a resistance-only trainer, starting at its lowest', () => {
    const rig = new Rig(freeRideWorkout, {}, false)
    rig.link.capabilities = {
      ...rig.link.capabilities,
      features: parseFeatures([0, 0, 0, 0, 12, 0, 0, 0]),
      resistance: { lowest: 0, highest: 100, increment: 10 },
    }
    rig.pedal(3)
    expect(gearWrites(rig)).toStrictEqual([[0x04, 0]])
    expect(rig.engine.gearState?.gear).toBe(1)
    rig.engine.shiftGear(6)
    rig.seconds(1)
    // Gear 7 of 24 is 6/23 of the way up ten steps of 10 (2.6, so 3 steps): level 30, on the trainer's grid.
    expect(rig.engine.gearState?.gear).toBe(7)
    expect(gearWrites(rig).at(-1)).toStrictEqual([0x04, 30])
  })

  it('gives a trainer that only reads no gears and sends nothing', () => {
    const rig = new Rig(freeRideWorkout)
    rig.link.capabilities = { features: parseFeatures([0, 0, 0, 0, 0, 0, 0, 0]) }
    rig.pedal(3)
    expect(rig.engine.gearState).toBeUndefined()
    rig.engine.shiftGear(1)
    expect(rig.link.written).toHaveLength(0)
  })

  it('sends the current gear again after the connection was lost', () => {
    const rig = new Rig(freeRideWorkout)
    rig.pedal(3)
    rig.engine.shiftGear(1)
    rig.engine.shiftGear(1)
    rig.seconds(1)
    const before = gearWrites(rig).length
    rig.link.trainerConnected = false
    rig.link.session.invalidate()
    rig.link.stateChanges.send()
    rig.seconds(2)
    rig.link.trainerConnected = true
    rig.link.session.reset()
    rig.link.stateChanges.send()
    rig.seconds(4)
    const resent = gearWrites(rig).slice(before)
    expect(resent[0]).toStrictEqual([0x11, 0, 0, 100, 0, 0x28, 0x33])
  })

  it('sends a shift made while the release is still being written once the release is confirmed', () => {
    const rig = new Rig(freeRideWorkout, { delayed: true })
    rig.engine.start()
    rig.link.buffer.receive({ power: 180 }, rig.link.timers.seconds)
    rig.link.trainerPowerObservations.send(180)
    rig.seconds(1)
    rig.engine.shiftGear(1)
    rig.seconds(6)
    expect(rig.engine.freeEffortRelease.state).toBe('released')
    expect(rig.events).toContain('freeEffortReleased')
    expect(gearWrites(rig).at(-1)).toStrictEqual([0x11, 0, 0, 50, 0, 0x28, 0x33])
  })

  it('rides a free ride with no FTP set', () => {
    const rig = new Rig(freeRideWorkout, {}, true, null)
    rig.pedal(4)
    expect(rig.engine.inFreeEffort).toBe(true)
    rig.engine.shiftGear(1)
    rig.seconds(1)
    expect(rig.engine.gearState?.gear).toBe(5)
    expect(gearWrites(rig).at(-1)).toStrictEqual([0x11, 0, 0, 50, 0, 0x28, 0x33])
    // The ride is recorded too: the journal accepts a free ride without an FTP.
    expect(rig.engine.recorder?.failure ?? null).toBeNull()
    rig.engine.savePartialRide()
    expect(rig.events).toContain('workoutCompleted')
  })

  it('ends a free ride with End as a finished ride, not an early ending', () => {
    const rig = new Rig(freeRideWorkout)
    rig.pedal(4)
    rig.engine.shiftGear(1)
    rig.seconds(1)
    rig.engine.savePartialRide()
    expect(rig.events).toContain('workoutCompleted')
    expect(rig.events).not.toContain('ended')
  })
})

// Intent: a free ride block in a structured workout (OPEN-28 piece 2): ERG is released into the
// rider's current gear while it runs, and comes back through the idle floor and the start ramp after.
describe('a free ride block inside a structured workout', () => {
  const workout: LibraryWorkout = {
    id: 'with-free-block',
    name: 'Endurance with a free block',
    focus: 'Custom',
    detail: '',
    document: makeWorkout([steady(600, 0.6), steady(600, 0.6, { free: true }), steady(600, 0.6)]),
    test: null,
    openEnded: false,
    curated: false,
  }
  const gearWrites = (rig: Rig): number[][] => rig.link.written.filter((bytes) => bytes[0] === 0x11)

  it('treats only the flagged step as a free effort', () => {
    expect([...freeEffortSteps(workout)]).toStrictEqual([1])
  })

  it('holds ERG before the block, releases into gears during it and brings back the floor and the ramp after it', () => {
    const rig = new Rig(workout)
    rig.pedal(12)
    expect(rig.engine.inFreeEffort).toBe(false)
    expect(rig.engine.gearState).toBeUndefined()
    expect(rig.link.targetWrites.at(-1)).toBe(150)

    rig.engine.perform((driver) => driver.skipTo(1))
    rig.seconds(2)
    expect(rig.engine.inFreeEffort).toBe(true)
    expect(rig.engine.freeEffortRelease.state).toBe('released')
    expect(gearWrites(rig)).toStrictEqual([[0x11, 0, 0, 0, 0, 0x28, 0x33]])
    const writes = rig.link.targetWrites.length
    rig.engine.shiftGear(1)
    rig.seconds(1)
    expect(rig.engine.gearState?.gear).toBe(5)
    expect(gearWrites(rig)).toHaveLength(2)
    expect(rig.link.targetWrites.length).toBe(writes)

    const before = rig.link.targetWrites.length
    rig.engine.perform((driver) => driver.skipTo(2))
    rig.seconds(13)
    expect(rig.engine.inFreeEffort).toBe(false)
    const after = rig.link.targetWrites.slice(before)
    expect(after[0]).toBe(40)
    expect(after.at(-1)).toBe(150)
    expect(after.every((watts, index) => index === 0 || watts >= (after[index - 1] as number))).toBe(true)
    expect(rig.engine.freeEffortRelease.state).toBe('idle')
  })

  it('enters a second block in the gear the rider left in', () => {
    const twice: LibraryWorkout = { ...workout, document: makeWorkout([steady(600, 0.6, { free: true }), steady(600, 0.6), steady(600, 0.6, { free: true })]) }
    const rig = new Rig(twice)
    rig.pedal(4)
    rig.engine.shiftGear(2)
    rig.seconds(1)
    rig.engine.perform((driver) => driver.skipTo(1))
    rig.seconds(14)
    rig.engine.perform((driver) => driver.skipTo(2))
    rig.seconds(3)
    expect(rig.engine.inFreeEffort).toBe(true)
    expect(rig.engine.gearState?.gear).toBe(6)
    const last = gearWrites(rig).at(-1)
    expect(last).not.toStrictEqual([0x11, 0, 0, 0, 0, 0x28, 0x33])
  })
})
