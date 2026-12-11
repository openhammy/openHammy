// Ported one to one from the Swift suite RideStatusTests (14 cases). Each case keeps its Swift name
// (one with the app's name in it has a neutral one, the Swift name in a comment above it) and its
// figures. What the ride screen says about the trainer and the clock: the chip, the state card, the
// line under the live power and how the target reads. None of the states offers a button: ERG never
// needs a tap to come back.
import { ErgBailout, type FreeEffortReleaseState } from '@openhammy/ride/erg'
import { type PowerRange, parsePowerRange } from '@openhammy/ride/ftms'
import type { RideSource } from '@openhammy/ride/recorder'
import type { ResolvedTarget, RuntimeState } from '@openhammy/ride/runtime'
import { describe, expect, it } from 'vitest'
import { type RideStatusInputs, rideStatusOf } from './rideStatus'

// MARK: Fixtures

/** A target of 200 W at 200 W FTP, between 190 and 210 W. */
const target: ResolvedTarget = {
  watts: 200,
  lowerWatts: 190,
  upperWatts: 210,
  sourcePath: [0],
}

function state(
  options: {
    paused?: boolean
    completed?: boolean
    target?: ResolvedTarget | null
  } = {},
): RuntimeState {
  const { paused = false, completed = false, target: resolved = target } = options
  return {
    elapsedSeconds: 30,
    stepIndex: completed ? null : 0,
    stepElapsedSeconds: 30,
    stepDurationSeconds: 300,
    paused,
    completed,
    requestsTrainerIdleFloor: false,
    intensityBias: 1,
    currentTarget: completed ? null : resolved,
    nextTarget: null,
  }
}

interface InputOptions {
  source?: RideSource
  controls?: boolean
  waiting?: boolean
  freeEffort?: FreeEffortReleaseState | null
  connected?: boolean
  controlFailed?: boolean
  planner?: ErgBailout | null
  range?: PowerRange | null
  state?: RuntimeState | null
  saved?: boolean
  power?: number | null
  next?: string | null
  now?: number
}

function inputs(options: InputOptions = {}): RideStatusInputs {
  const {
    source = 'trainer',
    controls = true,
    waiting = false,
    freeEffort = null,
    connected = true,
    controlFailed = false,
    planner = null,
    range = null,
    state: runtime = state(),
    saved = false,
    power = 200,
    next = 'Recovery · 4:00 · 144 W',
    now = 0,
  } = options
  return {
    source,
    controlsResistance: controls,
    waitingForPedalling: waiting,
    inFreeEffort: freeEffort !== null,
    freeEffort: freeEffort ?? 'idle',
    trainerConnected: connected,
    controlFailed,
    planner,
    trainerRange: range,
    state: runtime,
    saved,
    power,
    next,
    now,
  }
}

/** Swift's closed range `from...to`. */
const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, index) => from + index)

/** ERG engaged at 3 s; the re-release lockout runs until 13 s. */
function active(): ErgBailout {
  const machine = new ErgBailout(0, 200, 200)
  machine.start(0, 200)
  machine.tick(3, 200)
  machine.acknowledge(machine.request.id, true, 3)
  expect(machine.state).toBe('active')
  return machine
}

function pedal(machine: ErgBailout, seconds: readonly number[], power = 200, cadence: number | null = 90): void {
  for (const t of seconds) machine.sample(t, cadence, power, 200, 200)
}

/** Stopped from 13 s: released at 16 s. */
function released(): ErgBailout {
  const machine = active()
  pedal(machine, range(13, 16), 0, 0)
  expect(machine.state).toBe('released')
  return machine
}

/** Pedalling again from 17 s: two seconds into the five-second grace. */
function spinningUp(): ErgBailout {
  const machine = released()
  pedal(machine, range(17, 19))
  expect(machine.state).toBe('spinningUp')
  return machine
}

/** Back at 25 s, stopped again at 35 s: held off at 38 s. */
function heldOff(): ErgBailout {
  const machine = released()
  pedal(machine, range(17, 25))
  machine.acknowledge(machine.request.id, true, 25)
  pedal(machine, range(26, 34))
  pedal(machine, range(35, 38), 0, 0)
  expect(machine.state).toBe('heldOff')
  return machine
}

function powerRange(minimum: number): PowerRange {
  return parsePowerRange([minimum & 0xff, minimum >> 8, 0xe8, 0x03, 1, 0])
}

describe('RideStatusTests', () => {
  // MARK: Trainer states

  it('ergOnSaysTheTrainerHoldsTheTargetAndShowsWhatIsNext', () => {
    const status = rideStatusOf(inputs({ planner: active() }))
    expect(status.chip.word).toBe('ERG on')
    expect(status.card.title).toBe('ERG on')
    expect(status.card.body).toBe('Target held by the trainer.')
    expect(status.card.next).toBe('Recovery · 4:00 · 144 W')
    expect(status.card.tone).toBe('success')
    expect(status.target).toBe('none')
    expect(status.dimsPower).toBe(false)
    expect(status.verdict).toBe('In band · 3-s power')
    expect(status.band).toEqual({
      kind: 'measured',
      lower: 190,
      upper: 210,
      power: 200,
    })
  })

  /** The released card's sentence says pedalling brings ERG back on its own; there is no button. */
  it('releasedSaysPedallingBringsErgBackWithTheClockRunning', () => {
    const status = rideStatusOf(inputs({ planner: released(), power: 0, now: 37 }))
    expect(status.chip.word).toBe('Released')
    expect(status.card.title).toBe('ERG released')
    expect(status.card.body).toBe('Pedals are free. Pedal above 60 W and ERG returns on its own.')
    // released at 16 s, now 37 s
    expect(status.card.kicker).toBe('Clock running · 0:21')
    expect(status.card.outlined).toBe(true)
    expect(status.target).toBe('onHold')
    expect(status.dimsPower).toBe(true)
    expect(status.band).toEqual({ kind: 'released' })
    expect(status.verdict).toBe('Trainer at 40 W idle floor')
  })

  it('whileReleasedPedallingIsAcknowledgedAndTheFloorFollowsTheTrainer', () => {
    const planner = released()
    expect(rideStatusOf(inputs({ planner, power: 120 })).verdict).toBe('Pedalling · ERG waiting')
    // the floor the trainer can actually hold
    expect(rideStatusOf(inputs({ planner, range: powerRange(50), power: 0 })).verdict).toBe('Trainer at 50 W idle floor')
    expect(rideStatusOf(inputs({ planner, power: null })).verdict).toBe('No power reading')
  })

  it('spinningUpCountsTheGraceThenTheReturn', () => {
    const status = rideStatusOf(inputs({ planner: spinningUp() }))
    expect(status.chip.word).toBe('Spinning up')
    expect(status.chip.isActivity).toBe(true)
    expect(status.card.title).toBe('Spinning up')
    expect(status.card.kicker).toBe('2 of 5 s')
    expect(status.card.progress).toBe(0.4)
    expect(status.card.body).toBe('Hold 60 W or more. The target returns gently over 3 s.')
    expect(status.target).toBe('returning')
    expect(status.verdict).toBe('3-s power · spinning up')
  })

  it('aSecondReleaseSoonAfterIsHeldOffWithoutAButton', () => {
    const status = rideStatusOf(inputs({ planner: heldOff(), power: 0 }))
    expect(status.chip.word).toBe('Held off')
    expect(status.card.title).toBe('ERG held off')
    expect(status.card.kicker).toBe('0 of 10 s')
    expect(status.card.body).toBe('Released twice in 30 s. Keep pedalling steadily and ERG returns by itself after 10 s.')
    expect(status.target).toBe('onHold')
    expect(status.band).toEqual({ kind: 'released' })
  })

  it('aDisconnectedTrainerIsReconnectingWithTheClockRunning', () => {
    const status = rideStatusOf(inputs({ connected: false, planner: active(), power: null }))
    expect(status.chip.word).toBe('Reconnecting')
    expect(status.chip.isActivity).toBe(true)
    expect(status.card.title).toBe('Reconnecting')
    expect(status.card.kicker).toBe('Clock running')
    expect(status.card.body.startsWith('Trainer disconnected. The clock and recording continue')).toBe(true)
    expect(status.verdict).toBe('No power reading · trainer reconnecting')
    expect(status.target).toBe('onHold')
  })

  /** A refused or failed command: ERG never claims to hold the target while it retries. */
  it('aRefusedCommandIsShownAndNeverClaimsErgOn', () => {
    const status = rideStatusOf(inputs({ controlFailed: true, planner: active(), power: 180 }))
    expect(status.chip.word).toBe('Control failed')
    expect(status.card.title).toBe('Control failed')
    expect(status.card.kicker).toBe('Retrying')
    expect(status.card.tone).toBe('danger')
    expect(status.target).toBe('onHold')
    expect(status.band).toEqual({ kind: 'released' })
    expect(status.verdict).toBe('Pedalling · ERG waiting')
  })

  it('aReadOnlyTrainerIsLabelledNotControllingResistance', () => {
    const status = rideStatusOf(inputs({ controls: false, power: 180 }))
    expect(status.chip.word).toBe('Read-only')
    expect(status.card.title).toBe('Read-only')
    expect(status.card.body).toBe('Not controlling resistance. Ride to the target yourself.')
    expect(status.verdict).toBe('Below target · 3-s power')
    expect(status.target).toBe('none')
  })

  // MARK: Ride states

  it('waitingForPedallingKeepsTheClockStopped', () => {
    const status = rideStatusOf(inputs({ waiting: true, power: 0 }))
    expect(status.chip.word).toBe('Waiting')
    expect(status.card.title).toBe('Waiting for pedalling')
    expect(status.card.kicker).toBe('Clock not started')
    expect(status.card.body).toBe('The clock starts with your first pedal stroke. The trainer holds its idle floor until then.')
    expect(status.verdict).toBe('Start pedalling to begin')
    expect(status.target).toBe('onHold')
    const readOnly = rideStatusOf(inputs({ controls: false, waiting: true, power: null }))
    expect(readOnly.card.body).toBe('The clock starts with your first pedal stroke.')
    expect(readOnly.verdict).toBe('Start pedalling to begin')
    expect(readOnly.target).toBe('none')
  })

  it('aSimulatedRideSaysThereAreNoSensors', () => {
    const status = rideStatusOf(inputs({ source: 'simulated', controls: false, power: null }))
    expect(status.chip.word).toBe('Simulated')
    expect(status.card.title).toBe('Simulated')
    expect(status.card.body).toBe('No trainer or sensors. The clock and targets run without them.')
    expect(status.card.next).toBe('Recovery · 4:00 · 144 W')
    expect(status.verdict).toBe('No power reading')
    const paused = rideStatusOf(
      inputs({
        source: 'simulated',
        controls: false,
        state: state({ paused: true }),
      }),
    )
    expect(paused.card.title).toBe('Paused')
    expect(paused.card.kicker).toBe('Clock stopped')
    expect(paused.card.next).toBeNull()
  })

  // Swift: pausedHoldsTheIdleFloorWhileHammyControlsResistance
  it('pausedHoldsTheIdleFloorWhileTheAppControlsResistance', () => {
    const status = rideStatusOf(inputs({ planner: active(), state: state({ paused: true }), power: 0 }))
    expect(status.chip.word).toBe('Paused')
    expect(status.card.title).toBe('Paused')
    expect(status.card.kicker).toBe('Clock stopped')
    expect(status.card.body).toBe('Trainer at its idle floor. Resume from the control below.')
    expect(status.verdict).toBe('3-s power · paused')
    expect(status.target).toBe('onHold')
    expect(status.band).toEqual({ kind: 'released' })
    const readOnly = rideStatusOf(inputs({ controls: false, state: state({ paused: true }), power: 0 }))
    expect(readOnly.card.body).toBe('Resume from the control below.')
    expect(readOnly.band).toEqual({ kind: 'none' })
  })

  it('aFinishedRideSaysSoWhateverTheTrainerDoes', () => {
    const saved = rideStatusOf(
      inputs({
        connected: false,
        state: state({ completed: true }),
        saved: true,
      }),
    )
    expect(saved.chip.word).toBe('Done')
    expect(saved.card.title).toBe('Ride complete')
    expect(saved.card.kicker).toBe('Clock stopped')
    expect(saved.card.body).toBe('Saved to History. End closes the ride.')
    expect(saved.verdict).toBe('3-s power')
    const unsaved = rideStatusOf(inputs({ state: state({ completed: true }), saved: false }))
    expect(unsaved.card.body).toBe('The workout is over. End closes the ride.')
  })

  // MARK: The free effort

  it('theFreeEffortSaysWhetherResistanceWasReleased', () => {
    const cases: readonly (readonly [FreeEffortReleaseState, boolean, string])[] = [
      ['released', true, 'Resistance released to you. The target is shown only.'],
      ['failed', true, "Resistance not released. This test won't suggest an FTP."],
      ['releasing', true, 'Releasing resistance.'],
      ['idle', false, 'Trainer disconnected.'],
    ]
    for (const [release, connected, body] of cases) {
      const status = rideStatusOf(inputs({ freeEffort: release, connected, power: 180 }))
      expect(status.chip.word).toBe('Free effort')
      expect(status.card.title).toBe('Free effort')
      expect(status.card.body).toBe(body)
      expect(status.card.outlined).toBe(release === 'failed')
      expect(status.card.tone).toBe(release === 'failed' ? 'danger' : 'accent')
      expect(status.target).toBe('freeEffort')
      expect(status.verdict).toBe('3-s power · free effort')
      // a free effort is not a release
      expect(status.card.body).not.toContain('ERG returns on its own')
    }
  })

  // Intent: a free ride block of a structured workout is a free ride in words (the rider shifts gears), not a test's free effort.
  it('aFreeRideBlockTellsTheRiderToShiftGearsAndAnUnreleasedOneDoesNotMentionATest', () => {
    const released = rideStatusOf({ ...inputs({ freeEffort: 'released', power: 180 }), freeBlock: true })
    expect([released.chip.word, released.card.title]).toStrictEqual(['Free ride', 'Free ride'])
    expect(released.card.body).toBe('You set the resistance. Shift gears to make it easier or harder.')
    expect(rideStatusOf({ ...inputs({ freeEffort: 'failed' }), freeBlock: true }).card.body).toBe('Resistance not released.')
  })

  // MARK: Power against the target

  it('thePowerLineComparesTheThreeSecondPowerWithTheBand', () => {
    const cases: readonly (readonly [number, string])[] = [
      [185, 'Below target · 3-s power'],
      [200, 'In band · 3-s power'],
      [215, 'Above target · 3-s power'],
    ]
    for (const [power, verdict] of cases) expect(rideStatusOf(inputs({ planner: active(), power })).verdict).toBe(verdict)
  })
})
