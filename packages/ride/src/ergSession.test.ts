// Not a Swift port: the Swift suites test the ERG planner (ErgBailout, ErgRideControl) on its own,
// and RideEngine, which wires it to the trainer, is a later slice. These cases wire it to the
// merged TrainerControlSession and the scripted FTMS trainer the way the engine will: the
// planner's requests are sent as Set Target Power, and only the trainer's response acknowledges
// them. They check the pieces fit; the rules themselves are tested in ergBailout.test.ts,
// ergHeldOff.test.ts and ergRideControl.test.ts.
import { flatten, makeWorkout, steady } from '@openhammy/domain/workout'
import { describe, expect, it } from 'vitest'
import { ErgRideControl } from './erg'
import { type Capabilities, type ControlEventKind, type TrainerControlLink, TrainerControlSession, parseFeatures, parsePowerRange } from './ftms'
import { WorkoutRuntime } from './runtime'
import { SimulatedFtmsTrainer, type SimulatedTrainerScript } from './simulatedTrainer'
import { ScriptedTimers } from './testing'

const setTargetPower = 0x05
const requestControlOpcode = 0x00

class ErgRig implements TrainerControlLink {
  trainerConnected = true
  capabilities: Capabilities = {
    features: parseFeatures([0, 0, 0, 0, 8, 0x20, 0, 0]),
    range: parsePowerRange([30, 0, 88, 2, 1, 0]),
  }
  controlPointReady = true
  awaitsControlPoint = false
  events: ControlEventKind[] = []
  readonly written: number[][] = []
  readonly timers = new ScriptedTimers()
  readonly session: TrainerControlSession
  readonly trainer: SimulatedFtmsTrainer
  readonly runtime: WorkoutRuntime
  readonly control: ErgRideControl
  private sentID = -1

  constructor(script: SimulatedTrainerScript = {}) {
    this.session = new TrainerControlSession(this, this.timers.schedule)
    this.trainer = new SimulatedFtmsTrainer({
      schedule: this.timers.schedule,
      respond: (bytes) => this.session.handleResponse(bytes),
      isCurrent: (generation) => generation === this.session.generation,
      script,
    })
    // 80% of a 250 W FTP for an hour: a 200 W target.
    const clock = { now: () => this.timers.seconds }
    this.runtime = new WorkoutRuntime(flatten(makeWorkout([steady(3_600, 0.8)])), 250, clock)
    this.control = new ErgRideControl(0, 200, 250)
  }

  write(bytes: readonly number[], generation: number): void {
    this.written.push([...bytes])
    this.trainer.write(bytes, generation)
  }
  dropConnection(): void {}
  reenableControlPoint(): void {}
  controlEvent(kind: ControlEventKind): void {
    this.events.push(kind)
  }
  controlStateWillChange(): void {}
  controlGrantChanged(): void {}

  /** Sends the planner's newest request, once, unless control is failing; its response acknowledges it. */
  private send(): void {
    const request = this.control.planner.request
    if (request.id === this.sentID) return
    if (this.session.blocked && this.session.failure !== undefined) return
    this.sentID = request.id
    this.session.send({ kind: 'power', watts: request.watts }, (result) => {
      // A command dropped before it was written was never answered; nothing acknowledges it.
      if (result !== null) this.control.acknowledge(request.id, result, this.timers.seconds)
    })
  }

  /** One second of the ride: time moves on (responses arrive), then the ride turns once and sends. */
  second(): void {
    this.timers.advance(1)
    const now = this.timers.seconds
    this.control.update(now, this.runtime.state(), !this.session.granted, { power: this.trainer.watts }, 250, this.capabilities.range)
    this.send()
  }

  /** The Set Target Power writes, in watts. */
  get targetWrites(): number[] {
    return this.written.filter((bytes) => bytes[0] === setTargetPower).map((bytes) => (bytes[1] as number) | ((bytes[2] as number) << 8))
  }
}

describe('ERG control driving the FTMS session', () => {
  it('requests control, writes the floor, ramps to the workout target and activates only on its response', () => {
    const rig = new ErgRig()
    rig.control.update(0, rig.runtime.state(), true, null, 250)
    rig.session.send({ kind: 'power', watts: rig.control.planner.request.watts }, () => {})
    for (let index = 0; index < 8; index += 1) rig.second()
    // Request Control first, then the idle floor, then the ramp up to 200 W.
    expect(rig.written[0]).toStrictEqual([requestControlOpcode])
    expect(rig.targetWrites[0]).toBe(40)
    expect(rig.targetWrites.at(-1)).toBe(200)
    expect(rig.targetWrites.every((watts, index, all) => index === 0 || watts >= (all[index - 1] as number))).toBe(true)
    expect(rig.control.planner.state).toBe('active')
    expect(rig.session.lastWrittenWatts).toBe(200)
  })

  it('writes no target while the trainer refuses control, and keeps the clock and the floor request', () => {
    const rig = new ErgRig({ refusedControlRequests: Number.POSITIVE_INFINITY })
    rig.control.update(0, rig.runtime.state(), true, null, 250)
    rig.session.send({ kind: 'power', watts: rig.control.planner.request.watts }, () => {})
    for (let index = 0; index < 30; index += 1) rig.second()
    expect(rig.session.granted).toBe(false)
    expect(rig.session.failure).toBeDefined()
    expect(rig.targetWrites).toStrictEqual([])
    expect(rig.control.planner.state).toBe('released')
    expect(rig.control.planner.request.watts).toBe(40)
    // The workout clock ran on regardless: measured power keeps flowing and the ride is not paused.
    expect(rig.runtime.state().elapsedSeconds).toBe(30)
  })

  it('releases to the floor when the rider stops, and the floor is what the trainer is held to', () => {
    const rig = new ErgRig({ capsPower: true })
    rig.control.update(0, rig.runtime.state(), true, null, 250)
    rig.session.send({ kind: 'power', watts: rig.control.planner.request.watts }, () => {})
    // The rider pedals at 180 W; a capped trainer reports no more than the written target.
    rig.trainer.mode = 'pedal'
    for (let index = 0; index < 6; index += 1) rig.second()
    expect(rig.session.lastWrittenWatts).toBeGreaterThan(40)
    // The rider coasts after the lockout that follows the engagement.
    rig.trainer.mode = 'coast'
    for (let index = 0; index < 20; index += 1) rig.second()
    expect(rig.control.planner.state).toBe('released')
    expect(rig.session.lastWrittenWatts).toBe(40)
    expect(rig.trainer.heldWatts).toBe(40)
  })
})
