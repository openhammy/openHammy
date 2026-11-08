// A scripted FTMS trainer for tests now and the browser fake of `navigator.bluetooth` later. It
// stands where the real trainer stands: it takes the bytes written to the control point and
// answers with the response indications, and it supplies Indoor Bike Data and Heart Rate packets
// for coasting, stalling and pedalling. It sends no BLE commands and invents no outcome: what it
// answers is what its script says, never evidence of physical resistance.
//
// The script mirrors the scripted trainer of the iOS test builds (docs/erg-control.md, "Scripted
// validation"): coast sends 0 W, stall 30 W, pedal 180 W; the control request can be refused,
// refused three times and then granted, or answered late; a target can fail; a release can be
// refused.
//
// This is not the Swift `DebugSimulatedTrainer`. That one scripts the ERG bail-out planner and
// the workout runtime (now `erg.ts` and `runtime.ts`); it is ported in a later slice.

import type { Schedule } from './sensors'

/** What the rider is doing on the scripted bike. */
export type PedalMode = 'coast' | 'stall' | 'pedal'

/** Watts reported for each mode. */
export const simulatedWatts: Readonly<Record<PedalMode, number>> = { coast: 0, stall: 30, pedal: 180 }

export interface SimulatedTrainerScript {
  /** Refuse this many Request Control attempts, then grant (`Infinity`: always refuse). */
  refusedControlRequests?: number
  /** Answer every Set Target Power with a failure. */
  failTargetPower?: boolean
  /** Refuse every free-effort release (simulation or target resistance). */
  refuseRelease?: boolean
  /** Answer after 1.5 s instead of 40 ms. */
  delayed?: boolean
  /** Hold the reported power to the last acknowledged target, until an acknowledged release. */
  capsPower?: boolean
}

export interface SimulatedTrainerOptions {
  /** The scripted clock for the response delay. */
  schedule: Schedule
  /** Delivers a response indication, as the trainer's Control Point notifies it. */
  respond: (bytes: number[]) => void
  /** Whether `generation` is still the current write; a response for an older one is never sent. */
  isCurrent?: (generation: number) => boolean
  script?: SimulatedTrainerScript
}

const requestControlOpcode = 0x00
const targetPowerOpcode = 0x05
const releaseOpcodes: readonly number[] = [0x04, 0x11]

export class SimulatedFtmsTrainer {
  /** What the rider does; change it to coast, stall or pedal. */
  mode: PedalMode = 'pedal'
  private readonly options: SimulatedTrainerOptions
  private refusals = 0
  private held: number | undefined

  constructor(options: SimulatedTrainerOptions) {
    this.options = options
  }

  /** The target an acknowledged ERG command holds the trainer to, with `capsPower`. */
  get heldWatts(): number | undefined {
    return this.held
  }

  /** A Control Point write. The response follows after the scripted delay. */
  write(bytes: readonly number[], generation: number): void {
    const opcode = bytes[0] as number
    const script = this.options.script ?? {}
    const target = opcode === targetPowerOpcode ? (bytes[1] as number) | ((bytes[2] as number) << 8) : undefined
    this.options.schedule(script.delayed === true ? 1.5 : 0.04, () => {
      if (this.options.isCurrent?.(generation) === false) return
      let refused = false
      if (opcode === requestControlOpcode && this.refusals < (script.refusedControlRequests ?? 0)) {
        this.refusals += 1
        refused = true
      }
      const releaseRefused = script.refuseRelease === true && releaseOpcodes.includes(opcode)
      const failed = script.failTargetPower === true && opcode === targetPowerOpcode
      const success = !refused && !failed && !releaseRefused
      if (success && target !== undefined) this.held = target
      if (success && releaseOpcodes.includes(opcode)) this.held = undefined
      this.options.respond([0x80, opcode, refused || releaseRefused ? 5 : failed ? 4 : 1])
    })
  }

  /** The watts the trainer reports now. */
  get watts(): number {
    const watts = simulatedWatts[this.mode]
    return this.options.script?.capsPower === true && this.held !== undefined ? Math.min(watts, this.held) : watts
  }

  /** An Indoor Bike Data notification (0x2AD2) carrying power only. */
  powerPacket(): number[] {
    return [0x41, 0, this.watts & 0xff, this.watts >> 8]
  }

  /** A Heart Rate Measurement notification (0x2A37) of 140 bpm. */
  heartRatePacket(): number[] {
    return [0, 140]
  }
}
