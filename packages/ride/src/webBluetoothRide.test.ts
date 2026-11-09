// Not a Swift port: the ride engine over the Web Bluetooth adapter and the fake `navigator.bluetooth`
// (the way engineSession.test.ts runs it over the control session alone). A trainer, a strap and a
// ride on a scripted clock, with the trainer's packets streaming in as they would, check that what
// the engine asks for reaches the trainer, what the trainer answers reaches the engine, and that a
// refusal, a dropout and a stall leave the ride as docs/erg-control.md says they do.
import catalogFile from '@openhammy/catalog/catalog.json'
import { parseCatalog } from '@openhammy/domain/catalog'
import { describe, expect, it } from 'vitest'
import { RideEngine } from './engine'
import { FakeBluetooth, type FakeHeartRateStrap, type FakeTrainer } from './fakeBluetooth'
import type { RideEventKind } from './recorder'
import type { SimulatedTrainerScript } from './simulatedTrainer'
import { MemoryCapabilityStorage, MemoryJournalStore, ScriptedTimers } from './testing'
import { WebBluetoothSensors } from './webBluetooth'

const library = parseCatalog(catalogFile).library

class RideRig {
  readonly timers = new ScriptedTimers()
  readonly fake = new FakeBluetooth({ schedule: this.timers.schedule })
  readonly trainer: FakeTrainer
  readonly strap: FakeHeartRateStrap
  readonly sensors: WebBluetoothSensors
  readonly journal = new MemoryJournalStore()
  readonly engine: RideEngine
  private tick: (() => void) | undefined
  private deferred: (() => void)[] = []

  private constructor(script: SimulatedTrainerScript) {
    // A connect takes a moment, as it does: the ride sees the link down before it is back.
    this.trainer = this.fake.addTrainer({ script, connectSeconds: 0.5 })
    this.strap = this.fake.addHeartRateStrap()
    this.sensors = new WebBluetoothSensors({
      bluetooth: this.fake,
      storage: new MemoryCapabilityStorage(),
      schedule: this.timers.schedule,
      clock: { now: () => this.timers.seconds },
    })
    const workout = library.find((candidate) => candidate.id === 'rec')
    if (workout === undefined) throw new Error('No such workout in the catalog')
    this.engine = new RideEngine({
      workout,
      ftp: { watts: 250 },
      source: 'trainer',
      sensors: this.sensors,
      journal: this.journal,
      savesHeartRate: () => true,
      clock: { now: () => this.timers.seconds },
      ticker: { restart: (handler) => (this.tick = handler), stop: () => (this.tick = undefined) },
      nextTurn: (action) => this.deferred.push(action),
    })
  }

  /** A rig with the trainer and the strap paired, connected and streaming. */
  static async paired(script: SimulatedTrainerScript = {}): Promise<RideRig> {
    const rig = new RideRig(script)
    await rig.sensors.pair('trainer')
    await rig.sensors.pair('heartRate')
    rig.timers.advance(1)
    await rig.settle()
    rig.trainer.startStreaming(0.25)
    rig.strap.startStreaming(1)
    return rig
  }

  async settle(): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    while (this.deferred.length > 0) (this.deferred.shift() as () => void)()
  }

  /** One second of the ride: the packets stream in and the responses arrive, then the ride turns once. */
  async second(): Promise<void> {
    for (let quarter = 0; quarter < 4; quarter += 1) {
      this.timers.advance(0.25)
      await this.settle()
    }
    this.tick?.()
    while (this.deferred.length > 0) (this.deferred.shift() as () => void)()
  }

  async seconds(count: number): Promise<void> {
    for (let index = 0; index < count; index += 1) await this.second()
  }

  /** The ride starts, and the rider turns the first pedal stroke. */
  async pedal(count: number): Promise<void> {
    this.sensors.beginRide()
    this.engine.start()
    await this.seconds(count)
  }

  get events(): RideEventKind[] {
    return (this.journal.journals[0]?.events ?? []).map((event) => event.kind)
  }
}

describe('a ride over the Web Bluetooth adapter and the fake trainer', () => {
  it('requests control, writes the idle floor, ramps to the workout target and journals what happened', async () => {
    const rig = await RideRig.paired()
    await rig.pedal(14)
    expect(rig.trainer.writes[0]).toStrictEqual([0x00])
    expect(rig.trainer.targetWrites[0]).toBe(40)
    expect(rig.sensors.controlGranted).toBe(true)
    expect(rig.engine.erg?.planner.state).toBe('active')
    expect(rig.sensors.lastWrittenWatts).toBe(rig.engine.erg?.planner.request.watts)
    expect(rig.trainer.targetWrites.every((watts, index, all) => index === 0 || watts >= (all[index - 1] as number))).toBe(true)
    expect(rig.events).toContain('controlGranted')
    expect(rig.events).toContain('spinningUp')
    expect(rig.events).toContain('ergResumed')
    expect(rig.events).not.toContain('dropout')
    // The ride records what the trainer measured, not what was asked of it.
    expect(rig.sensors.readings.power).toBe(180)
    expect(rig.sensors.readings.heartRate).toBe(140)
    expect(rig.engine.snapshot?.workout.elapsedSeconds).toBeGreaterThan(10)
  })

  it('records the trainer\'s power in the journal\'s samples', async () => {
    const rig = await RideRig.paired()
    await rig.pedal(12)
    const samples = rig.journal.journals[0]?.samples ?? []
    expect(samples.length).toBeGreaterThan(8)
    expect(samples.filter((sample) => sample.power === 180).length).toBeGreaterThan(8)
    expect(samples.some((sample) => sample.heartRate === 140)).toBe(true)
  })

  it('a control request another app refuses keeps the ride on measured power and logs no dropout', async () => {
    const rig = await RideRig.paired({ refusedControlRequests: Infinity })
    await rig.pedal(20)
    expect(rig.sensors.controlGranted).toBe(false)
    expect(rig.sensors.trainerConnected).toBe(true)
    expect(rig.trainer.connectAttempts).toBe(1)
    expect(rig.events).toContain('commandFailed')
    expect(rig.events).not.toContain('dropout')
    expect(rig.events).not.toContain('controlGranted')
    // Power keeps recording and the clock runs on.
    const samples = rig.journal.journals[0]?.samples ?? []
    expect(samples.filter((sample) => sample.power === 180).length).toBeGreaterThan(10)
    expect(rig.engine.snapshot?.workout.elapsedSeconds).toBeGreaterThan(15)
    // Request Control is retried in place, after 15 s and not before.
    expect(rig.trainer.writes.filter((bytes) => bytes[0] === 0).length).toBeGreaterThanOrEqual(2)
  })

  it('a refused target drops the link and the ride goes on: the dropout journalled, the link back, the clock unbroken', async () => {
    const rig = await RideRig.paired()
    await rig.pedal(6)
    expect(rig.engine.erg?.planner.state).toBe('active')
    rig.trainer.script.failTargetPower = true
    await rig.seconds(8)
    expect(rig.trainer.disconnectCount).toBeGreaterThanOrEqual(1)
    expect(rig.events).toContain('commandFailed')
    expect(rig.events).toContain('controlLost')
    expect(rig.events).toContain('dropout')
    expect(rig.events).toContain('reconnect')
    expect(rig.trainer.connectAttempts).toBeGreaterThanOrEqual(2)
    expect(rig.fake.requests).toHaveLength(2)
    // The clock ran on regardless.
    // The first pedal stroke started it, a quarter second into the first second.
    expect(rig.engine.snapshot?.workout.elapsedSeconds).toBeCloseTo(14, 0)
  })

  it('a dropout in the middle of a ride reconnects with no chooser, asks for control again and engages through the spin-up', async () => {
    const rig = await RideRig.paired()
    await rig.pedal(14)
    expect(rig.engine.erg?.planner.state).toBe('active')
    const requests = rig.trainer.writes.filter((bytes) => bytes[0] === 0).length
    // The trainer is out of reach for a few seconds.
    rig.trainer.connectBehavior = 'fails'
    rig.trainer.dropout()
    await rig.settle()
    // Riding: the dropped device is re-armed at once, with no wait and no chooser.
    expect(rig.trainer.connectAttempts).toBe(2)
    await rig.seconds(4)
    expect(rig.events).toContain('dropout')
    expect(rig.engine.erg?.planner.state).not.toBe('active')
    // Searching again every 3 s, never with the chooser.
    expect(rig.trainer.connectAttempts).toBeGreaterThanOrEqual(3)
    expect(rig.fake.requests).toHaveLength(2)
    rig.trainer.connectBehavior = 'connects'
    await rig.seconds(16)
    expect(rig.events).toContain('reconnect')
    expect(rig.trainer.writes.filter((bytes) => bytes[0] === 0).length).toBeGreaterThan(requests)
    expect(rig.sensors.controlGranted).toBe(true)
    expect(rig.engine.erg?.planner.state).toBe('active')
    expect(rig.events.filter((kind) => kind === 'controlGranted')).toHaveLength(2)
    // The seconds without a link are missing, not invented.
    const samples = rig.journal.journals[0]?.samples ?? []
    expect(samples.some((sample) => sample.power === undefined)).toBe(true)
    expect(samples.at(-1)?.power).toBe(180)
  })

  it('stopping pedalling releases ERG to the floor and the clock runs on; pedalling again engages it by itself', async () => {
    const rig = await RideRig.paired()
    await rig.pedal(14)
    expect(rig.engine.erg?.planner.state).toBe('active')
    rig.trainer.mode = 'coast'
    await rig.seconds(8)
    expect(rig.events).toContain('ergReleased')
    expect(rig.engine.ergReleased).toBe(true)
    expect(rig.sensors.lastWrittenWatts).toBe(40)
    const elapsed = rig.engine.snapshot?.workout.elapsedSeconds ?? 0
    await rig.seconds(2)
    expect(rig.engine.snapshot?.workout.elapsedSeconds).toBe(elapsed + 2)
    rig.trainer.mode = 'pedal'
    await rig.seconds(15)
    expect(rig.engine.erg?.planner.state).toBe('active')
    expect(rig.events).toContain('ergResumed')
  })

  it('a stall (30 W against the target) releases ERG', async () => {
    const rig = await RideRig.paired()
    await rig.pedal(14)
    rig.trainer.mode = 'stall'
    await rig.seconds(12)
    expect(rig.events).toContain('ergReleased')
  })

  it('ending the ride releases the sensors and nothing reconnects', async () => {
    const rig = await RideRig.paired()
    await rig.pedal(8)
    rig.engine.end()
    await rig.settle()
    rig.sensors.disconnectAll()
    await rig.seconds(5)
    expect(rig.trainer.linkUp).toBe(false)
    expect(rig.strap.linkUp).toBe(false)
    expect(rig.trainer.connectAttempts).toBe(1)
  })
})
