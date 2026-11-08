// Tests for the scripted FTMS trainer, driven through a real TrainerControlSession. The Swift
// DebugSimulatedTrainer suite (10 cases) is not part of this slice; see simulatedTrainer.ts.
import { beforeEach, describe, expect, it } from 'vitest'
import {
  type Capabilities,
  type ControlEventKind,
  type TrainerControlLink,
  TrainerControlSession,
  parseFeatures,
  parsePowerRange,
} from './ftms'
import { BluetoothMeasurements } from './sensors'
import { SimulatedFtmsTrainer, type SimulatedTrainerScript, simulatedWatts } from './simulatedTrainer'
import { ScriptedTimers } from './testing'

class Rig implements TrainerControlLink {
  trainerConnected = true
  capabilities: Capabilities = {
    features: parseFeatures([0, 0, 0, 0, 8, 0x20, 0, 0]),
    range: parsePowerRange([30, 0, 88, 2, 1, 0]),
  }
  controlPointReady = true
  awaitsControlPoint = false
  drops = 0
  events: ControlEventKind[] = []
  readonly timers = new ScriptedTimers()
  readonly session: TrainerControlSession
  readonly trainer: SimulatedFtmsTrainer
  readonly written: number[][] = []

  constructor(script: SimulatedTrainerScript = {}) {
    this.session = new TrainerControlSession(this, this.timers.schedule)
    this.trainer = new SimulatedFtmsTrainer({
      schedule: this.timers.schedule,
      respond: (bytes) => this.session.handleResponse(bytes),
      isCurrent: (generation) => generation === this.session.generation,
      script,
    })
  }

  write(bytes: readonly number[], generation: number): void {
    this.written.push([...bytes])
    this.trainer.write(bytes, generation)
  }
  dropConnection(): void {
    this.drops += 1
  }
  reenableControlPoint(): void {}
  controlEvent(kind: ControlEventKind): void {
    this.events.push(kind)
  }
  controlStateWillChange(): void {}
  controlGrantChanged(): void {}
}

describe('SimulatedFtmsTrainer', () => {
  let rig: Rig

  describe('packets', () => {
    beforeEach(() => {
      rig = new Rig()
    })

    it('coasts at 0 W, stalls at 30 W and pedals at 180 W', () => {
      for (const mode of ['coast', 'stall', 'pedal'] as const) {
        rig.trainer.mode = mode
        expect(BluetoothMeasurements.indoorBike(rig.trainer.powerPacket())).toStrictEqual({ power: simulatedWatts[mode] })
      }
      expect(simulatedWatts).toStrictEqual({ coast: 0, stall: 30, pedal: 180 })
    })

    it('reports a heart rate of 140', () => {
      expect(BluetoothMeasurements.heartRate(rig.trainer.heartRatePacket())).toBe(140)
    })
  })

  it('grants control after 40 ms, then acknowledges the target', () => {
    rig = new Rig()
    const results: unknown[] = []
    rig.session.send({ kind: 'power', watts: 200 }, (result) => results.push(result))
    rig.timers.advance(0.039)
    expect(rig.session.granted).toBe(false)
    rig.timers.advance(0.001)
    expect(rig.session.granted).toBe(true)
    expect(rig.written.at(-1)).toStrictEqual([5, 200, 0])
    rig.timers.advance(0.04)
    expect(results).toStrictEqual([true])
    expect(rig.session.failure).toBeUndefined()
  })

  it('holds the reported power to the acknowledged target until a release, with capsPower', () => {
    rig = new Rig({ capsPower: true })
    rig.session.send({ kind: 'power', watts: 100 }, () => {})
    rig.timers.advance(0.1)
    expect(rig.trainer.heldWatts).toBe(100)
    expect(BluetoothMeasurements.indoorBike(rig.trainer.powerPacket())).toStrictEqual({ power: 100 }) // pedalling at 180
    rig.trainer.mode = 'stall'
    expect(BluetoothMeasurements.indoorBike(rig.trainer.powerPacket())).toStrictEqual({ power: 30 })
    rig.session.send({ kind: 'release', release: { kind: 'simulation' } }, () => {})
    rig.timers.advance(0.1)
    expect(rig.trainer.heldWatts).toBeUndefined()
    rig.trainer.mode = 'pedal'
    expect(BluetoothMeasurements.indoorBike(rig.trainer.powerPacket())).toStrictEqual({ power: 180 })
  })

  it('refuses three Request Control attempts, then grants, as the owner-hardware script does', () => {
    rig = new Rig({ refusedControlRequests: 3 })
    rig.session.send({ kind: 'power', watts: 150 }, () => {})
    rig.timers.advance(0.1)
    expect(rig.session.granted).toBe(false)
    expect(rig.session.blocked).toBe(true)
    expect(rig.session.failure).toContain('Close other cycling apps')
    // The ride sends its target again on each of its turns; the retries come at 15 s, 30 s, 60 s.
    rig.session.send({ kind: 'power', watts: 150 }, () => {})
    rig.timers.advance(15)
    rig.timers.advance(0.1)
    expect(rig.session.blocked).toBe(true)
    rig.session.send({ kind: 'power', watts: 150 }, () => {})
    rig.timers.advance(30)
    rig.timers.advance(0.1)
    expect(rig.session.blocked).toBe(true)
    rig.session.send({ kind: 'power', watts: 150 }, () => {})
    rig.timers.advance(60)
    rig.timers.advance(0.2)
    expect(rig.session.granted).toBe(true)
    expect(rig.session.failure).toBeUndefined()
    expect(rig.session.lastWrittenWatts).toBe(150)
    expect(rig.drops).toBe(0)
  })

  it('always refuses control with Infinity', () => {
    rig = new Rig({ refusedControlRequests: Infinity })
    rig.session.send({ kind: 'power', watts: 150 }, () => {})
    rig.timers.advance(0.1)
    expect(rig.session.granted).toBe(false)
    expect(rig.session.failure).toBeDefined()
  })

  it('a failed target drops the connection', () => {
    rig = new Rig({ failTargetPower: true })
    const results: unknown[] = []
    rig.session.send({ kind: 'power', watts: 150 }, (result) => results.push(result))
    rig.timers.advance(0.2)
    expect(results).toStrictEqual([false])
    expect(rig.drops).toBe(1)
    expect(rig.events).toStrictEqual(['controlGranted', 'commandFailed', 'controlLost'])
  })

  it('a refused release fails like a refused target', () => {
    rig = new Rig({ refuseRelease: true })
    rig.session.send({ kind: 'power', watts: 150 }, () => {})
    rig.timers.advance(0.2)
    const results: unknown[] = []
    rig.session.send({ kind: 'release', release: { kind: 'resistance', level: 0 } }, (result) => results.push(result))
    rig.timers.advance(0.1)
    expect(results).toStrictEqual([false])
    expect(rig.drops).toBe(1)
  })

  it('a delayed script answers after 1.5 s, inside the 5 s deadline', () => {
    rig = new Rig({ delayed: true })
    rig.session.send({ kind: 'power', watts: 150 }, () => {})
    rig.timers.advance(1.4)
    expect(rig.session.granted).toBe(false)
    rig.timers.advance(0.1)
    expect(rig.session.granted).toBe(true)
    rig.timers.advance(1.5)
    expect(rig.session.failure).toBeUndefined()
  })

  it('a response for a write the session has since invalidated is never sent', () => {
    rig = new Rig({ refusedControlRequests: 1 })
    rig.session.send({ kind: 'power', watts: 150 }, () => {})
    rig.session.invalidate() // the dropout
    rig.timers.advance(0.1)
    expect(rig.session.failure).toBeUndefined() // the late response was dropped, not counted as a refusal
    // The refusal budget was not spent on it either: the next request is the one refused.
    rig.session.send({ kind: 'power', watts: 150 }, () => {})
    rig.timers.advance(0.1)
    expect(rig.session.blocked).toBe(true)
  })
})
