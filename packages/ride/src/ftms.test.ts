// Ported one to one from the Swift suites FTMSControlTests (8 cases), TrainerControlSessionTests
// (16 cases) and TrainerCapabilityStoreTests (1 case). Each case keeps its Swift name and its
// scripted inputs.
//
// Mapping from Swift: `Bool??` becomes `boolean | null | undefined` (undefined: not answered yet;
// null: answered with "dropped before it was written"); the scripted control point and the timers
// are the same, with time moved on by hand.
import { beforeEach, describe, expect, it } from 'vitest'
import {
  type Capabilities,
  type CommandResult,
  type ControlEventKind,
  FtmsError,
  type FtmsErrorKind,
  type FreeRideRelease,
  TrainerCapabilityStore,
  TrainerControlSession,
  type TrainerControlLink,
  clampPower,
  controlPermissionLost,
  controllable,
  decodePowerRange,
  decodeCapabilities,
  freeRideRelease,
  parseFeatures,
  parsePowerRange,
  parseResistanceRange,
  parseResponse,
  releaseCommand,
  requestControl,
  supportsFreeEffort,
  supportsTargetPower,
  targetPower,
} from './ftms'
import { SensorObservationBuffer } from './sensors'
import { ScriptedTimers } from './testing'

/** Swift's `#expect(throws: FTMSControl.Error.x)`. */
function expectFtmsError(action: () => unknown, kind: FtmsErrorKind, code?: number): void {
  let caught: unknown
  try {
    action()
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(FtmsError)
  expect((caught as FtmsError).kind).toBe(kind)
  if (code !== undefined) expect((caught as FtmsError).code).toBe(code)
}

describe('FTMSControlTests', () => {
  it('wireFixtures', () => {
    const features = parseFeatures([0x82, 0, 0, 0, 8, 0, 0, 0])
    expect(supportsTargetPower(features)).toBe(true)
    expect(controlPermissionLost([0xff])).toBe(true)
    expect(controlPermissionLost([0xff, 0])).toBe(false)
    const uneven = parsePowerRange([30, 0, 87, 2, 5, 0])
    expect(clampPower(uneven, 900)).toBe(595)
    expect(supportsTargetPower(parseFeatures([0, 0, 0, 0, 0, 0, 0, 0]))).toBe(false)
    const range = parsePowerRange([30, 0, 88, 2, 5, 0])
    expect(range.maximum).toBe(600)
    expect(requestControl).toStrictEqual([0])
    expect(targetPower(252, range)).toStrictEqual([5, 250, 0])
    expect(targetPower(900, range)).toStrictEqual([5, 88, 2])
    expect(targetPower(0, range)).toStrictEqual([5, 30, 0])
    parseResponse([0x80, 0, 1], 0)
    parseResponse([0x80, 5, 1], 5)
    for (let code = 2; code <= 5; code += 1) {
      expectFtmsError(() => parseResponse([0x80, 5, code], 5), 'refused', code)
    }
    expectFtmsError(() => parseResponse([0x80, 0, 1], 5), 'malformed')
    expectFtmsError(() => parseFeatures([8]), 'malformed')
    expectFtmsError(() => parsePowerRange([30, 0, 20, 0, 1, 0]), 'invalidRange')
  })

  it('signedRangeNeverTurnsANonnegativeErgRequestNegative', () => {
    const range = parsePowerRange([246, 255, 90, 0, 100, 0])
    expect(targetPower(0, range)).toStrictEqual([5, 90, 0])
    expectFtmsError(() => parsePowerRange([246, 255, 10, 0, 100, 0]), 'invalidRange')
  })

  it('corruptSavedRangeCannotReachQuantization', () => {
    const bytes = '{"minimum":30,"maximum":600,"increment":0}'
    expectFtmsError(() => decodePowerRange(JSON.parse(bytes)), 'invalidRange')
    const range = parsePowerRange([30, 0, 88, 2, 1, 0])
    const restored = decodePowerRange(JSON.parse(JSON.stringify(range)))
    expect(clampPower(restored, 900)).toBe(600)
  })

  it('smoothingNeverChangesRecordedPower', () => {
    const buffer = new SensorObservationBuffer()
    buffer.receive({ power: 0 }, 0)
    buffer.receive({ power: 120 }, 1)
    buffer.receive({ power: 240 }, 2)
    expect(buffer.display(2).power).toBe(120)
    expect(buffer.consume(2).power).toBe(240)
    expect(buffer.consume(2.1).power).toBeUndefined()
    expect(buffer.display(5).power).toBeUndefined()
    buffer.clearTrainer()
    expect(buffer.display(2).power).toBeUndefined()
  })

  it('freeRideReleaseEncodingsFollowTheFTMSWireFormat', () => {
    // Flat road, no wind: wind 0 (sint16), grade 0.00% (sint16), crr 0.004 = 40 × 0.0001 (uint8),
    // cw 0.51 kg/m = 51 × 0.01 (uint8).
    expect(releaseCommand({ kind: 'simulation' })).toStrictEqual([0x11, 0, 0, 0, 0, 40, 51])
    expect(releaseCommand({ kind: 'resistance', level: 0 })).toStrictEqual([0x04, 0])
    expect(releaseCommand({ kind: 'resistance', level: 25 })).toStrictEqual([0x04, 25])
    parseResponse([0x80, 0x11, 1], 0x11)
    expectFtmsError(() => parseResponse([0x80, 0x04, 3], 0x04), 'refused', 3)
  })

  it('resistanceRangeKeepsTheLowestLevelSetTargetResistanceCanCarry', () => {
    expect(parseResistanceRange([0, 0, 0xe8, 3, 10, 0]).lowest).toBe(0)
    expect(parseResistanceRange([25, 0, 0xe8, 3, 10, 0]).lowest).toBe(25)
    // A signed minimum below zero rounds up to the first nonnegative level on the grid.
    expect(parseResistanceRange([0xf6, 0xff, 100, 0, 4, 0]).lowest).toBe(2)
    expectFtmsError(() => parseResistanceRange([0]), 'malformed')
    expectFtmsError(() => parseResistanceRange([10, 0, 5, 0, 1, 0]), 'invalidRange')
    expectFtmsError(() => parseResistanceRange([0, 1, 0, 2, 1, 0]), 'invalidRange')
    expectFtmsError(() => parseResistanceRange([0, 0, 10, 0, 0, 0]), 'invalidRange')
  })

  it('storedFeatureBitsChooseTheFreeRideRelease', () => {
    function capabilities(targets: number[], resistance?: number[]): Capabilities {
      const value: Capabilities = {
        features: parseFeatures([0, 0, 0, 0, ...targets]),
        range: parsePowerRange([30, 0, 88, 2, 1, 0]),
      }
      if (resistance !== undefined) value.resistance = parseResistanceRange(resistance)
      return value
    }
    const range = [10, 0, 0xe8, 3, 10, 0]
    // Target power (bit 3) and resistance (bit 2) with Indoor Bike Simulation (bit 13): simulation.
    const simulation = capabilities([0x0c, 0x20, 0, 0], range)
    expect(freeRideRelease(simulation)).toStrictEqual({ kind: 'simulation' })
    expect(supportsFreeEffort(simulation)).toBe(true)
    // Target resistance (bit 2) only: its lowest level from the stored range.
    const resistanceOnly = capabilities([0x0c, 0, 0, 0], range)
    expect(freeRideRelease(resistanceOnly)).toStrictEqual({ kind: 'resistance', level: 10 })
    expect(supportsFreeEffort(resistanceOnly)).toBe(true)
    // Resistance support without a known range does not say what the lowest level is.
    const noRange = capabilities([0x0c, 0, 0, 0])
    expect(freeRideRelease(noRange)).toBeUndefined()
    // Neither: ERG could hold the rider and nothing releases it, so no free effort.
    const neither = capabilities([8, 0, 0, 0])
    expect(controllable(neither) && freeRideRelease(neither) === undefined).toBe(true)
    expect(supportsFreeEffort(neither)).toBe(false)
    // A read-only trainer never holds ERG, so it needs no release.
    const readOnly: Capabilities = { features: parseFeatures([0, 0, 0, 0, 0, 0, 0, 0]) }
    expect(!controllable(readOnly) && supportsFreeEffort(readOnly)).toBe(true)
    expect(supportsFreeEffort({})).toBe(true)
  })

  it('capabilitiesSavedBeforeResistanceRangesStillDecode', () => {
    const saved = '{"features":{"machine":0,"targets":8},"range":{"minimum":30,"maximum":600,"increment":1}}'
    const decoded = decodeCapabilities(JSON.parse(saved))
    expect(controllable(decoded) && decoded.resistance === undefined).toBe(true)
  })
})

/** A scripted control point: it records what is written and what the session asks for. */
class Link implements TrainerControlLink {
  trainerConnected = true
  capabilities: Capabilities = Link.controllable()
  controlPointReady = true
  awaitsControlPoint = false
  writes: number[][] = []
  drops = 0
  reenables = 0
  events: ControlEventKind[] = []
  grantChanges = 0

  static controllable(simulation = true): Capabilities {
    return {
      features: parseFeatures([0, 0, 0, 0, 8, simulation ? 0x20 : 0, 0, 0]),
      range: parsePowerRange([30, 0, 88, 2, 1, 0]), // 30...600 W
    }
  }

  write(bytes: readonly number[]): void {
    this.writes.push([...bytes])
  }
  dropConnection(): void {
    this.drops += 1
  }
  reenableControlPoint(): void {
    this.reenables += 1
  }
  controlEvent(kind: ControlEventKind): void {
    this.events.push(kind)
  }
  controlStateWillChange(): void {}
  controlGrantChanged(): void {
    this.grantChanges += 1
  }
}

const granted = [0x80, 0x00, 0x01]
const refused = [0x80, 0x00, 0x05]
const powerAccepted = [0x80, 0x05, 0x01]
const powerFailed = [0x80, 0x05, 0x04]

describe('TrainerControlSessionTests', () => {
  let link: Link
  let timers: ScriptedTimers
  let session: TrainerControlSession

  beforeEach(() => {
    link = new Link()
    timers = new ScriptedTimers()
    session = new TrainerControlSession(link, timers.schedule)
  })

  /** Control granted and nothing awaiting a response. */
  function grant(): void {
    session.send({ kind: 'power', watts: 40 }, () => {})
    session.handleResponse(granted)
    session.handleResponse(powerAccepted)
  }

  // MARK: Requesting control

  it('controlIsRequestedBeforeAnyTargetIsWritten', () => {
    let response: CommandResult | undefined
    session.send({ kind: 'power', watts: 200 }, (result) => {
      response = result
    })
    expect(link.writes).toStrictEqual([requestControl])
    expect(session.lastWrittenWatts).toBeUndefined() // no target before control is granted
    expect(session.granted).toBe(false)
    session.handleResponse(granted)
    expect(session.granted).toBe(true)
    expect(link.events).toStrictEqual(['controlGranted'])
    expect(link.grantChanges).toBe(1)
    expect(link.writes.length).toBe(2)
    expect(link.writes[1]).toStrictEqual(targetPower(200, link.capabilities.range!))
    expect(session.lastWrittenWatts).toBe(200)
    expect(response).toBeUndefined() // not answered yet
    session.handleResponse(powerAccepted)
    expect(response).toBe(true)
  })

  it('targetsAreHeldWithinTheTrainersRange', () => {
    grant()
    session.send({ kind: 'power', watts: 900 }, () => {})
    expect(session.lastWrittenWatts).toBe(600)
  })

  it('aReadOnlyOrAbsentTrainerIsNeverCommanded', () => {
    link.capabilities = {}
    session.send({ kind: 'power', watts: 200 }, () => {})
    link.capabilities = Link.controllable()
    link.trainerConnected = false
    session.send({ kind: 'power', watts: 200 }, () => {})
    expect(link.writes).toStrictEqual([])
  })

  // MARK: One command at a time

  // While a command awaits its response, the newest target waits in its place.
  it('theNewestTargetReplacesOneStillWaiting', () => {
    grant()
    session.send({ kind: 'power', watts: 200 }, () => {})
    session.send({ kind: 'power', watts: 210 }, () => {})
    session.send({ kind: 'power', watts: 220 }, () => {})
    expect(link.writes.length).toBe(3) // the request, 40 W and 200 W
    session.handleResponse(powerAccepted)
    expect(session.lastWrittenWatts).toBe(220)
    expect(link.writes.length).toBe(4)
  })

  it('aReleaseIsWrittenOverTheSameControlPoint', () => {
    grant()
    let response: CommandResult | undefined
    const simulation: FreeRideRelease = { kind: 'simulation' }
    session.send({ kind: 'release', release: simulation }, (result) => {
      response = result
    })
    expect(link.writes.at(-1)).toStrictEqual(releaseCommand(simulation))
    expect(session.lastWrittenRelease).toStrictEqual(simulation)
    session.handleResponse([0x80, releaseCommand(simulation)[0]!, 0x01])
    expect(response).toBe(true)
  })

  // MARK: Refusals and failures

  // Another app holds control: the request is refused and retried in place, the connection
  // kept, after 15 s, then 30 s, then every 60 s.
  it('aRefusedRequestIsRetriedInPlaceWithBackoff', () => {
    let dropped: CommandResult | undefined
    session.send({ kind: 'power', watts: 200 }, (result) => {
      dropped = result
    })
    session.handleResponse(refused)
    expect(session.failure).toBe('Trainer refused or failed a command · Close other cycling apps · Retrying')
    expect(session.blocked).toBe(true)
    expect(link.events).toStrictEqual(['commandFailed'])
    expect(link.drops).toBe(0) // the connection stays
    expect(dropped).toBeNull() // the waiting target was never written
    // The ride sends its target again; nothing is written while the failure is handled.
    session.send({ kind: 'power', watts: 200 }, () => {})
    expect(link.writes.length).toBe(1)
    timers.advance(14)
    expect(link.writes.length).toBe(1)
    timers.advance(1)
    expect(session.blocked).toBe(false)
    expect(link.reenables).toBe(1)
    expect(link.writes.length).toBe(2) // the request again after 15 s
    session.handleResponse(refused)
    session.send({ kind: 'power', watts: 200 }, () => {})
    timers.advance(29)
    expect(link.writes.length).toBe(2)
    timers.advance(1)
    expect(link.writes.length).toBe(3) // then after 30 s
    session.handleResponse(refused)
    session.send({ kind: 'power', watts: 200 }, () => {})
    expect(session.retryDelay).toBe(60)
    timers.advance(60)
    expect(link.writes.length).toBe(4) // then after 60 s
    session.handleResponse(refused)
    expect(session.retryDelay).toBe(60) // never longer than a minute
  })

  it('aGrantAfterRefusalsEngagesAndResetsTheWait', () => {
    session.send({ kind: 'power', watts: 200 }, () => {})
    session.handleResponse(refused)
    session.send({ kind: 'power', watts: 200 }, () => {})
    timers.advance(15)
    session.handleResponse(granted)
    expect(session.granted).toBe(true)
    expect(session.failure).toBeUndefined()
    expect(session.retryDelay).toBe(TrainerControlSession.firstRetry)
    expect(session.lastWrittenWatts).toBe(200)
  })

  // With control held, a failed command must not leave the trainer on a possibly high target:
  // the connection is dropped and the next one starts from the floor.
  it('aFailureWithControlHeldDropsTheConnection', () => {
    grant()
    let response: CommandResult | undefined
    session.send({ kind: 'power', watts: 300 }, (result) => {
      response = result
    })
    session.handleResponse(powerFailed)
    expect(response).toBe(false)
    expect(link.events).toStrictEqual(['controlGranted', 'commandFailed', 'controlLost'])
    expect(link.drops).toBe(1)
    expect(session.granted).toBe(false)
    expect(session.failure).toBe('Trainer refused or failed a command · Close other cycling apps · Retrying')
  })

  it('anUnansweredCommandTimesOutAfterFiveSeconds', () => {
    grant()
    session.send({ kind: 'power', watts: 200 }, () => {})
    timers.advance(4.9)
    expect(session.failure).toBeUndefined()
    timers.advance(0.1)
    expect(session.failure).toBe('Trainer command timed out · Retrying')
    expect(link.drops).toBe(1)
  })

  it('anAnsweredCommandDoesNotTimeOut', () => {
    grant()
    session.send({ kind: 'power', watts: 200 }, () => {})
    session.handleResponse(powerAccepted)
    timers.advance(10)
    expect(session.failure).toBeUndefined()
  })

  it('aControlPointThatNeverComesUpTimesOut', () => {
    link.controlPointReady = false
    link.awaitsControlPoint = true
    session.send({ kind: 'power', watts: 200 }, () => {})
    expect(link.writes).toStrictEqual([])
    timers.advance(5)
    expect(session.failure).toBe('Trainer control setup timed out · Retrying')
  })

  it('aCommandWaitsForTheControlPoint', () => {
    link.controlPointReady = false
    link.awaitsControlPoint = true
    session.send({ kind: 'power', watts: 200 }, () => {})
    link.controlPointReady = true
    link.awaitsControlPoint = false
    session.controlPointReady()
    expect(link.writes).toStrictEqual([requestControl])
    timers.advance(5)
    // only the command's own deadline
    expect(session.failure).toBe('Trainer command timed out · Retrying')
  })

  // MARK: Losing the trainer

  // A dropout fails the written command, drops the waiting one, and makes late responses stale.
  it('losingControlAnswersEveryCommandAndIgnoresLateResponses', () => {
    grant()
    let written: CommandResult | undefined
    let waiting: CommandResult | undefined
    session.send({ kind: 'power', watts: 200 }, (result) => {
      written = result
    })
    session.send({ kind: 'power', watts: 210 }, (result) => {
      waiting = result
    })
    session.invalidate()
    expect(written).toBe(false)
    expect(waiting).toBeNull()
    expect(session.granted).toBe(false)
    expect(link.events.at(-1)).toBe('controlLost')
    session.handleResponse(powerAccepted)
    expect(session.awaitedOpcode).toBeUndefined()
    expect(session.failure).toBeUndefined() // a stale response is not a failure
  })

  // After a reconnect control has to be granted again before any target is written.
  it('aNewConnectionAsksForControlAgain', () => {
    grant()
    session.invalidate()
    session.reset()
    session.send({ kind: 'power', watts: 200 }, () => {})
    expect(link.writes.at(-1)).toStrictEqual(requestControl)
  })

  it('afterTheRideNothingIsSentUntilTheNextCommand', () => {
    grant()
    session.send({ kind: 'power', watts: 200 }, () => {})
    session.endRideControl()
    session.invalidate()
    session.controlPointReady()
    expect(link.writes.length).toBe(3)
  })

  it('aResetClearsAFailureBeingHandled', () => {
    session.send({ kind: 'power', watts: 200 }, () => {})
    session.handleResponse(refused)
    session.handleResponse(refused)
    expect(session.blocked).toBe(true)
    session.reset()
    expect(session.blocked).toBe(false)
    expect(session.retryDelay).toBe(15)
  })
})

/** What each paired trainer supports is remembered by its identity until it is unpaired. */
describe('TrainerCapabilityStoreTests', () => {
  it('capabilitiesAreRememberedPerTrainerUntilForgotten', async () => {
    const storage = new Map<string, string>()
    const defaults = {
      get: async (key: string) => storage.get(key),
      set: async (key: string, value: string) => void storage.set(key, value),
      remove: async (key: string) => void storage.delete(key),
    }
    const store = new TrainerCapabilityStore(defaults)
    const trainer = 'trainer-id'
    const other = 'other-id'
    const capabilities = Link.controllable()
    await store.save(capabilities, trainer)
    // A new launch reads them back before the trainer has answered.
    const relaunched = new TrainerCapabilityStore(defaults)
    expect(await relaunched.capabilities(trainer)).toStrictEqual(capabilities)
    expect(controllable(await relaunched.capabilities(trainer))).toBe(true)
    expect(await relaunched.capabilities(other)).toStrictEqual({})
    expect(await relaunched.capabilities(undefined)).toStrictEqual({})
    await relaunched.forget(trainer)
    expect(controllable(await store.capabilities(trainer))).toBe(false) // read-only once unpaired
  })
})
