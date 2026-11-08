// Tests for the policy extracted from the Swift Bluetooth adapter (App/BluetoothSensors.swift) and
// for SensorPairing's rules and words. These have no Swift test of their own: the Swift adapter was
// only exercised through its UI tests. Each case states the Swift behaviour it pins down.
import { describe, expect, it } from 'vitest'
import {
  SensorConnectionLifecycle,
  SensorPairing,
  SensorStreams,
  beginConnectAttempt,
  bluetoothCharacteristics as uuid,
  bluetoothServices as service,
  connectTimeoutSeconds,
  connectionStates,
  disconnectedState,
  planCharacteristic,
  planDisconnect,
  reconnectDelaySeconds,
  roleOfCharacteristic,
  rolesOffered,
  routeValue,
  searchingState,
} from './sensors'
import { ScriptedTimers } from './testing'

/** A CSC packet with crank data only. */
function crank(revolutions: number, ticks: number): number[] {
  return [2, revolutions & 0xff, revolutions >> 8, ticks & 0xff, ticks >> 8]
}

describe('SensorPairing', () => {
  it('only a missing strap or cadence sensor can be paired during a ride', () => {
    expect(SensorPairing.canPair('trainer', false, true)).toBe(true)
    expect(SensorPairing.canPair('trainer', true, false)).toBe(false)
    expect(SensorPairing.canPair('heartRate', true, false)).toBe(true)
    expect(SensorPairing.canPair('heartRate', true, true)).toBe(false)
    expect(SensorPairing.canPair('cadence', true, false)).toBe(true)
    expect(SensorPairing.canForget(false)).toBe(true)
    expect(SensorPairing.canForget(true)).toBe(false)
  })

  it('names an unpaired row and splits the connection into word and note', () => {
    expect(SensorPairing.unpairedName('trainer')).toBe('No trainer paired')
    expect(SensorPairing.unpairedName('heartRate')).toBe('No strap paired')
    expect(SensorPairing.unpairedName('cadence')).toBe('No cadence sensor paired')
    expect(SensorPairing.connection('trainer', 'Disconnected · Reconnecting', false, false)).toStrictEqual({
      word: 'Disconnected',
      note: 'Reconnecting',
    })
    expect(SensorPairing.connection('heartRate', 'Connected', false, false)).toStrictEqual({ word: 'Connected', note: '' })
    expect(SensorPairing.connection('heartRate', undefined, false, false)).toStrictEqual({ word: 'Disconnected', note: '' })
    expect(SensorPairing.connection('trainer', connectionStates.timedOut, false, false)).toStrictEqual({
      word: 'Connection timed out',
      note: 'Wake the sensor and close other cycling apps',
    })
  })

  it('a trainer that reports cadence covers a missing cadence sensor', () => {
    expect(SensorPairing.connection('cadence', undefined, false, true)).toStrictEqual({
      word: 'Connected',
      note: 'Cadence from your trainer',
    })
    expect(SensorPairing.connection('cadence', undefined, true, true)).toStrictEqual({ word: 'Disconnected', note: '' })
    expect(SensorPairing.connection('cadence', undefined, false, false)).toStrictEqual({ word: 'Disconnected', note: '' })
  })

  it('says whether targets can be held', () => {
    expect(SensorPairing.controlLine(true)).toBe('Target-power control supported')
    expect(SensorPairing.controlLine(false)).toBe('Read-only · Not controlling resistance')
  })
})

describe('role routing', () => {
  it('offers the trainer role for Fitness Machine or Cycling Power, strap for Heart Rate, cadence for CSC', () => {
    expect(rolesOffered([service.fitnessMachine])).toStrictEqual(['trainer'])
    expect(rolesOffered([service.cyclingPower])).toStrictEqual(['trainer'])
    expect(rolesOffered([service.heartRate])).toStrictEqual(['heartRate'])
    expect(rolesOffered([service.cyclingSpeedAndCadence])).toStrictEqual(['cadence'])
    expect(rolesOffered([service.fitnessMachine, service.cyclingSpeedAndCadence])).toStrictEqual(['trainer', 'cadence'])
    expect(rolesOffered([0x180f])).toStrictEqual([])
  })

  it('takes a value only from the device paired for it', () => {
    const chosen = { trainer: 'trainer', heartRate: 'strap', cadence: 'cadence' }
    expect(routeValue(uuid.indoorBikeData, 'trainer', chosen)).toBe('indoorBike')
    expect(routeValue(uuid.indoorBikeData, 'strap', chosen)).toBeUndefined()
    expect(routeValue(uuid.cyclingPowerMeasurement, 'trainer', chosen)).toBe('cyclingPower')
    expect(routeValue(uuid.heartRateMeasurement, 'strap', chosen)).toBe('heartRate')
    expect(routeValue(uuid.heartRateMeasurement, 'trainer', chosen)).toBeUndefined()
    expect(routeValue(uuid.cscMeasurement, 'cadence', chosen)).toBe('crankCadence')
    expect(routeValue(uuid.cscMeasurement, 'trainer', chosen)).toBeUndefined()
    expect(routeValue(uuid.controlPoint, 'trainer', chosen)).toBe('controlPointResponse')
    expect(routeValue(uuid.fitnessMachineStatus, 'trainer', chosen)).toBe('machineStatus')
    expect(routeValue(uuid.fitnessMachineFeature, 'trainer', chosen)).toBe('features')
    expect(routeValue(uuid.supportedPowerRange, 'trainer', chosen)).toBe('powerRange')
    expect(routeValue(uuid.supportedResistanceLevelRange, 'trainer', chosen)).toBe('resistanceRange')
    expect(routeValue(0x2a19, 'trainer', chosen)).toBeUndefined()
    expect(routeValue(uuid.controlPoint, 'trainer', {})).toBeUndefined()
  })

  it('maps a notification state change to its role', () => {
    expect(roleOfCharacteristic(uuid.heartRateMeasurement)).toBe('heartRate')
    expect(roleOfCharacteristic(uuid.cscMeasurement)).toBe('cadence')
    expect(roleOfCharacteristic(uuid.indoorBikeData)).toBe('trainer')
  })

  it('plans what to read and subscribe to on the paired devices', () => {
    const chosen = { trainer: 'trainer', cadence: 'trainer' }
    const notify = { notify: true }
    // The trainer's control point: indications on, never a plain measurement subscription.
    expect(planCharacteristic(uuid.controlPoint, notify, 'trainer', chosen)).toStrictEqual({
      controlPoint: true,
      read: false,
      notify: false,
    })
    // Capabilities are read once.
    for (const characteristic of [uuid.fitnessMachineFeature, uuid.supportedPowerRange, uuid.supportedResistanceLevelRange]) {
      expect(planCharacteristic(characteristic, { notify: false }, 'trainer', chosen)).toStrictEqual({
        controlPoint: false,
        read: true,
        notify: false,
      })
    }
    expect(planCharacteristic(uuid.indoorBikeData, notify, 'trainer', chosen).notify).toBe(true)
    // A trainer that also offers CSC is only a cadence sensor when paired as one.
    expect(planCharacteristic(uuid.cscMeasurement, notify, 'trainer', chosen).notify).toBe(true)
    expect(planCharacteristic(uuid.cscMeasurement, notify, 'trainer', { trainer: 'trainer' }).notify).toBe(false)
    // A device not paired as a trainer is not read for capabilities.
    expect(planCharacteristic(uuid.fitnessMachineFeature, notify, 'other', chosen).read).toBe(false)
  })
})

describe('connect timeout and reconnect', () => {
  function attempt(holdsForRide: boolean) {
    const lifecycle = new SensorConnectionLifecycle()
    const timers = new ScriptedTimers()
    const calls: string[] = []
    const effects = {
      holdsForRide: () => holdsForRide,
      timedOut: () => calls.push('timedOut'),
      cancelConnection: () => calls.push('cancel'),
    }
    return { lifecycle, timers, calls, effects }
  }

  it('times out after 12 s and gives up on the connection', () => {
    const { lifecycle, timers, calls, effects } = attempt(false)
    beginConnectAttempt(lifecycle, 'trainer', timers.schedule, effects)
    timers.advance(connectTimeoutSeconds - 0.1)
    expect(calls).toStrictEqual([])
    timers.advance(0.1)
    expect(calls).toStrictEqual(['timedOut', 'cancel'])
    expect(lifecycle.hasTimedOut('trainer')).toBe(true)
  })

  it('keeps the pending connection during a ride', () => {
    const { lifecycle, timers, calls, effects } = attempt(true)
    beginConnectAttempt(lifecycle, 'trainer', timers.schedule, effects)
    timers.advance(connectTimeoutSeconds)
    expect(calls).toStrictEqual(['timedOut'])
  })

  it('an attempt that connected or was replaced is not timed out', () => {
    const { lifecycle, timers, calls, effects } = attempt(false)
    beginConnectAttempt(lifecycle, 'trainer', timers.schedule, effects)
    lifecycle.deviceConnected('trainer')
    timers.advance(connectTimeoutSeconds)
    expect(calls).toStrictEqual([])
    beginConnectAttempt(lifecycle, 'trainer', timers.schedule, effects)
    timers.advance(6)
    beginConnectAttempt(lifecycle, 'trainer', timers.schedule, effects) // a retry
    timers.advance(6) // the first retry's deadline: stale
    expect(calls).toStrictEqual([])
    timers.advance(6) // the second one's
    expect(calls).toStrictEqual(['timedOut', 'cancel'])
  })

  it('searches again after 3 s, re-arming a paired device at once during a ride', () => {
    const lifecycle = new SensorConnectionLifecycle()
    lifecycle.beginAttempt('trainer')
    const resting = { holdsForRide: false, isPaired: true, isDisconnected: true }
    expect(planDisconnect(lifecycle, 'trainer', resting)).toStrictEqual({
      reconnectNow: false,
      searchAfterSeconds: reconnectDelaySeconds,
    })
    expect(lifecycle.timeoutApplies('trainer', 1)).toBe(false) // the attempt ended
    expect(planDisconnect(lifecycle, 'trainer', { ...resting, holdsForRide: true })).toStrictEqual({
      reconnectNow: true,
      searchAfterSeconds: 3,
    })
    expect(planDisconnect(lifecycle, 'other', { holdsForRide: true, isPaired: false, isDisconnected: true }).reconnectNow).toBe(false)
  })

  it('a released sensor does not reconnect', () => {
    const lifecycle = new SensorConnectionLifecycle()
    lifecycle.suspend()
    expect(planDisconnect(lifecycle, 'trainer', { holdsForRide: true, isPaired: true, isDisconnected: true })).toStrictEqual({
      reconnectNow: false,
      searchAfterSeconds: undefined,
    })
  })

  it('words the state after a dropout and while searching', () => {
    expect(disconnectedState(false)).toBe('Disconnected · Reconnecting')
    expect(disconnectedState(true)).toBe('Disconnected')
    expect(searchingState(false)).toBe('Connecting')
    expect(searchingState(true)).toBeUndefined() // a timeout hint outlives a retry
    expect(connectTimeoutSeconds).toBe(12)
    expect(reconnectDelaySeconds).toBe(3)
  })
})

describe('SensorStreams', () => {
  const indoorBikePower = (watts: number) => [0x41, 0, watts & 0xff, watts >> 8]
  // flags 0x0020: crank revolutions and time; power 180 W
  const cyclingPower = (watts: number, revolutions?: number, ticks?: number) =>
    revolutions === undefined
      ? [0, 0, watts & 0xff, watts >> 8]
      : [0x20, 0, watts & 0xff, watts >> 8, revolutions & 0xff, revolutions >> 8, (ticks as number) & 0xff, (ticks as number) >> 8]

  it('drops Cycling Power for 3 s after Indoor Bike Data carried power', () => {
    const streams = new SensorStreams()
    expect(streams.receive('indoorBike', indoorBikePower(200), 10)).toStrictEqual({ accepted: true, trainerPower: 200 })
    // The same watts again over Cycling Power: not counted twice.
    expect(streams.receive('cyclingPower', cyclingPower(205), 11)).toStrictEqual({ accepted: true, trainerPower: undefined })
    expect(streams.buffer.consume(11.5)).toStrictEqual({ power: 200 })
    // Three seconds on, the Fitness Machine has been quiet: Cycling Power counts.
    expect(streams.receive('cyclingPower', cyclingPower(190), 13)).toStrictEqual({ accepted: true, trainerPower: 190 })
    expect(streams.buffer.consume(13.5)).toStrictEqual({ power: 190 })
  })

  it('a power-meter-only trainer rides on Cycling Power', () => {
    const streams = new SensorStreams()
    expect(streams.receive('cyclingPower', cyclingPower(150), 1).trainerPower).toBe(150)
    expect(streams.receive('cyclingPower', cyclingPower(160), 2).trainerPower).toBe(160)
  })

  it('drops Cycling Power cadence while Indoor Bike Data has carried cadence', () => {
    const streams = new SensorStreams()
    streams.receive('indoorBike', [0x05, 0, 180, 0], 0) // cadence 90, no power
    streams.receive('cyclingPower', cyclingPower(150, 10, 1024), 1)
    streams.receive('cyclingPower', cyclingPower(150, 11, 2048), 2)
    expect(streams.buffer.consume(2)).toStrictEqual({ power: 150, cadence: 90 })
    expect(streams.trainerReportsCadence).toBe(true)
  })

  it('a malformed packet never becomes a reading', () => {
    const streams = new SensorStreams()
    expect(streams.receive('indoorBike', [0x41, 0, 1], 0)).toStrictEqual({ accepted: false, trainerPower: undefined })
    expect(streams.receive('heartRate', [1, 90], 0).accepted).toBe(false)
    expect(streams.buffer.display(0)).toStrictEqual({})
    expect(streams.trainerReportsCadence).toBe(false)
  })

  it('contact not detected clears the heart rate', () => {
    const streams = new SensorStreams()
    streams.receive('heartRate', [0, 140], 0)
    expect(streams.buffer.display(0.5)).toStrictEqual({ heartRate: 140 })
    streams.receive('heartRate', [4, 140], 1)
    expect(streams.buffer.display(1)).toStrictEqual({})
  })

  it('a cadence sensor wins while fresh, and clearing it hands cadence back to the trainer', () => {
    const streams = new SensorStreams()
    streams.receive('indoorBike', [0x45, 0, 180, 0, 180, 0], 0) // power 180, cadence 90
    streams.receive('crankCadence', crank(10, 1024), 0)
    streams.receive('crankCadence', crank(13, 3072), 2) // 90 rpm
    expect(streams.cadenceSensorReports).toBe(true)
    expect(streams.buffer.cadenceSource(2)).toBe('sensor')
    streams.clear('cadence')
    expect(streams.cadenceSensorReports).toBe(false)
    expect(streams.buffer.cadenceSource(2)).toBe('trainer')
  })

  it('clearing the trainer forgets its readings, the dedupe window and that it reported cadence', () => {
    const streams = new SensorStreams()
    streams.receive('indoorBike', [0x45, 0, 180, 0, 180, 0], 0)
    expect(streams.reportsCadence(0.5)).toBe(true)
    streams.clear('trainer')
    expect(streams.reportsCadence(0.5)).toBe(false)
    expect(streams.buffer.display(0.5)).toStrictEqual({})
    // The Fitness Machine window is gone: Cycling Power counts at once.
    expect(streams.receive('cyclingPower', cyclingPower(120), 1).trainerPower).toBe(120)
  })

  it('ignores kinds that carry no measurement', () => {
    const streams = new SensorStreams()
    expect(streams.receive('features', [0], 0)).toStrictEqual({ accepted: false, trainerPower: undefined })
  })
})
