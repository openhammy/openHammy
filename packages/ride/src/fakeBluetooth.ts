// A fake `navigator.bluetooth` for tests and for the browser: Vitest hands it to the adapter, and a
// Playwright run installs it in the page before the app starts (`installFakeBluetooth`). It stands
// where the radio stands. A trainer on it answers the control point through the scripted
// `SimulatedFtmsTrainer` (coast sends 0 W, stall 30 W, pedal 180 W; the control request can be
// refused, refused three times and then granted, or answered late; a target can fail; a release can
// be refused), a strap sends 140 bpm and a cadence sensor 86 rpm. It invents no outcome: what a
// trainer answers is what its script says, never evidence of physical resistance.
//
// It behaves like the browser where the adapter depends on it: a service the chooser did not
// grant is a `SecurityError`, a call on a dropped link is a `NetworkError`, a write to the control
// point needs its indications turned on first, and a connect to a device that is not there fails or
// hangs until it is dropped. Operations settle in microtasks, so a test needs no real time; the
// trainer's response delays and the notification stream use the injected `Schedule`.
//
// With `bluefy` it answers as Bluefy on iPhone instead of Chrome where the two differ: a service named
// by anything but its full 128-bit UUID string is refused with a bare `2`, not an `Error`, and a
// characteristic reports its UUID as four uppercase hex digits (`2AD2`).

import {
  type BluetoothDeviceLike,
  type BluetoothLike,
  type GattCharacteristic,
  type GattProperties,
  type GattServer,
  type GattService,
  type GattValueEvent,
  type RequestDeviceOptions,
  fullUuid,
} from './webBluetooth'
import { bluetoothCharacteristics, bluetoothServices } from './sensors'
import type { Schedule } from './sensors'
import { zwiftCharacteristicUuids, zwiftServiceUuids } from './zwiftController'
import {
  type PedalMode,
  SimulatedFtmsTrainer,
  type SimulatedTrainerScript,
} from './simulatedTrainer'

/** Vendor services by the number the fake keeps them under, which no 16-bit number can be (above 0xffff). */
const customZwiftService = 0x10001
const vendorServiceNumbers: Readonly<Record<string, number>> = { [zwiftServiceUuids[1]]: customZwiftService }
const vendorCharacteristics = { asynchronous: 0x10002, handshakeWrite: 0x10003, handshakeIndication: 0x10004 } as const

const fullUuidPattern = /^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/iu

/**
 * The 16-bit number of a service the page named, or what the browser throws. Chrome takes a number
 * or a lowercase full UUID string (or a name such as `heart_rate`, which the fake does not know) and
 * throws a `TypeError` for anything else; Bluefy takes only a full UUID string. Bluefy's refusal is seen on `requestDevice`; `getPrimaryService` is held to the
 * same form, so a test fails if the adapter ever relies on Bluefy taking a number there.
 */
function serviceNumber(service: string | number, bluefy: boolean, method: string): number {
  if (typeof service === 'number') {
    if (bluefy) throw 2
    return service
  }
  const vendor = vendorServiceNumbers[service]
  if (vendor !== undefined) return vendor
  const match = fullUuidPattern.exec(service)
  if (match?.[1] !== undefined && (bluefy || service === service.toLowerCase())) return Number.parseInt(match[1], 16)
  if (bluefy) throw 2
  throw new TypeError(`Failed to execute '${method}': Invalid Service name: '${service}'.`)
}

/** A browser's `DOMException` of this name (the adapter reads only the name). */
function domError(name: string, message: string): Error {
  if (typeof DOMException === 'function') return new DOMException(message, name)
  const error = new Error(message)
  error.name = name
  return error
}

function dataView(bytes: readonly number[]): DataView {
  return new DataView(Uint8Array.from(bytes).buffer)
}

const hostSchedule: Schedule = (seconds, action) => {
  globalThis.setTimeout(action, seconds * 1000)
}

// MARK: Characteristics

type ValueListener = (event: GattValueEvent) => void

export class FakeCharacteristic implements GattCharacteristic {
  readonly properties: GattProperties
  value: DataView | null = null
  /** Notifications or indications are on. */
  notifying = false
  private readonly listeners = new Set<ValueListener>()
  private readonly device: FakeDevice
  private readonly onRead: (() => readonly number[]) | undefined
  private readonly onWrite: ((bytes: number[]) => void) | undefined
  private readonly short: number
  /** The 128-bit UUID of a vendor characteristic, which has no 16-bit number. */
  private readonly vendorUuid: string | undefined

  constructor(
    device: FakeDevice,
    short: number,
    properties: Partial<GattProperties>,
    handlers: { read?: () => readonly number[]; write?: (bytes: number[]) => void } = {},
    vendorUuid?: string,
  ) {
    this.device = device
    this.short = short
    this.vendorUuid = vendorUuid
    this.properties = { notify: false, indicate: false, read: false, write: false, ...properties }
    this.onRead = handlers.read
    this.onWrite = handlers.write
  }

  get uuid(): string {
    if (this.vendorUuid !== undefined) return this.vendorUuid
    return this.device.bluefy ? this.short.toString(16).toUpperCase().padStart(4, '0') : fullUuid(this.short)
  }

  async readValue(): Promise<DataView> {
    this.device.requireLink()
    if (!this.properties.read || this.onRead === undefined) throw domError('NotSupportedError', 'GATT operation not permitted.')
    this.device.log(`read ${this.short.toString(16)}`)
    this.value = dataView(this.onRead())
    this.emitEvent()
    return this.value
  }

  async startNotifications(): Promise<this> {
    this.device.requireLink()
    if (!this.properties.notify && !this.properties.indicate) {
      throw domError('NotSupportedError', 'GATT Error: Not supported.')
    }
    this.device.log(`notify ${this.short.toString(16)}`)
    if (this.short === bluetoothCharacteristics.controlPoint && this.device.failControlPointNotifications) {
      throw domError('NetworkError', 'GATT Error: Request not supported.')
    }
    this.notifying = true
    this.device.notificationsStarted(this.short)
    return this
  }

  async writeValueWithResponse(value: Uint8Array): Promise<void> {
    this.device.requireLink()
    if (!this.properties.write || this.onWrite === undefined) throw domError('NotSupportedError', 'GATT operation not permitted.')
    // A control point write is refused until its indications are on (an improperly configured descriptor).
    if (this.properties.indicate && !this.notifying) {
      throw domError('NetworkError', 'GATT Error: Client Characteristic Configuration descriptor improperly configured.')
    }
    const bytes = Array.from(value)
    this.device.log(`write ${this.short.toString(16)} with response`)
    if (this.device.failWrites > 0) {
      this.device.failWrites -= 1
      throw domError('NetworkError', 'GATT Error: Unlikely error.')
    }
    this.onWrite(bytes)
  }

  async writeValueWithoutResponse(value: Uint8Array): Promise<void> {
    this.device.requireLink()
    if (!this.properties.write || this.onWrite === undefined) throw domError('NotSupportedError', 'GATT operation not permitted.')
    this.device.log(`write ${this.short.toString(16)} without response`)
    this.onWrite(Array.from(value))
  }

  addEventListener(_type: 'characteristicvaluechanged', listener: ValueListener): void {
    this.listeners.add(listener)
  }

  removeEventListener(_type: 'characteristicvaluechanged', listener: ValueListener): void {
    this.listeners.delete(listener)
  }

  /** Sends `bytes` to whoever listens, if notifications are on and the link is up. */
  notify(bytes: readonly number[]): boolean {
    if (!this.notifying || !this.device.linkUp) return false
    this.value = dataView(bytes)
    this.emitEvent()
    return true
  }

  private emitEvent(): void {
    for (const listener of [...this.listeners]) listener({ target: this })
  }

  /** The link dropped: notifications are off until the client turns them on again. */
  linkLost(): void {
    this.notifying = false
  }
}

class FakeService implements GattService {
  readonly characteristics: FakeCharacteristic[]
  private readonly device: FakeDevice

  constructor(device: FakeDevice, characteristics: FakeCharacteristic[]) {
    this.device = device
    this.characteristics = characteristics
  }

  async getCharacteristics(): Promise<GattCharacteristic[]> {
    this.device.requireLink()
    if (this.characteristics.length === 0) throw domError('NotFoundError', 'No Characteristics found in service.')
    return [...this.characteristics]
  }
}

class FakeGatt implements GattServer {
  private readonly device: FakeDevice

  constructor(device: FakeDevice) {
    this.device = device
  }

  get connected(): boolean {
    return this.device.linkUp
  }

  async connect(): Promise<this> {
    await this.device.connectGatt()
    return this
  }

  disconnect(): void {
    this.device.disconnectGatt()
  }

  async getPrimaryService(service: string): Promise<GattService> {
    this.device.requireLink()
    return this.device.service(serviceNumber(service, this.device.bluefy, 'BluetoothRemoteGATTServer.getPrimaryService'))
  }
}

// MARK: Devices

export interface FakeDeviceOptions {
  /** The name in the chooser. */
  name?: string
  /** The id the browser gives the permitted device; stable across visits. */
  id?: string
  /** How long a connect takes, on the injected schedule; a connect settles at once when this is 0 (the default). */
  connectSeconds?: number
}

/** What a connect to the device does. */
export type ConnectBehavior =
  /** Succeeds. */
  | 'connects'
  /** Never answers until the device is dropped (`AbortError`) or comes into range. */
  | 'hangs'
  /** Fails at once, as a device that is not there. */
  | 'fails'

/**
 * A device in the room: a `BluetoothDevice` once the rider has picked it. It is the base of the
 * trainer, the strap and the cadence sensor.
 */
export abstract class FakeDevice implements BluetoothDeviceLike {
  readonly id: string
  readonly name: string
  readonly gatt: GattServer = new FakeGatt(this)
  /** The services the device advertises, which the chooser's filter is matched against. */
  abstract readonly advertises: readonly number[]
  /** What the next connects do; `hangs` waits for `bringIntoRange`. */
  connectBehavior: ConnectBehavior = 'connects'
  /** Every GATT operation the client made, in order, for assertions. */
  readonly operations: string[] = []
  connectAttempts = 0
  disconnectCount = 0
  /** Make the next control point notification request fail. */
  failControlPointNotifications = false
  /** Make this many writes fail, as the link dropping mid-write does. */
  failWrites = 0
  /** Answers as a device seen through Bluefy (`FakeBluetoothOptions.bluefy`). */
  bluefy = false

  protected readonly services = new Map<number, FakeService>()
  protected readonly characteristics = new Map<number, FakeCharacteristic>()
  protected readonly schedule: Schedule
  private up = false
  private pending: { resolve: () => void; reject: (error: Error) => void }[] = []
  private readonly listeners = new Set<(event: unknown) => void>()
  private granted = new Set<number>()
  /** Counts connections, so a response from an earlier link is never delivered on a later one. */
  protected epoch = 0
  private forgotten = false
  private readonly connectSeconds: number

  protected constructor(options: FakeDeviceOptions, defaults: { id: string; name: string }, schedule: Schedule) {
    this.id = options.id ?? defaults.id
    this.name = options.name ?? defaults.name
    this.connectSeconds = options.connectSeconds ?? 0
    this.schedule = schedule
  }

  get linkUp(): boolean {
    return this.up
  }
  /** The chooser let this page use the device. */
  get permitted(): boolean {
    return this.granted.size > 0 && !this.forgotten
  }

  log(operation: string): void {
    this.operations.push(operation)
  }

  requireLink(): void {
    if (!this.up) throw domError('NetworkError', 'GATT Server is disconnected. Cannot perform GATT operations.')
  }

  service(uuid: number): FakeService {
    if (!this.granted.has(uuid)) {
      throw domError('SecurityError', 'Origin is not allowed to access the service. Tip: Add the service UUID to \'optionalServices\' in requestDevice() options.')
    }
    const service = this.services.get(uuid)
    if (service === undefined) throw domError('NotFoundError', 'No Services matching UUID found in Device.')
    return service
  }

  /** The chooser picked the device: these services may be read (`requestDevice`'s filters and optional services). */
  grant(services: readonly number[]): void {
    this.granted = new Set(services)
    this.forgotten = false
  }

  addEventListener(_type: 'gattserverdisconnected', listener: (event: unknown) => void): void {
    this.listeners.add(listener)
  }

  removeEventListener(_type: 'gattserverdisconnected', listener: (event: unknown) => void): void {
    this.listeners.delete(listener)
  }

  async forget(): Promise<void> {
    this.forgotten = true
    this.disconnectGatt()
  }

  // MARK: The link

  /** `gatt.connect()`. */
  connectGatt(): Promise<void> {
    this.connectAttempts += 1
    this.log('connect')
    if (this.up) return Promise.resolve()
    switch (this.connectBehavior) {
      case 'connects': {
        if (this.connectSeconds <= 0) {
          this.up = true
          this.epoch += 1
          return Promise.resolve()
        }
        return new Promise<void>((resolve, reject) => {
          const waiting = { resolve, reject }
          this.pending.push(waiting)
          this.schedule(this.connectSeconds, () => {
            // Dropped, or brought into range, while it was connecting: already settled.
            if (!this.pending.includes(waiting)) return
            this.pending = this.pending.filter((candidate) => candidate !== waiting)
            this.up = true
            this.epoch += 1
            resolve()
          })
        })
      }
      case 'fails':
        return Promise.reject(domError('NetworkError', 'Connection attempt failed.'))
      case 'hangs':
        return new Promise<void>((resolve, reject) => this.pending.push({ resolve, reject }))
    }
  }

  /** `gatt.disconnect()`: a connect still pending is aborted, a live link is dropped. */
  disconnectGatt(): void {
    this.log('disconnect')
    const pending = this.pending
    this.pending = []
    for (const waiting of pending) waiting.reject(domError('AbortError', 'connect() was aborted by disconnect().'))
    if (this.up) this.dropLink()
  }

  /** The link is lost without the client asking: the trainer went to sleep, the rider left the room. */
  dropout(): void {
    if (this.up) this.dropLink()
  }

  /** A device that hung or failed to connect is in range now: a pending connect completes. */
  bringIntoRange(): void {
    this.connectBehavior = 'connects'
    const pending = this.pending
    this.pending = []
    if (pending.length > 0) {
      this.up = true
      this.epoch += 1
    }
    for (const waiting of pending) waiting.resolve()
  }

  private dropLink(): void {
    this.up = false
    this.disconnectCount += 1
    this.epoch += 1
    for (const characteristic of this.characteristics.values()) characteristic.linkLost()
    this.linkDropped()
    // The browser tells the page in a later task, not inside the call that dropped the link.
    queueMicrotask(() => {
      for (const listener of [...this.listeners]) listener({ target: this })
    })
  }

  /** Subclasses stop streaming and clear per-connection state. */
  protected linkDropped(): void {}

  /** A characteristic of the device by its 16-bit number, to script a failure on it. */
  characteristic(uuid: number): FakeCharacteristic | undefined {
    return this.characteristics.get(uuid)
  }

  /** The client turned notifications on for `uuid`. */
  notificationsStarted(_uuid: number): void {}

  protected addCharacteristic(
    service: number,
    short: number,
    properties: Partial<GattProperties>,
    handlers: { read?: () => readonly number[]; write?: (bytes: number[]) => void } = {},
    vendorUuid?: string,
  ): FakeCharacteristic {
    const characteristic = new FakeCharacteristic(this, short, properties, handlers, vendorUuid)
    this.characteristics.set(short, characteristic)
    const existing = this.services.get(service)
    if (existing === undefined) this.services.set(service, new FakeService(this, [characteristic]))
    else existing.characteristics.push(characteristic)
    return characteristic
  }

  // MARK: Streaming

  private streaming: { every: number; token: number } | undefined
  private streamToken = 0

  /** Sends this device's measurement every `everySeconds` (on the injected schedule) while it is connected and subscribed. */
  startStreaming(everySeconds = 0.25): void {
    this.streamToken += 1
    const token = this.streamToken
    this.streaming = { every: everySeconds, token }
    const tick = (): void => {
      if (this.streaming?.token !== token) return
      this.emitMeasurement(everySeconds)
      this.schedule(everySeconds, tick)
    }
    this.schedule(everySeconds, tick)
  }

  stopStreaming(): void {
    this.streaming = undefined
  }

  /** One measurement notification now (and the time it stands for, in seconds, for counters). */
  abstract emitMeasurement(elapsedSeconds?: number): void
}

/** A bit set for Fitness Machine Feature's target settings: resistance (2), power (3), simulation (13). */
const targetSettings = (resistance: boolean, power: boolean, simulation: boolean): number =>
  (resistance ? 1 << 2 : 0) | (power ? 1 << 3 : 0) | (simulation ? 1 << 13 : 0)

export interface FakeTrainerOptions extends FakeDeviceOptions {
  /** The script of the trainer's answers; see `SimulatedTrainerScript`. */
  script?: SimulatedTrainerScript
  /** Offers Fitness Machine with target power (the default) or only reads power. */
  controllable?: boolean
  /** Also offers Indoor Bike Simulation (default) and Target Resistance Level. */
  simulation?: boolean
  resistance?: boolean
  /** Adds the Cycling Power service. With `fitnessMachine: false` it is a power-meter-only trainer. */
  cyclingPower?: boolean
  fitnessMachine?: boolean
  /** The 8 bytes of Fitness Machine Feature; overrides the flags above. */
  featureBytes?: readonly number[]
  /** Supported Power Range: 30 to 600 W in 1 W steps by default. */
  powerRangeBytes?: readonly number[]
  resistanceRangeBytes?: readonly number[]
  /** Never answer a control point write (the 5 s timeout fails it). */
  unresponsive?: boolean
}

/** A trainer scripted by `SimulatedFtmsTrainer`. */
export class FakeTrainer extends FakeDevice {
  readonly advertises: readonly number[]
  /** The control point bytes written, in order. */
  readonly writes: number[][] = []
  /** The scripted trainer under it. */
  readonly simulated: SimulatedFtmsTrainer
  /** What the trainer answers; change a field to change the answer from the next write on. */
  readonly script: SimulatedTrainerScript
  unresponsive: boolean
  /** The speed and cadence its Indoor Bike Data reports; unset, the packets carry power only, as the ported trainer's do. */
  motion: { speedKmh: number; cadenceRpm: number } | undefined
  private readonly bikeData: FakeCharacteristic | undefined
  private readonly powerMeter: FakeCharacteristic | undefined
  private readonly controlPoint: FakeCharacteristic | undefined
  private readonly status: FakeCharacteristic | undefined

  constructor(options: FakeTrainerOptions = {}, schedule: Schedule = hostSchedule) {
    super(options, { id: 'fake-trainer', name: 'Scripted trainer' }, schedule)
    this.unresponsive = options.unresponsive ?? false
    this.script = options.script ?? {}
    const fitnessMachine = options.fitnessMachine ?? true
    const controllable = options.controllable ?? true
    this.advertises = [...(fitnessMachine ? [bluetoothServices.fitnessMachine] : []), ...(options.cyclingPower === true ? [bluetoothServices.cyclingPower] : [])]
    this.simulated = new SimulatedFtmsTrainer({
      schedule,
      // A response comes in only on the link it was asked on.
      isCurrent: (epoch) => epoch === this.epoch && this.linkUp,
      respond: (bytes) => {
        this.controlPoint?.notify(bytes)
      },
      script: this.script,
    })
    if (fitnessMachine) {
      const targets = targetSettings(options.resistance ?? true, controllable, options.simulation ?? true)
      const feature = options.featureBytes ?? [0x87, 0x44, 0, 0, targets & 0xff, (targets >> 8) & 0xff, 0, 0]
      this.bikeData = this.addCharacteristic(bluetoothServices.fitnessMachine, bluetoothCharacteristics.indoorBikeData, { notify: true })
      this.addCharacteristic(bluetoothServices.fitnessMachine, bluetoothCharacteristics.fitnessMachineFeature, { read: true }, { read: () => feature })
      this.addCharacteristic(
        bluetoothServices.fitnessMachine,
        bluetoothCharacteristics.supportedPowerRange,
        { read: true },
        { read: () => options.powerRangeBytes ?? [30, 0, 88, 2, 1, 0] },
      )
      if (options.resistance ?? true) {
        this.addCharacteristic(
          bluetoothServices.fitnessMachine,
          bluetoothCharacteristics.supportedResistanceLevelRange,
          { read: true },
          { read: () => options.resistanceRangeBytes ?? [0, 0, 0xe8, 3, 10, 0] },
        )
      }
      this.status = this.addCharacteristic(bluetoothServices.fitnessMachine, bluetoothCharacteristics.fitnessMachineStatus, { notify: true })
      if (controllable) {
        this.controlPoint = this.addCharacteristic(
          bluetoothServices.fitnessMachine,
          bluetoothCharacteristics.controlPoint,
          { write: true, indicate: true },
          { write: (bytes) => this.controlPointWritten(bytes) },
        )
      }
    }
    if (options.cyclingPower === true) {
      this.powerMeter = this.addCharacteristic(bluetoothServices.cyclingPower, bluetoothCharacteristics.cyclingPowerMeasurement, { notify: true })
    }
  }

  private controlPointWritten(bytes: number[]): void {
    this.writes.push(bytes)
    if (this.unresponsive) return
    this.simulated.write(bytes, this.epoch)
  }

  /** What the rider does: coast (0 W), stall (30 W) or pedal (180 W). */
  get mode(): PedalMode {
    return this.simulated.mode
  }
  set mode(mode: PedalMode) {
    this.simulated.mode = mode
  }

  get watts(): number {
    return this.simulated.watts
  }

  /** The target watts of every Set Target Power written, in order. */
  get targetWrites(): number[] {
    return this.writes.filter((bytes) => bytes[0] === 0x05).map((bytes) => (bytes[1] as number) | ((bytes[2] as number) << 8))
  }

  /** The trainer's Fitness Machine Status: Control Permission Lost, as when another app takes over. */
  loseControl(): void {
    this.status?.notify([0xff])
  }

  /** Indoor Bike Data with speed (0.01 km/h), cadence (0.5 rpm) and power, once `motion` is set; power only before. */
  private bikeDataPacket(): number[] {
    if (this.motion === undefined) return this.simulated.powerPacket()
    const speed = Math.round(this.motion.speedKmh * 100)
    const cadence = Math.round(this.motion.cadenceRpm * 2)
    const watts = this.simulated.watts
    return [0x44, 0, speed & 0xff, speed >> 8, cadence & 0xff, cadence >> 8, watts & 0xff, watts >> 8]
  }

  /** An Indoor Bike Data packet of the scripted power (and a Cycling Power one, where it offers that). */
  emitMeasurement(): void {
    this.bikeData?.notify(this.bikeDataPacket())
    const watts = this.simulated.watts
    this.powerMeter?.notify([0, 0, watts & 0xff, watts >> 8])
  }
}

export interface FakeStrapOptions extends FakeDeviceOptions {
  bpm?: number
}

/** A heart rate strap: 140 bpm, or no contact. */
export class FakeHeartRateStrap extends FakeDevice {
  readonly advertises: readonly number[] = [bluetoothServices.heartRate]
  bpm: number
  /** The strap is not touching skin: it reports no valid reading. */
  noContact = false
  private readonly measurement: FakeCharacteristic

  constructor(options: FakeStrapOptions = {}, schedule: Schedule = hostSchedule) {
    super(options, { id: 'fake-strap', name: 'Scripted strap' }, schedule)
    this.bpm = options.bpm ?? 140
    this.measurement = this.addCharacteristic(bluetoothServices.heartRate, bluetoothCharacteristics.heartRateMeasurement, { notify: true })
  }

  emitMeasurement(): void {
    // Flags 4: contact supported, not detected.
    this.measurement.notify(this.noContact ? [4, 0] : [0, this.bpm])
  }

  /** A packet as the strap would not send it, such as one with reserved flags. */
  emitRaw(bytes: readonly number[]): void {
    this.measurement.notify(bytes)
  }
}

export interface FakeCadenceSensorOptions extends FakeDeviceOptions {
  rpm?: number
}

/** A cadence sensor: Cycling Speed and Cadence crank counters at 86 rpm. */
export class FakeCadenceSensor extends FakeDevice {
  readonly advertises: readonly number[] = [bluetoothServices.cyclingSpeedAndCadence]
  rpm: number
  private readonly measurement: FakeCharacteristic
  private revolutions = 0
  private turned = 0
  private lastEvent = 0

  constructor(options: FakeCadenceSensorOptions = {}, schedule: Schedule = hostSchedule) {
    super(options, { id: 'fake-cadence', name: 'Scripted cadence sensor' }, schedule)
    this.rpm = options.rpm ?? 86
    this.measurement = this.addCharacteristic(bluetoothServices.cyclingSpeedAndCadence, bluetoothCharacteristics.cscMeasurement, { notify: true })
  }

  /** A crank packet after `elapsedSeconds` more of pedalling; the event time stands at the last whole revolution. */
  emitMeasurement(elapsedSeconds = 1): void {
    this.turned += (this.rpm / 60) * elapsedSeconds
    const whole = Math.floor(this.turned)
    if (whole > this.revolutions) {
      this.revolutions = whole
      this.lastEvent = Math.round((whole * 60 * 1024) / this.rpm) & 0xffff
    }
    const count = this.revolutions & 0xffff
    this.measurement.notify([2, count & 0xff, count >> 8, this.lastEvent & 0xff, this.lastEvent >> 8])
  }
}

export type FakeControllerKind = 'click' | 'play' | 'ride'
/** The shift buttons: the Click's minus and plus, the left and right hood. */
export type FakeShiftButton = 'easier' | 'harder'

export interface FakeZwiftControllerOptions extends FakeDeviceOptions {
  kind?: FakeControllerKind
  /** The Firmware Revision String; absent, the controller has no Device Information. */
  firmware?: string
  /** Firmware that hides its Zwift service until the Zwift app has unlocked it. */
  locked?: boolean
  /** Offers the vendor's own service (older controllers) instead of 0xFC82. */
  customService?: boolean
  /** How many times a message repeats while a button is held, as the controllers do. */
  repeats?: number
}

/** A protocol buffer varint, for a button map. */
function varintBytes(value: number): number[] {
  const bytes: number[] = []
  let rest = value
  while (rest >= 0x80) {
    bytes.push((rest % 0x80) | 0x80)
    rest = Math.floor(rest / 0x80)
  }
  bytes.push(rest)
  return bytes
}

/**
 * A Zwift Click, Play or Ride. It sends no buttons until the page has written "RideOn" to its
 * handshake characteristic. `press` sends the message of a held shift button as often as the
 * controller repeats it, and `release` the message with every button up.
 */
export class FakeZwiftController extends FakeDevice {
  readonly advertises: readonly number[]
  readonly kind: FakeControllerKind
  /** What the page wrote to the handshake characteristic, in order. */
  readonly handshakes: number[][] = []
  private readonly asynchronous: FakeCharacteristic | undefined
  private readonly repeats: number
  private held: FakeShiftButton | undefined

  constructor(options: FakeZwiftControllerOptions = {}, schedule: Schedule = hostSchedule) {
    super(options, { id: 'fake-controller', name: 'Scripted Zwift controller' }, schedule)
    this.kind = options.kind ?? 'click'
    this.repeats = options.repeats ?? 3
    const customService = options.customService ?? false
    const service = customService ? customZwiftService : 0xfc82
    this.advertises = [service]
    if (options.firmware !== undefined) {
      const revision = Array.from(options.firmware, (character) => character.charCodeAt(0))
      this.addCharacteristic(0x180a, 0x2a26, { read: true }, { read: () => revision })
    }
    if (options.locked === true) return
    this.asynchronous = this.addCharacteristic(service, vendorCharacteristics.asynchronous, { notify: true }, {}, zwiftCharacteristicUuids.asynchronous)
    this.addCharacteristic(
      service,
      vendorCharacteristics.handshakeWrite,
      { write: true },
      { write: (bytes) => this.handshakes.push(bytes) },
      zwiftCharacteristicUuids.handshakeWrite,
    )
    this.addCharacteristic(service, vendorCharacteristics.handshakeIndication, { indicate: true }, {}, zwiftCharacteristicUuids.handshakeIndication)
  }

  /** The page has sent "RideOn", so the controller sends its buttons. */
  get handshaken(): boolean {
    return this.handshakes.some((bytes) => bytes.join() === [0x52, 0x69, 0x64, 0x65, 0x4f, 0x6e].join())
  }

  /** Holds a shift button down: its message goes out `repeats` times. */
  press(button: FakeShiftButton): void {
    this.held = button
    for (let count = 0; count < this.repeats; count += 1) this.emitMeasurement()
  }

  /** Lets every button go. */
  release(): void {
    this.held = undefined
    this.emitMeasurement()
  }

  emitMeasurement(): void {
    if (!this.handshaken) return
    this.asynchronous?.notify(this.message(this.held))
  }

  private message(held: FakeShiftButton | undefined): number[] {
    const down = (button: FakeShiftButton): number => (held === button ? 0 : 1)
    switch (this.kind) {
      case 'click':
        return [0x37, 0x08, down('harder'), 0x10, down('easier')]
      case 'play': {
        // A left pod: the pad is 1; the shift button (field 6) is the one that shifts.
        const shift = held === undefined ? 1 : 0
        return [0x07, 0x08, held === 'harder' ? 0 : 1, 0x10, 0x01, 0x18, 0x01, 0x20, 0x01, 0x28, 0x01, 0x30, shift, 0x38, 0x01]
      }
      case 'ride': {
        const map = 0xffffffff - (held === 'easier' ? 0x100 : held === 'harder' ? 0x1000 : 0)
        return [0x23, 0x08, ...varintBytes(map)]
      }
    }
  }
}

// MARK: The fake navigator.bluetooth

export interface FakeBluetoothOptions {
  /** Runs a delayed action: the trainer's response delay and the stream. Real timers by default. */
  schedule?: Schedule
  /** Leave `getDevices` out, as a browser without it (Safari-like Bluefy builds, older Chrome). */
  getDevices?: boolean
  /** Answer as Bluefy on iPhone where it differs from Chrome (see the top of this file). */
  bluefy?: boolean
}

/**
 * `navigator.bluetooth` over a few scripted devices. `addTrainer`, `addHeartRateStrap` and
 * `addCadenceSensor` put one in the room; `requestDevice` is the chooser and picks the first
 * device in range that matches the filter, unless `chooseNext` says otherwise or `cancelChooser`
 * is set.
 */
export class FakeBluetooth implements BluetoothLike {
  readonly schedule: Schedule
  readonly devices: FakeDevice[] = []
  /** The options of every `requestDevice`, for assertions. */
  readonly requests: RequestDeviceOptions[] = []
  /** The rider closes the chooser: `requestDevice` rejects with `NotFoundError`. */
  cancelChooser = false
  /** Present only where the browser has it. */
  getDevices?: () => Promise<BluetoothDeviceLike[]>
  private picks: FakeDevice[] = []
  private available = true
  private readonly bluefy: boolean
  private readonly availabilityListeners = new Set<(event: { readonly value?: boolean }) => void>()

  constructor(options: FakeBluetoothOptions = {}) {
    this.schedule = options.schedule ?? hostSchedule
    this.bluefy = options.bluefy ?? false
    if (options.getDevices !== false) {
      this.getDevices = async () => this.devices.filter((device) => device.permitted)
    }
  }

  addTrainer(options: FakeTrainerOptions = {}): FakeTrainer {
    return this.add(new FakeTrainer(options, this.schedule))
  }

  addHeartRateStrap(options: FakeStrapOptions = {}): FakeHeartRateStrap {
    return this.add(new FakeHeartRateStrap(options, this.schedule))
  }

  addCadenceSensor(options: FakeCadenceSensorOptions = {}): FakeCadenceSensor {
    return this.add(new FakeCadenceSensor(options, this.schedule))
  }

  addZwiftController(options: FakeZwiftControllerOptions = {}): FakeZwiftController {
    return this.add(new FakeZwiftController(options, this.schedule))
  }

  private add<Device extends FakeDevice>(device: Device): Device {
    device.bluefy = this.bluefy
    this.devices.push(device)
    return device
  }

  /** The next chooser picks this device. */
  chooseNext(device: FakeDevice): void {
    this.picks.push(device)
  }

  async requestDevice(options: RequestDeviceOptions): Promise<BluetoothDeviceLike> {
    this.requests.push(options)
    const service = (uuid: string): number => serviceNumber(uuid, this.bluefy, 'Bluetooth.requestDevice')
    const filters = options.filters.map((filter) => filter.services.map(service))
    const optionalServices = options.optionalServices.map(service)
    if (!this.available) throw domError('NotFoundError', 'Bluetooth adapter not available.')
    if (this.cancelChooser) throw domError('NotFoundError', 'User cancelled the requestDevice() chooser.')
    const matches = (device: FakeDevice): boolean =>
      filters.some((services) => services.every((number) => device.advertises.includes(number)))
    const picked = this.picks.shift() ?? this.devices.find(matches)
    if (picked === undefined || !matches(picked)) throw domError('NotFoundError', 'No devices found.')
    picked.grant([...filters.flat(), ...optionalServices])
    return picked
  }

  async getAvailability(): Promise<boolean> {
    return this.available
  }

  addEventListener(_type: 'availabilitychanged', listener: (event: { readonly value?: boolean }) => void): void {
    this.availabilityListeners.add(listener)
  }

  removeEventListener(_type: 'availabilitychanged', listener: (event: { readonly value?: boolean }) => void): void {
    this.availabilityListeners.delete(listener)
  }

  /** Bluetooth is switched off or on: every link drops when it goes off. */
  setAvailable(available: boolean): void {
    if (available === this.available) return
    this.available = available
    if (!available) for (const device of this.devices) device.dropout()
    for (const listener of [...this.availabilityListeners]) listener({ value: available })
  }
}

/**
 * Puts a `FakeBluetooth` on `target.bluetooth` (the page's `navigator`) and returns it. The e2e run
 * bundles this file and calls it from an init script, so the page finds a Bluetooth to ride on.
 */
export function installFakeBluetooth(target: object, options: FakeBluetoothOptions = {}): FakeBluetooth {
  const fake = new FakeBluetooth(options)
  Object.defineProperty(target, 'bluetooth', { value: fake, configurable: true, enumerable: true })
  return fake
}
