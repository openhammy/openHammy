// Not a Swift port: the Swift Bluetooth adapter has no tests of its own (its policy is covered by
// sensorPolicy.test.ts and its scripted trainer by the UI tests). These cases run the Web Bluetooth
// adapter against the fake `navigator.bluetooth` (fakeBluetooth.ts), which stands where the radio
// stands and answers as docs/erg-control.md's scripted validation describes: coast sends 0 W, stall
// 30 W, pedal 180 W; the control request can be refused, refused three times, answered late or
// failed; a dropout disconnects the trainer.
import { describe, expect, it } from 'vitest'
import {
  type FakeCadenceSensor,
  FakeBluetooth,
  type FakeHeartRateStrap,
  type FakeZwiftControllerOptions,
  type FakeTrainer,
  type FakeTrainerOptions,
} from './fakeBluetooth'
import { connectionStates, sensorServices } from './sensors'
import type { RideEventKind } from './recorder'
import { MemoryCapabilityStorage, ScriptedTimers } from './testing'
import {
  type BluetoothLike,
  WebBluetoothSensors,
  requestOptions,
  setupTimeoutSeconds,
  shortUuid,
  webBluetoothSupport,
} from './webBluetooth'

const timedOut = connectionStates.timedOut

class Rig {
  readonly timers = new ScriptedTimers()
  readonly storage = new MemoryCapabilityStorage()
  readonly fake: FakeBluetooth
  readonly trainer: FakeTrainer
  readonly strap: FakeHeartRateStrap
  readonly cadence: FakeCadenceSensor
  sensors: WebBluetoothSensors
  readonly controlEvents: RideEventKind[] = []

  constructor(trainer: FakeTrainerOptions = {}, options: { getDevices?: boolean; bluefy?: boolean } = {}) {
    this.fake = new FakeBluetooth({ schedule: this.timers.schedule, ...options })
    this.trainer = this.fake.addTrainer(trainer)
    this.strap = this.fake.addHeartRateStrap()
    this.cadence = this.fake.addCadenceSensor()
    this.sensors = this.makeSensors()
  }

  makeSensors(bluetooth: BluetoothLike = this.fake): WebBluetoothSensors {
    const sensors = new WebBluetoothSensors({
      bluetooth,
      storage: this.storage,
      schedule: this.timers.schedule,
      clock: { now: () => this.timers.seconds },
    })
    sensors.controlEvents.subscribe((kind) => this.controlEvents.push(kind))
    return sensors
  }

  /** Lets every promise the adapter and the fake are waiting on run. */
  async settle(): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  }

  /** Moves the scripted clock on in quarter seconds, letting the promises run between. */
  async advance(seconds: number): Promise<void> {
    for (let step = 0; step < Math.round(seconds * 4); step += 1) {
      this.timers.advance(0.25)
      await this.settle()
    }
  }

  async pair(role: 'trainer' | 'heartRate' | 'cadence' | 'shifter' = 'trainer') {
    const result = await this.sensors.pair(role)
    await this.settle()
    return result
  }
}

describe('whether this browser can ride', () => {
  const fakeNavigator = { bluetooth: { requestDevice: async () => Promise.reject(new Error('unused')) } }

  it('is available where navigator.bluetooth exists, and says whether getDevices does too', () => {
    const support = webBluetoothSupport({ navigator: fakeNavigator, isSecureContext: true })
    expect(support).toMatchObject({ available: true, canReconnectWithoutPicker: false })
    const listing = webBluetoothSupport({ navigator: { bluetooth: { requestDevice: async () => Promise.reject(new Error('x')), getDevices: async () => [] } } })
    expect(listing).toMatchObject({ available: true, canReconnectWithoutPicker: true })
  })

  it('reports Safari, Firefox and iPhone browsers as not available, each with what to do', () => {
    const safari = webBluetoothSupport({
      navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15' },
      isSecureContext: true,
    })
    expect(safari).toMatchObject({ available: false, reason: 'unsupportedBrowser' })
    expect(safari.available ? '' : safari.message).toMatch(/Safari does not support Web Bluetooth/u)
    const firefox = webBluetoothSupport({ navigator: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:125.0) Gecko/20100101 Firefox/125.0' }, isSecureContext: true })
    expect(firefox.available ? '' : firefox.message).toMatch(/Firefox/u)
    const iPhone = webBluetoothSupport({
      navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/123.0 Mobile/15E148 Safari/604.1' },
      isSecureContext: true,
    })
    expect(iPhone.available ? '' : iPhone.message).toMatch(/Bluefy/u)
    const iPad = webBluetoothSupport({
      navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15', maxTouchPoints: 5 },
    })
    expect(iPad.available ? '' : iPad.message).toMatch(/Bluefy/u)
  })

  it('reports an address that is not secure, and a page with no browser, as not available', () => {
    const insecure = webBluetoothSupport({ navigator: { userAgent: 'Chrome/124' }, isSecureContext: false })
    expect(insecure).toMatchObject({ available: false, reason: 'insecureContext' })
    expect(webBluetoothSupport({})).toMatchObject({ available: false, reason: 'noBrowser' })
  })

  it('never throws when there is no Web Bluetooth: pairing says so and nothing connects', async () => {
    const sensors = new WebBluetoothSensors({ bluetooth: undefined, storage: new MemoryCapabilityStorage() })
    expect(sensors.supported).toBe(false)
    expect(sensors.status).toBe('Bluetooth unavailable')
    expect(sensors.bluetoothProblem).toBe('Bluetooth unavailable')
    expect(await sensors.pair('trainer')).toStrictEqual({ kind: 'unavailable' })
    await sensors.restore()
    await sensors.reconnectRemembered()
    sensors.disconnectAll()
    expect(sensors.trainerConnected).toBe(false)
    expect(sensors.stateOf('trainer')).toBe('Disconnected')
  })

  it('knows a 16-bit UUID from a vendor one, in the full form Chrome reports and the short one Bluefy reports', () => {
    expect(shortUuid('00002ad2-0000-1000-8000-00805f9b34fb')).toBe(0x2ad2)
    expect(shortUuid('2AD2')).toBe(0x2ad2)
    expect(shortUuid('6e400001-b5a3-f393-e0a9-e50e24dcca9e')).toBeUndefined()
  })
})

describe('pairing and connecting', () => {
  it('asks the chooser for the role, with every service the ride reads allowed', async () => {
    const rig = new Rig()
    await rig.pair('trainer')
    await rig.pair('heartRate')
    await rig.pair('cadence')
    expect(rig.fake.requests).toStrictEqual([requestOptions('trainer'), requestOptions('heartRate'), requestOptions('cadence')])
    expect(rig.fake.requests[0]?.filters).toStrictEqual([
      { services: ['00001826-0000-1000-8000-00805f9b34fb'] },
      { services: ['00001818-0000-1000-8000-00805f9b34fb'] },
    ])
    expect(rig.fake.requests[0]?.optionalServices).toStrictEqual([
      '00001826-0000-1000-8000-00805f9b34fb',
      '00001818-0000-1000-8000-00805f9b34fb',
      '0000180d-0000-1000-8000-00805f9b34fb',
      '00001816-0000-1000-8000-00805f9b34fb',
    ])
  })

  // The pairing failure in Bluefy on iPhone: "Pairing failed: 2", and Bluefy's log said the request
  // payload could not be parsed. The fake answers as Bluefy does (see fakeBluetooth.ts).
  it('pairs a trainer, a strap and a cadence sensor in Bluefy, and reads and controls the trainer', async () => {
    const rig = new Rig({}, { bluefy: true })
    expect(await rig.pair('trainer')).toStrictEqual({ kind: 'paired', id: 'fake-trainer', name: 'Scripted trainer' })
    expect(await rig.pair('heartRate')).toMatchObject({ kind: 'paired', id: 'fake-strap' })
    expect(await rig.pair('cadence')).toMatchObject({ kind: 'paired' })
    expect(rig.trainer.operations).toStrictEqual([
      'connect',
      'notify 2ad9',
      'read 2acc',
      'read 2ad8',
      'read 2ad6',
      'notify 2ad2',
      'notify 2ada',
    ])
    expect(rig.sensors.capabilities.range).toStrictEqual({ minimum: 30, maximum: 600, increment: 1 })
    rig.trainer.emitMeasurement()
    rig.strap.emitMeasurement()
    expect(rig.sensors.readings.power).toBe(180)
    expect(rig.sensors.readings.heartRate).toBe(140)
    expect(rig.sensors.isConnected('cadence')).toBe(true)
    let acknowledged: boolean | undefined
    rig.sensors.setTarget(150, (outcome) => (acknowledged = outcome))
    await rig.advance(1)
    expect(acknowledged).toBe(true)
    expect(rig.trainer.writes).toStrictEqual([[0x00], [0x05, 150, 0]])
  })

  it('pairs a trainer: the control point first, then the capability reads, then the measurements', async () => {
    const rig = new Rig()
    expect(await rig.pair()).toStrictEqual({ kind: 'paired', id: 'fake-trainer', name: 'Scripted trainer' })
    expect(rig.trainer.operations).toStrictEqual([
      'connect',
      'notify 2ad9',
      'read 2acc',
      'read 2ad8',
      'read 2ad6',
      'notify 2ad2',
      'notify 2ada',
    ])
    expect(rig.sensors.stateOf('trainer')).toBe('Connected')
    expect(rig.sensors.trainerConnected).toBe(true)
    expect(rig.sensors.pairedName('trainer')).toBe('Scripted trainer')
    expect(rig.sensors.capabilities.range).toStrictEqual({ minimum: 30, maximum: 600, increment: 1 })
    expect(rig.sensors.capabilities.resistance).toStrictEqual({ lowest: 0, highest: 255, increment: 10 })
    expect(rig.sensors.capabilities.features?.targets).toBe(0x200c)
  })

  it('remembers the paired devices and what the trainer supports, by device id', async () => {
    const rig = new Rig()
    await rig.pair('trainer')
    await rig.pair('heartRate')
    expect(rig.storage.values.get('sensor.trainer')).toBe('fake-trainer')
    expect(rig.storage.values.get('sensorName.trainer')).toBe('Scripted trainer')
    expect(rig.storage.values.get('sensor.heartRate')).toBe('fake-strap')
    expect(JSON.parse(rig.storage.values.get('trainerCapabilities.fake-trainer') ?? '{}')).toMatchObject({
      range: { minimum: 30, maximum: 600, increment: 1 },
    })
  })

  it('reads power from the trainer, heart rate from the strap and cadence from the sensor', async () => {
    const rig = new Rig()
    for (const role of ['trainer', 'heartRate', 'cadence'] as const) await rig.pair(role)
    const observed: number[] = []
    let ticks = 0
    rig.sensors.trainerPowerObservations.subscribe((watts) => observed.push(watts))
    rig.sensors.notificationTicks.subscribe(() => (ticks += 1))
    rig.cadence.emitMeasurement(1)
    rig.timers.advance(1)
    rig.cadence.emitMeasurement(1)
    rig.trainer.emitMeasurement()
    rig.strap.emitMeasurement()
    expect(rig.sensors.readings.power).toBe(180)
    expect(rig.sensors.readings.heartRate).toBe(140)
    expect(rig.sensors.readings.cadence).toBeCloseTo(86, 0)
    expect(rig.sensors.cadenceSource).toBe('sensor')
    expect(rig.sensors.cadenceSensorReports).toBe(true)
    expect(observed).toStrictEqual([180])
    expect(ticks).toBe(4)
    expect(rig.sensors.consumeReadings()).toMatchObject({ power: 180, heartRate: 140 })
  })

  it('coast reads 0 W, stall 30 W, pedal 180 W', async () => {
    const rig = new Rig()
    await rig.pair()
    const seen: number[] = []
    rig.sensors.trainerPowerObservations.subscribe((watts) => seen.push(watts))
    for (const mode of ['coast', 'stall', 'pedal'] as const) {
      rig.trainer.mode = mode
      rig.trainer.emitMeasurement()
    }
    expect(seen).toStrictEqual([0, 30, 180])
    // The reading on display is the 3 s average of what arrived.
    expect(rig.sensors.readings.power).toBe(70)
  })

  it('a strap with no contact gives no heart rate, and a malformed packet is ignored', async () => {
    const rig = new Rig()
    await rig.pair('heartRate')
    rig.strap.emitMeasurement()
    expect(rig.sensors.readings.heartRate).toBe(140)
    rig.strap.noContact = true
    rig.strap.emitMeasurement()
    expect(rig.sensors.readings.heartRate).toBeUndefined()
    // Reserved flags: rejected in full.
    rig.strap.noContact = false
    const before = rig.sensors.readings
    rig.strap.emitRaw([0xe0, 99])
    expect(rig.sensors.readings).toStrictEqual(before)
  })

  it('a trainer that offers both Fitness Machine and Cycling Power is not counted twice', async () => {
    const rig = new Rig({ cyclingPower: true })
    await rig.pair()
    const observed: number[] = []
    rig.sensors.trainerPowerObservations.subscribe((watts) => observed.push(watts))
    rig.trainer.emitMeasurement()
    rig.trainer.emitMeasurement()
    expect(observed).toStrictEqual([180, 180])
  })

  it('a power-meter-only trainer is read-only: power comes in, nothing can be controlled', async () => {
    const rig = new Rig({ fitnessMachine: false, cyclingPower: true })
    expect(await rig.pair()).toMatchObject({ kind: 'paired' })
    rig.trainer.emitMeasurement()
    expect(rig.sensors.readings.power).toBe(180)
    expect(rig.sensors.capabilities).toStrictEqual({})
    const answers: boolean[] = []
    rig.sensors.setTarget(150, (success) => answers.push(success))
    await rig.advance(1)
    expect(rig.trainer.writes).toStrictEqual([])
    expect(answers).toStrictEqual([])
  })

  it('a trainer without target power is read-only: its range is read, and no command is written', async () => {
    const rig = new Rig({ featureBytes: [0x87, 0x44, 0, 0, 0x04, 0x00, 0, 0], controllable: true })
    await rig.pair()
    expect(rig.sensors.capabilities.features?.targets).toBe(4)
    rig.sensors.setTarget(150, () => undefined)
    await rig.advance(1)
    expect(rig.trainer.writes).toStrictEqual([])
  })

  it('a malformed capability is ignored: the trainer stays read-only and nothing reaches it', async () => {
    const rig = new Rig({ powerRangeBytes: [100, 0, 50, 0, 1, 0] })
    await rig.pair()
    expect(rig.sensors.capabilities.features).toBeDefined()
    expect(rig.sensors.capabilities.range).toBeUndefined()
    rig.sensors.setTarget(150, () => undefined)
    await rig.advance(1)
    expect(rig.trainer.writes).toStrictEqual([])
  })

  it('pairing a second trainer replaces the first and forgets what it supported', async () => {
    const rig = new Rig()
    const second = rig.fake.addTrainer({ id: 'second-trainer', name: 'Second' })
    await rig.pair()
    rig.fake.chooseNext(second)
    await rig.pair()
    expect(rig.sensors.pairedId('trainer')).toBe('second-trainer')
    expect(rig.trainer.linkUp).toBe(false)
    expect(second.linkUp).toBe(true)
    expect(rig.storage.values.has('trainerCapabilities.fake-trainer')).toBe(false)
    expect(rig.storage.values.has('trainerCapabilities.second-trainer')).toBe(true)
  })

  it('picking the device that is already paired keeps its permission and connects again', async () => {
    const rig = new Rig()
    await rig.pair()
    expect(await rig.pair()).toMatchObject({ kind: 'paired', id: 'fake-trainer' })
    expect(rig.trainer.permitted).toBe(true)
    expect(rig.trainer.linkUp).toBe(true)
    expect(rig.sensors.stateOf('trainer')).toBe('Connected')
    expect(rig.sensors.capabilities.range).toBeDefined()
    expect(rig.storage.values.get('sensor.trainer')).toBe('fake-trainer')
  })

  it('restoring after a device was paired on this page leaves it as it is', async () => {
    const rig = new Rig()
    await rig.pair()
    await rig.sensors.restore()
    expect(rig.sensors.stateOf('trainer')).toBe('Connected')
    expect(rig.trainer.connectAttempts).toBe(1)
  })

  it('reports how a pairing ended: cancelled, blocked, failed, or not allowed during a ride', async () => {
    const rig = new Rig()
    rig.fake.cancelChooser = true
    expect(await rig.sensors.pair('trainer')).toStrictEqual({ kind: 'cancelled' })
    rig.fake.cancelChooser = false
    rig.fake.requestDevice = async () => {
      throw Object.assign(new Error('Must be handling a user gesture to show a permission request.'), { name: 'SecurityError' })
    }
    expect(await rig.sensors.pair('trainer')).toMatchObject({ kind: 'blocked' })
    rig.fake.requestDevice = async () => {
      throw new Error('Bluetooth hiccup')
    }
    expect(await rig.sensors.pair('trainer')).toStrictEqual({ kind: 'failed', message: 'Bluetooth hiccup' })
    const fresh = new Rig()
    await fresh.pair()
    fresh.sensors.beginRide()
    // The trainer and a paired strap stay the ride's; a missing strap can still be paired.
    expect(await fresh.sensors.pair('trainer')).toStrictEqual({ kind: 'notAllowed' })
    expect(await fresh.sensors.pair('heartRate')).toMatchObject({ kind: 'paired' })
    expect(await fresh.sensors.pair('heartRate')).toStrictEqual({ kind: 'notAllowed' })
    expect(fresh.fake.requests).toHaveLength(2)
  })

  it('tells changes listeners once per turn, after the change', async () => {
    const rig = new Rig()
    let count = 0
    const seen: string[] = []
    rig.sensors.changes.subscribe(() => {
      count += 1
      seen.push(rig.sensors.stateOf('trainer'))
    })
    await rig.pair()
    expect(count).toBeGreaterThan(0)
    expect(seen.at(-1)).toBe('Connected')
    const before = count
    rig.trainer.emitMeasurement()
    rig.trainer.emitMeasurement()
    await rig.settle()
    expect(count).toBe(before + 1)
  })
})

describe('trainer control over the control point', () => {
  it('requests control before any target, writes with response, and acknowledges only on the indication', async () => {
    const rig = new Rig()
    await rig.pair()
    const answers: boolean[] = []
    rig.sensors.setTarget(150, (success) => answers.push(success))
    await rig.settle()
    expect(rig.trainer.writes).toStrictEqual([[0x00]])
    expect(rig.trainer.operations).toContain('write 2ad9 with response')
    expect(rig.sensors.controlGranted).toBe(false)
    // The scripted trainer answers 40 ms after each write.
    rig.timers.advance(0.05)
    await rig.settle()
    expect(rig.sensors.controlGranted).toBe(true)
    expect(rig.trainer.writes).toStrictEqual([[0x00], [0x05, 150, 0]])
    // Written is not acknowledged: the command completes on the trainer's indication.
    expect(answers).toStrictEqual([])
    rig.timers.advance(0.05)
    await rig.settle()
    expect(answers).toStrictEqual([true])
    expect(rig.sensors.lastWrittenWatts).toBe(150)
    expect(rig.controlEvents).toStrictEqual(['controlGranted'])
  })

  it('keeps one command in flight and lets the newest target replace one that is waiting', async () => {
    const rig = new Rig()
    await rig.pair()
    const answers: [number, boolean][] = []
    for (const watts of [100, 120, 140]) rig.sensors.setTarget(watts, (success) => answers.push([watts, success]))
    await rig.advance(0.25)
    expect(rig.trainer.writes).toStrictEqual([[0x00], [0x05, 140, 0]])
    await rig.advance(0.25)
    // The two it replaced were dropped before they were written: nothing acknowledges them.
    expect(answers).toStrictEqual([[140, true]])
  })

  it('quantises and clamps a target to the trainer\'s range', async () => {
    const rig = new Rig()
    await rig.pair()
    rig.sensors.setTarget(5000, () => undefined)
    await rig.advance(0.5)
    expect(rig.trainer.targetWrites).toStrictEqual([600])
  })

  it('leaves ERG for the free effort over the same queue: simulation when the trainer supports it', async () => {
    const rig = new Rig()
    await rig.pair()
    const answers: (boolean | null)[] = []
    rig.sensors.setTarget(150, () => undefined)
    await rig.advance(0.5)
    rig.sensors.release({ kind: 'simulation' }, (result) => answers.push(result))
    await rig.advance(0.5)
    expect(rig.trainer.writes.at(-1)).toStrictEqual([0x11, 0, 0, 0, 0, 40, 51])
    expect(answers).toStrictEqual([true])
    expect(rig.sensors.lastWrittenRelease).toStrictEqual({ kind: 'simulation' })
  })

  it('a refused release completes false', async () => {
    const rig = new Rig({ script: { refuseRelease: true } })
    await rig.pair()
    rig.sensors.setTarget(150, () => undefined)
    await rig.advance(0.5)
    const answers: (boolean | null)[] = []
    rig.sensors.release({ kind: 'simulation' }, (result) => answers.push(result))
    await rig.advance(0.5)
    expect(answers).toStrictEqual([false])
  })

  it('a late answer (1.5 s) still acknowledges the command', async () => {
    const rig = new Rig({ script: { delayed: true } })
    await rig.pair()
    const answers: boolean[] = []
    rig.sensors.setTarget(150, (success) => answers.push(success))
    await rig.advance(1)
    expect(rig.sensors.controlGranted).toBe(false)
    await rig.advance(1)
    expect(rig.sensors.controlGranted).toBe(true)
    await rig.advance(2)
    expect(answers).toStrictEqual([true])
  })

  it('a refused control request stays connected, keeps the readings, and is retried in place after 15 s', async () => {
    const rig = new Rig({ script: { refusedControlRequests: 1 } })
    await rig.pair()
    const answers: boolean[] = []
    rig.sensors.setTarget(150, (success) => answers.push(success))
    await rig.advance(0.5)
    expect(rig.sensors.controlFailure).toMatch(/Close other cycling apps/u)
    expect(rig.sensors.controlBlocked).toBe(true)
    expect(rig.sensors.trainerConnected).toBe(true)
    expect(rig.controlEvents).toStrictEqual(['commandFailed'])
    // Measured power keeps recording while control is refused.
    rig.trainer.emitMeasurement()
    expect(rig.sensors.readings.power).toBe(180)
    await rig.advance(14.5)
    expect(rig.sensors.controlBlocked).toBe(true)
    await rig.advance(1)
    // The retry unblocks the session over the same connection; the ride's next command asks again.
    expect(rig.sensors.controlBlocked).toBe(false)
    expect(rig.trainer.connectAttempts).toBe(1)
    rig.sensors.setTarget(150, (success) => answers.push(success))
    await rig.advance(0.5)
    expect(rig.trainer.writes).toStrictEqual([[0x00], [0x00], [0x05, 150, 0]])
    // The refused command failed; the one asked after the retry was acknowledged.
    expect(answers).toStrictEqual([false, true])
    expect(rig.controlEvents).toStrictEqual(['commandFailed', 'controlGranted'])
    expect(rig.sensors.controlFailure).toBeUndefined()
  })

  it('refused three times, it retries after 15 s, then 30 s, then 60 s and then engages', async () => {
    const rig = new Rig({ script: { refusedControlRequests: 3 } })
    await rig.pair()
    const requests = (): number => rig.trainer.writes.filter((bytes) => bytes[0] === 0).length
    rig.sensors.setTarget(150, () => undefined)
    await rig.advance(0.5)
    expect(requests()).toBe(1)
    for (const wait of [15, 30, 60]) {
      await rig.advance(wait - 1)
      expect(rig.sensors.controlBlocked).toBe(true)
      await rig.advance(1)
      expect(rig.sensors.controlBlocked).toBe(false)
      rig.sensors.setTarget(150, () => undefined)
      await rig.advance(0.5)
    }
    expect(requests()).toBe(4)
    expect(rig.sensors.controlGranted).toBe(true)
    expect(rig.trainer.targetWrites).toStrictEqual([150])
    // A grant restarts the backoff at 15 s.
    expect(rig.controlEvents.filter((kind) => kind === 'controlGranted')).toHaveLength(1)
  })

  it('a failed target with control held drops the link, fails the command and reconnects after 3 s with no chooser', async () => {
    const rig = new Rig({ script: { failTargetPower: true } })
    await rig.pair()
    const answers: boolean[] = []
    rig.sensors.setTarget(150, (success) => answers.push(success))
    await rig.advance(1)
    expect(answers).toStrictEqual([false])
    expect(rig.controlEvents).toStrictEqual(['controlGranted', 'commandFailed', 'controlLost'])
    expect(rig.trainer.linkUp).toBe(false)
    expect(rig.sensors.trainerConnected).toBe(false)
    expect(rig.sensors.controlGranted).toBe(false)
    expect(rig.sensors.stateOf('trainer')).toBe('Disconnected · Reconnecting')
    await rig.advance(2)
    expect(rig.trainer.connectAttempts).toBe(1)
    await rig.advance(1.5)
    expect(rig.trainer.connectAttempts).toBe(2)
    expect(rig.sensors.trainerConnected).toBe(true)
    expect(rig.fake.requests).toHaveLength(1)
    // A new connection starts from a fresh control request.
    expect(rig.sensors.controlGranted).toBe(false)
  })

  it('a control point that never answers fails the command after 5 s and drops a held grant', async () => {
    const rig = new Rig()
    await rig.pair()
    rig.sensors.setTarget(150, () => undefined)
    await rig.advance(0.5)
    expect(rig.sensors.controlGranted).toBe(true)
    rig.trainer.unresponsive = true
    const answers: boolean[] = []
    rig.sensors.setTarget(160, (success) => answers.push(success))
    await rig.advance(4)
    expect(rig.sensors.trainerConnected).toBe(true)
    await rig.advance(1.5)
    expect(answers).toStrictEqual([false])
    expect(rig.sensors.trainerConnected).toBe(false)
    expect(rig.controlEvents).toContain('commandFailed')
  })

  it('a write that the browser rejects fails the command', async () => {
    const rig = new Rig()
    await rig.pair()
    rig.trainer.failWrites = 1
    rig.sensors.setTarget(150, () => undefined)
    await rig.advance(0.5)
    expect(rig.sensors.controlFailure).toBe('Trainer command write failed · Retrying')
    expect(rig.controlEvents).toStrictEqual(['commandFailed'])
  })

  it('the trainer taking control away fails the session and drops the link', async () => {
    const rig = new Rig()
    await rig.pair()
    rig.sensors.setTarget(150, () => undefined)
    await rig.advance(0.5)
    expect(rig.sensors.controlGranted).toBe(true)
    rig.trainer.loseControl()
    await rig.settle()
    expect(rig.sensors.controlFailure).toBe('Trainer control lost · Reconnecting')
    expect(rig.controlEvents).toStrictEqual(['controlGranted', 'commandFailed', 'controlLost'])
    expect(rig.trainer.linkUp).toBe(false)
  })

  it('control point indications that cannot be turned on fail control and retry them in place', async () => {
    const rig = new Rig()
    rig.trainer.failControlPointNotifications = true
    await rig.pair()
    expect(rig.sensors.trainerConnected).toBe(true)
    expect(rig.sensors.controlFailure).toBe('Trainer control unavailable · Retrying')
    rig.sensors.setTarget(150, () => undefined)
    await rig.advance(1)
    expect(rig.trainer.writes).toStrictEqual([])
    rig.trainer.failControlPointNotifications = false
    await rig.advance(15)
    await rig.advance(1)
    expect(rig.sensors.controlGranted).toBe(true)
    expect(rig.trainer.targetWrites).toStrictEqual([150])
  })

  it('writes nothing while the trainer is disconnected', async () => {
    const rig = new Rig()
    await rig.pair()
    rig.trainer.dropout()
    await rig.settle()
    rig.sensors.setTarget(150, () => undefined)
    await rig.advance(1)
    expect(rig.trainer.writes).toStrictEqual([])
  })
})

describe('dropouts and reconnecting', () => {
  it('a dropout drops the readings and the grant at once and reconnects to the same device after 3 s', async () => {
    const rig = new Rig()
    await rig.pair('trainer')
    await rig.pair('heartRate')
    rig.sensors.setTarget(150, () => undefined)
    await rig.advance(0.5)
    rig.trainer.emitMeasurement()
    rig.strap.emitMeasurement()
    const changes: number[] = []
    rig.sensors.stateChanges.subscribe(() => changes.push(1))
    rig.trainer.dropout()
    await rig.settle()
    expect(rig.sensors.trainerConnected).toBe(false)
    expect(rig.sensors.readings.power).toBeUndefined()
    // Only the trainer dropped: the strap's reading stays.
    expect(rig.sensors.readings.heartRate).toBe(140)
    expect(rig.sensors.stateOf('trainer')).toBe('Disconnected · Reconnecting')
    expect(rig.sensors.stateOf('heartRate')).toBe('Connected')
    expect(rig.controlEvents).toContain('controlLost')
    expect(changes.length).toBeGreaterThan(0)
    await rig.advance(2.75)
    expect(rig.sensors.trainerConnected).toBe(false)
    await rig.advance(0.5)
    expect(rig.sensors.trainerConnected).toBe(true)
    expect(rig.sensors.stateOf('trainer')).toBe('Connected')
    expect(rig.fake.requests).toHaveLength(2)
    // Power flows again on the new link.
    rig.trainer.emitMeasurement()
    expect(rig.sensors.readings.power).toBe(180)
  })

  it('during a ride a dropped paired device is re-armed at once, with no wait', async () => {
    const rig = new Rig()
    await rig.pair()
    rig.sensors.beginRide()
    rig.trainer.dropout()
    await rig.settle()
    expect(rig.trainer.connectAttempts).toBe(2)
    expect(rig.sensors.trainerConnected).toBe(true)
  })

  it('a device that is out of range keeps being searched for every 3 s, and never opens the chooser', async () => {
    const rig = new Rig()
    await rig.pair()
    rig.trainer.connectBehavior = 'fails'
    rig.trainer.dropout()
    await rig.advance(10)
    expect(rig.trainer.connectAttempts).toBe(1 + 3)
    expect(rig.sensors.stateOf('trainer')).toBe('Disconnected · Reconnecting')
    rig.trainer.connectBehavior = 'connects'
    await rig.advance(3)
    expect(rig.sensors.trainerConnected).toBe(true)
    expect(rig.fake.requests).toHaveLength(1)
  })

  it('during a ride a device that is out of range does not spin: one attempt per 3 s search', async () => {
    const rig = new Rig()
    await rig.pair()
    rig.sensors.beginRide()
    rig.trainer.connectBehavior = 'fails'
    rig.trainer.dropout()
    await rig.advance(9.5)
    // The immediate re-arm, then the searches at 3, 6 and 9 s.
    expect(rig.trainer.connectAttempts).toBe(1 + 1 + 3)
  })

  it('a connect that hangs times out after 12 s and says so; with no ride it is cancelled and tried again', async () => {
    const rig = new Rig()
    rig.trainer.connectBehavior = 'hangs'
    await rig.pair()
    expect(rig.sensors.stateOf('trainer')).toBe('Connecting')
    await rig.advance(11.5)
    expect(rig.sensors.stateOf('trainer')).toBe('Connecting')
    await rig.advance(1)
    expect(rig.sensors.stateOf('trainer')).toBe(timedOut)
    expect(rig.trainer.operations).toContain('disconnect')
    // The hint outlives the retry that follows 3 s later.
    await rig.advance(3)
    expect(rig.trainer.connectAttempts).toBe(2)
    expect(rig.sensors.stateOf('trainer')).toBe(timedOut)
    rig.trainer.bringIntoRange()
    await rig.settle()
    expect(rig.sensors.stateOf('trainer')).toBe('Connected')
  })

  it('during a ride a connect that timed out is kept pending rather than cancelled', async () => {
    const rig = new Rig()
    rig.trainer.connectBehavior = 'hangs'
    await rig.pair('trainer')
    rig.sensors.beginRide()
    await rig.advance(13)
    expect(rig.sensors.stateOf('trainer')).toBe(timedOut)
    expect(rig.trainer.operations).not.toContain('disconnect')
    rig.trainer.bringIntoRange()
    await rig.settle()
    expect(rig.sensors.stateOf('trainer')).toBe('Connected')
    expect(rig.trainer.connectAttempts).toBe(1)
  })

  it('a setup that never finishes is dropped after the setup timeout and tried again', async () => {
    const rig = new Rig()
    const never = new Promise<never>(() => undefined)
    const characteristic = rig.trainer.characteristic(0x2ad2)
    if (characteristic === undefined) throw new Error('no bike data characteristic')
    const original = characteristic.startNotifications.bind(characteristic)
    let hung = true
    characteristic.startNotifications = () => (hung ? never : original())
    await rig.pair()
    expect(rig.sensors.stateOf('trainer')).toBe('Connecting')
    await rig.advance(setupTimeoutSeconds + 0.5)
    expect(rig.trainer.linkUp).toBe(false)
    hung = false
    await rig.advance(3.5)
    expect(rig.sensors.stateOf('trainer')).toBe('Connected')
  })

  it('a measurement that cannot be turned on drops the link and searches again; machine status is optional', async () => {
    const rig = new Rig()
    const status = rig.trainer.characteristic(0x2ada)
    if (status === undefined) throw new Error('no status characteristic')
    status.startNotifications = async () => {
      throw Object.assign(new Error('not supported'), { name: 'NotSupportedError' })
    }
    await rig.pair()
    // Status failing is fine: the trainer is up.
    expect(rig.sensors.stateOf('trainer')).toBe('Connected')
    const bike = rig.trainer.characteristic(0x2ad2)
    if (bike === undefined) throw new Error('no bike data characteristic')
    bike.startNotifications = async () => {
      throw Object.assign(new Error('not supported'), { name: 'NotSupportedError' })
    }
    rig.trainer.dropout()
    await rig.advance(4)
    expect(rig.trainer.connectAttempts).toBeGreaterThanOrEqual(2)
    expect(rig.sensors.trainerConnected).toBe(false)
  })

  it('during a ride a measurement that cannot be turned on does not spin: one attempt per 3 s search', async () => {
    const rig = new Rig()
    await rig.pair()
    rig.sensors.beginRide()
    const bike = rig.trainer.characteristic(0x2ad2)
    if (bike === undefined) throw new Error('no bike data characteristic')
    bike.startNotifications = async () => {
      throw Object.assign(new Error('not supported'), { name: 'NotSupportedError' })
    }
    rig.trainer.dropout()
    await rig.settle()
    // The immediate re-arm fails its setup; the next try waits for the search.
    expect(rig.trainer.connectAttempts).toBe(2)
    await rig.advance(2.5)
    expect(rig.trainer.connectAttempts).toBe(2)
    await rig.advance(7)
    // The searches at 3, 6 and 9 s.
    expect(rig.trainer.connectAttempts).toBe(2 + 3)
    expect(rig.sensors.trainerConnected).toBe(false)
  })

  it('Bluetooth going off drops everything and says so; coming back reconnects', async () => {
    const rig = new Rig()
    await rig.pair('trainer')
    await rig.pair('heartRate')
    rig.fake.setAvailable(false)
    await rig.settle()
    expect(rig.sensors.status).toBe('Bluetooth off')
    expect(rig.sensors.bluetoothProblem).toBe('Bluetooth off')
    expect(rig.sensors.stateOf('trainer')).toBe('Bluetooth off')
    expect(rig.sensors.trainerConnected).toBe(false)
    expect(rig.sensors.readings).toStrictEqual({})
    await rig.advance(10)
    expect(rig.trainer.connectAttempts).toBe(1)
    rig.fake.setAvailable(true)
    await rig.settle()
    expect(rig.sensors.trainerConnected).toBe(true)
    expect(rig.sensors.stateOf('heartRate')).toBe('Connected')
    expect(rig.sensors.bluetoothProblem).toBeUndefined()
  })
})

describe('releasing, forgetting and the next visit', () => {
  it('disconnectAll releases every device and nothing reconnects until the rider looks again', async () => {
    const rig = new Rig()
    await rig.pair('trainer')
    await rig.pair('heartRate')
    rig.sensors.beginRide()
    rig.sensors.setTarget(150, () => undefined)
    await rig.advance(0.5)
    rig.sensors.disconnectAll()
    await rig.settle()
    expect(rig.sensors.holdsForRide).toBe(false)
    expect(rig.trainer.linkUp).toBe(false)
    expect(rig.strap.linkUp).toBe(false)
    expect(rig.sensors.trainerConnected).toBe(false)
    expect(rig.sensors.stateOf('trainer')).toBe('Disconnected')
    expect(rig.controlEvents).toContain('controlLost')
    await rig.advance(10)
    expect(rig.trainer.connectAttempts).toBe(1)
    // Values from a released device are not read.
    rig.trainer.emitMeasurement()
    expect(rig.sensors.readings.power).toBeUndefined()
    await rig.sensors.reconnectRemembered()
    await rig.settle()
    expect(rig.sensors.trainerConnected).toBe(true)
    expect(rig.sensors.stateOf('heartRate')).toBe('Connected')
  })

  it('endRide stops control but keeps the connections', async () => {
    const rig = new Rig()
    await rig.pair()
    rig.sensors.beginRide()
    rig.sensors.endRide()
    expect(rig.sensors.holdsForRide).toBe(false)
    expect(rig.sensors.trainerConnected).toBe(true)
  })

  it('unpairing the trainer disconnects it, takes back the permission and forgets what it supported', async () => {
    const rig = new Rig()
    await rig.pair()
    await rig.sensors.unpair('trainer')
    expect(rig.trainer.linkUp).toBe(false)
    expect(rig.trainer.permitted).toBe(false)
    expect([...rig.storage.values.keys()]).toStrictEqual([])
    expect(rig.sensors.capabilities).toStrictEqual({})
    expect(rig.sensors.pairedId('trainer')).toBeUndefined()
    expect(rig.sensors.stateOf('trainer')).toBe('Disconnected')
    await rig.advance(10)
    expect(rig.trainer.connectAttempts).toBe(1)
  })

  it('reconnects on the next visit without the chooser where getDevices exists, with the trainer\'s capabilities at once', async () => {
    const rig = new Rig()
    await rig.pair('trainer')
    await rig.pair('heartRate')
    rig.sensors.disconnectAll()
    await rig.settle()
    const visit = rig.makeSensors()
    expect(visit.canReconnectWithoutPicker).toBe(true)
    const done = visit.restore()
    await done
    // Known before the trainer has answered again.
    expect(visit.capabilities.range).toStrictEqual({ minimum: 30, maximum: 600, increment: 1 })
    expect(visit.pairedName('trainer')).toBe('Scripted trainer')
    await rig.settle()
    expect(visit.stateOf('trainer')).toBe('Connected')
    expect(visit.stateOf('heartRate')).toBe('Connected')
    expect(visit.needsPicker('trainer')).toBe(false)
    expect(rig.fake.requests).toHaveLength(2)
  })

  it('without getDevices the rider picks again: the pairing is remembered but nothing connects', async () => {
    const rig = new Rig({}, { getDevices: false })
    await rig.pair()
    rig.sensors.disconnectAll()
    await rig.settle()
    const visit = rig.makeSensors()
    expect(visit.canReconnectWithoutPicker).toBe(false)
    await visit.restore()
    await rig.settle()
    expect(visit.pairedName('trainer')).toBe('Scripted trainer')
    expect(visit.needsPicker('trainer')).toBe(true)
    expect(visit.stateOf('trainer')).toBe('Disconnected')
    expect(visit.trainerConnected).toBe(false)
    // Picking it again connects, and the remembered capabilities were kept.
    expect(await visit.pair('trainer')).toMatchObject({ kind: 'paired', id: 'fake-trainer' })
    await rig.settle()
    expect(visit.trainerConnected).toBe(true)
  })

  it('ignores a corrupt remembered capability and reads the trainer again', async () => {
    const rig = new Rig()
    rig.storage.values.set('sensor.trainer', 'fake-trainer')
    rig.storage.values.set('trainerCapabilities.fake-trainer', '{"range":{"minimum":900,"maximum":10,"increment":0}}')
    rig.trainer.grant(sensorServices)
    const visit = rig.makeSensors()
    await visit.restore()
    expect(visit.capabilities).toStrictEqual({})
    await rig.settle()
    expect(visit.capabilities.range).toStrictEqual({ minimum: 30, maximum: 600, increment: 1 })
  })
})

// Intent: a Zwift controller pairs where the trainer does and shifts the virtual gear once per
// press (the approved plan's piece 3). Frames are in zwiftController.test.ts; these run the adapter.
describe('a Zwift controller as a shifter', () => {
  async function ride(options: FakeZwiftControllerOptions = {}) {
    const rig = new Rig()
    const controller = rig.fake.addZwiftController(options)
    const presses: number[] = []
    rig.sensors.shiftPresses.subscribe((delta) => presses.push(delta))
    const result = await rig.pair('shifter')
    await rig.settle()
    return { rig, controller, presses, result }
  }

  it('asks the chooser for either Zwift service, and lets the page read the firmware', async () => {
    const { rig } = await ride()
    const [request] = rig.fake.requests
    expect(request?.filters).toStrictEqual([
      { services: ['0000fc82-0000-1000-8000-00805f9b34fb'] },
      { services: ['00000001-19ca-4651-86e5-fa29dcdd09d1'] },
    ])
    expect(request?.optionalServices).toContain('0000180a-0000-1000-8000-00805f9b34fb')
  })

  it('does not offer a controller in the trainer chooser, or a trainer in the shifter chooser', async () => {
    const rig = new Rig()
    rig.fake.addZwiftController()
    rig.fake.devices.splice(0, 1)
    expect(await rig.pair('trainer')).toStrictEqual({ kind: 'cancelled' })
    const bare = new Rig()
    expect(await bare.pair('shifter')).toStrictEqual({ kind: 'cancelled' })
  })

  it.each(['click', 'play', 'ride'] as const)('sends RideOn and then shifts once per press of a %s', async (kind) => {
    const { rig, controller, presses, result } = await ride({ kind, firmware: '1.1.0' })
    expect(result).toMatchObject({ kind: 'paired' })
    expect(controller.handshaken).toBe(true)
    expect(rig.sensors.isConnected('shifter')).toBe(true)
    expect(rig.sensors.stateOf('shifter')).toBe('Connected')
    controller.press('harder')
    controller.release()
    controller.press('easier')
    controller.release()
    expect(presses).toStrictEqual([1, -1])
  })

  it('works on the older controllers that offer the vendor service', async () => {
    const { controller, presses } = await ride({ customService: true })
    controller.press('harder')
    expect(presses).toStrictEqual([1])
  })

  it('sends no presses before the handshake and none after it is forgotten', async () => {
    const { rig, controller, presses } = await ride()
    await rig.sensors.unpair('shifter')
    controller.press('harder')
    expect(presses).toStrictEqual([])
  })

  it('says firmware 1.3 or newer needs the Zwift app, and 1.2 does not', async () => {
    const newer = await ride({ firmware: '1.3.1' })
    expect(newer.rig.sensors.shifterFirmware).toBe('1.3.1')
    expect(newer.rig.sensors.shifterNote).toBe('Needs the Zwift app to connect it about once a day')
    const older = await ride({ firmware: '1.2.0' })
    expect(older.rig.sensors.shifterNote).toBeUndefined()
  })

  it('says why a locked controller is not connected, without ending the ride or retrying in a loop', async () => {
    const { rig, controller } = await ride({ firmware: '1.3.0', locked: true })
    expect(rig.sensors.isConnected('shifter')).toBe(false)
    expect(rig.sensors.stateOf('shifter')).toBe('Disconnected · Needs the Zwift app to connect it about once a day')
    expect(controller.connectAttempts).toBe(1)
  })

  it('keeps the trainer connected when the controller is lost, and shifts again after it reconnects', async () => {
    const rig = new Rig()
    const controller = rig.fake.addZwiftController()
    const presses: number[] = []
    rig.sensors.shiftPresses.subscribe((delta) => presses.push(delta))
    await rig.pair('trainer')
    await rig.pair('shifter')
    await rig.settle()
    controller.dropout()
    await rig.settle()
    expect(rig.sensors.trainerConnected).toBe(true)
    expect(rig.sensors.isConnected('shifter')).toBe(false)
    await rig.advance(4)
    expect(rig.sensors.isConnected('shifter')).toBe(true)
    controller.press('harder')
    expect(presses).toStrictEqual([1])
  })
})
