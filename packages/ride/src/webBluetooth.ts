// The Web Bluetooth adapter: the ride's trainer and sensors over `navigator.bluetooth`. It is the
// browser's counterpart of the Swift `BluetoothSensors` and feeds the merged pure layers: the
// measurement decoders and observation buffer (`SensorStreams`), the FTMS control point queue
// (`TrainerControlSession`) and the connect, reconnect and routing policy of `sensors.ts`. It
// holds no policy of its own beyond what the browser forces: pairing goes through the chooser,
// and a remembered device is found again with `getDevices()` where the browser has it.
//
// The API is reached through the small structural types below, never through the DOM typings, so
// the package stays free of them and a test or the Playwright e2e run can hand in
// `FakeBluetooth` (fakeBluetooth.ts). The only global this file reads is `navigator`, and only in
// `webBluetoothSupport()`.
//
// What the browser changes from the Swift app:
// - `requestDevice` needs a tap, so pairing is `pair(role)` and runs from a button. A paired
//   device is remembered by its `BluetoothDevice.id`; on the next visit it reconnects without the
//   chooser only where `getDevices()` exists, otherwise `needsPicker` is true.
// - A dropout (`gattserverdisconnected`) reconnects to the same `BluetoothDevice` object with no
//   chooser, at once during a ride and after 3 s otherwise.
// - There is no scan: nothing is discovered before the chooser, and a connect to a device that is
//   not there fails instead of waiting. A failed connect is searched for again after 3 s.
// - `writeValueWithResponse` and `startNotifications` map one to one onto the Swift control queue.
// - GATT calls in a browser have no timeouts of their own, so setting a connection up has one
//   (`setupTimeoutSeconds`) besides the 12 s connect timeout.
// - A service is named to the browser by its full 128-bit UUID string, the one form every browser
//   takes: Bluefy on iPhone rejects a `requestDevice` whose services are 16-bit numbers with a bare
//   `2` and opens no chooser, while Chrome takes either. Bluefy also reports characteristic UUIDs
//   in their short uppercase form (`2AD2`), so `shortUuid` reads that form as well.

import { type MonotonicTimeSource, systemRideClock } from './clock'
import { type RideTrainer, Signal } from './engine'
import {
  type Capabilities,
  type CapabilityStorage,
  type ControlEventKind,
  type FreeRideRelease,
  FtmsError,
  TrainerCapabilityStore,
  type TrainerControlLink,
  TrainerControlSession,
  controlPermissionLost,
  parseFeatures,
  parsePowerRange,
  parseResistanceRange,
} from './ftms'
import type { RideEventKind } from './recorder'
import {
  type CadenceSource,
  type ChosenDevices,
  type MeasurementKind,
  type Schedule,
  type SensorReadings,
  type SensorRole,
  SensorConnectionLifecycle,
  SensorPairing,
  SensorStreams,
  beginConnectAttempt,
  bluetoothCharacteristics,
  bluetoothServices,
  connectionStates,
  disconnectedState,
  planCharacteristic,
  planDisconnect,
  roleOfCharacteristic,
  routeValue,
  searchingState,
  sensorRoles,
  sensorServices,
} from './sensors'
import {
  ShiftEdges,
  deviceInformationService,
  firmwareNeedsZwiftApp,
  firmwareOfBytes,
  firmwareRevisionCharacteristic,
  needsZwiftAppNote,
  parseControllerFrame,
  rideOnBytes,
  zwiftCharacteristicUuids,
  zwiftServiceUuids,
} from './zwiftController'

// MARK: The part of the Web Bluetooth API the adapter uses

/** What a characteristic can do (`BluetoothCharacteristicProperties`). */
export interface GattProperties {
  readonly notify: boolean
  readonly indicate: boolean
  readonly read: boolean
  readonly write: boolean
}

/** A `characteristicvaluechanged` event: the characteristic and the value it now holds. */
export interface GattValueEvent {
  readonly target: { readonly value?: DataView | null } | null
}

/** `BluetoothRemoteGATTCharacteristic`. */
export interface GattCharacteristic {
  /** The 128-bit UUID, such as `00002ad2-0000-1000-8000-00805f9b34fb`. */
  readonly uuid: string
  readonly properties: GattProperties
  readValue(): Promise<DataView>
  /** Turns on notifications, or indications where the characteristic only has those. */
  startNotifications(): Promise<unknown>
  writeValueWithResponse?(value: Uint8Array): Promise<void>
  writeValueWithoutResponse?(value: Uint8Array): Promise<void>
  /** Older browsers; the write may or may not wait for the response. */
  writeValue?(value: Uint8Array): Promise<void>
  addEventListener(type: 'characteristicvaluechanged', listener: (event: GattValueEvent) => void): void
  removeEventListener(type: 'characteristicvaluechanged', listener: (event: GattValueEvent) => void): void
}

/** `BluetoothRemoteGATTService`. */
export interface GattService {
  getCharacteristics(): Promise<GattCharacteristic[]>
}

/** `BluetoothRemoteGATTServer`. */
export interface GattServer {
  readonly connected: boolean
  connect(): Promise<unknown>
  disconnect(): void
  /** `service` is a full 128-bit UUID string (`fullUuid`). */
  getPrimaryService(service: string): Promise<GattService>
}

/** `BluetoothDevice`. */
export interface BluetoothDeviceLike {
  readonly id: string
  readonly name?: string | undefined
  readonly gatt?: GattServer | undefined
  addEventListener(type: 'gattserverdisconnected', listener: (event: unknown) => void): void
  removeEventListener(type: 'gattserverdisconnected', listener: (event: unknown) => void): void
  /** Takes back the permission the chooser gave (newer Chrome). */
  forget?(): Promise<void>
}

/** The services are full 128-bit UUID strings (`fullUuid`). */
export interface RequestDeviceOptions {
  readonly filters: readonly { readonly services: readonly string[] }[]
  readonly optionalServices: readonly string[]
}

/** `navigator.bluetooth`. */
export interface BluetoothLike {
  requestDevice(options: RequestDeviceOptions): Promise<BluetoothDeviceLike>
  /** The devices the rider already allowed this site to use; absent in browsers without it. */
  getDevices?(): Promise<BluetoothDeviceLike[]>
  /** False when there is no Bluetooth adapter or it is off. */
  getAvailability?(): Promise<boolean>
  addEventListener?(type: 'availabilitychanged', listener: (event: { readonly value?: boolean }) => void): void
  removeEventListener?(type: 'availabilitychanged', listener: (event: { readonly value?: boolean }) => void): void
}

// MARK: Whether riding works here

export type WebBluetoothSupport =
  | { readonly available: true; readonly bluetooth: BluetoothLike; readonly canReconnectWithoutPicker: boolean }
  | {
      readonly available: false
      readonly reason: 'insecureContext' | 'unsupportedBrowser' | 'noBrowser'
      /** What to tell the rider, in a sentence or two. */
      readonly message: string
    }

/** The parts of the browser's globals `webBluetoothSupport` reads. */
export interface BrowserGlobals {
  readonly navigator?:
    | { readonly bluetooth?: unknown; readonly userAgent?: string; readonly maxTouchPoints?: number }
    | undefined
  readonly isSecureContext?: boolean | undefined
}

/**
 * Whether this browser can ride, and if not what to say. Web Bluetooth needs Chrome, Edge, Opera or
 * Brave (with its setting on), or Bluefy on iPhone and iPad; Safari, Firefox and every other iOS
 * browser (they all run WebKit) have none, and a page that is not on HTTPS (or localhost) is not
 * given it.
 */
export function webBluetoothSupport(globals: BrowserGlobals = globalThis as BrowserGlobals): WebBluetoothSupport {
  const navigator = globals.navigator
  if (navigator === undefined) {
    return { available: false, reason: 'noBrowser', message: 'Riding needs a browser with Web Bluetooth.' }
  }
  const bluetooth = navigator.bluetooth
  if (typeof bluetooth === 'object' && bluetooth !== null && typeof (bluetooth as BluetoothLike).requestDevice === 'function') {
    return {
      available: true,
      bluetooth: bluetooth as BluetoothLike,
      canReconnectWithoutPicker: typeof (bluetooth as BluetoothLike).getDevices === 'function',
    }
  }
  if (globals.isSecureContext === false) {
    return {
      available: false,
      reason: 'insecureContext',
      message: 'Bluetooth only works on a secure address. Open openHammy over HTTPS to ride.',
    }
  }
  const agent = navigator.userAgent ?? ''
  const appleMobile = /iPhone|iPad|iPod/u.test(agent) || (/Macintosh/u.test(agent) && (navigator.maxTouchPoints ?? 0) > 1)
  let message: string
  if (appleMobile) {
    message = 'This browser cannot use Bluetooth on an iPhone or iPad. To ride, open openHammy in Bluefy.'
  } else if (/Firefox\//u.test(agent)) {
    message = 'Firefox does not support Web Bluetooth. To ride, open openHammy in Chrome or Edge.'
  } else if (/Safari\//u.test(agent) && !/Chrome\/|Chromium\/|Edg\/|OPR\//u.test(agent)) {
    message = 'Safari does not support Web Bluetooth. To ride, open openHammy in Chrome or Edge.'
  } else {
    message = 'This browser does not support Web Bluetooth. To ride, open openHammy in Chrome or Edge.'
  }
  return { available: false, reason: 'unsupportedBrowser', message }
}

// MARK: Helpers

/**
 * The 16-bit Bluetooth SIG number of a UUID, or undefined for a vendor UUID. It reads the full
 * 128-bit form Chrome reports (`00002ad2-0000-1000-8000-00805f9b34fb`) and the four hex digits
 * Bluefy reports (`2AD2`), in either case.
 */
export function shortUuid(uuid: string): number | undefined {
  const match = /^(?:0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb|([0-9a-f]{4}))$/iu.exec(uuid)
  const digits = match?.[1] ?? match?.[2]
  return digits === undefined ? undefined : Number.parseInt(digits, 16)
}

/** The full 128-bit UUID string of a 16-bit Bluetooth SIG number, in lowercase as Chrome requires. */
export function fullUuid(short: number): string {
  return `0000${short.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`
}

/** A value as plain bytes. */
export function bytesOfValue(value: DataView | null | undefined): number[] | undefined {
  if (value === null || value === undefined) return undefined
  return Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
}

function errorName(error: unknown): string | undefined {
  const name = (error as { name?: unknown } | null | undefined)?.name
  return typeof name === 'string' ? name : undefined
}

/** How long setting a connection up (services, reads, notifications) may take before it is dropped. */
export const setupTimeoutSeconds = 20

/** Where each role is picked: the services a device must advertise. */
function pickerFilters(role: SensorRole): { services: string[] }[] {
  switch (role) {
    case 'trainer':
      return [{ services: [fullUuid(bluetoothServices.fitnessMachine)] }, { services: [fullUuid(bluetoothServices.cyclingPower)] }]
    case 'heartRate':
      return [{ services: [fullUuid(bluetoothServices.heartRate)] }]
    case 'cadence':
      return [{ services: [fullUuid(bluetoothServices.cyclingSpeedAndCadence)] }]
    case 'shifter':
      return zwiftServiceUuids.map((service) => ({ services: [service] }))
  }
}

/** What `requestDevice` is asked for: the role's filter, and every service the ride may read. */
export function requestOptions(role: SensorRole): RequestDeviceOptions {
  const optionalServices = sensorServices.map(fullUuid)
  // The browser lets a page read only the services the chooser named: a shifter's own, and the firmware's.
  if (role === 'shifter') optionalServices.push(...zwiftServiceUuids, fullUuid(deviceInformationService))
  return { filters: pickerFilters(role), optionalServices }
}

/** How a pairing ended. */
export type PairResult =
  | { readonly kind: 'paired'; readonly id: string; readonly name: string }
  /** The rider closed the chooser, or nothing matched. */
  | { readonly kind: 'cancelled' }
  /** This browser has no Web Bluetooth. */
  | { readonly kind: 'unavailable' }
  /** The ride has begun, or the role cannot be paired now (`SensorPairing.canPair`). */
  | { readonly kind: 'notAllowed' }
  /** The browser refused: not from a tap, or Bluetooth is blocked for this site. */
  | { readonly kind: 'blocked'; readonly message: string }
  | { readonly kind: 'failed'; readonly message: string }

function pairFailure(error: unknown): PairResult {
  const message = error instanceof Error ? error.message : String(error)
  switch (errorName(error)) {
    case 'NotFoundError':
      return { kind: 'cancelled' }
    case 'SecurityError':
    case 'NotAllowedError':
      return { kind: 'blocked', message }
    default:
      return { kind: 'failed', message }
  }
}

/** One connection to one device: what to undo when it ends, and a way to stop what it is doing. */
interface Session {
  readonly device: BluetoothDeviceLike
  closed: boolean
  ready: boolean
  readonly teardown: (() => void)[]
  abort(reason: Error): void
  /** Rejects when the session is closed; raced against every step of setting it up. */
  readonly gone: Promise<never>
}

export interface WebBluetoothOptions {
  /** `navigator.bluetooth`, or undefined where the browser has none (see `webBluetoothSupport`). */
  readonly bluetooth: BluetoothLike | undefined
  /** Where the paired devices and what each trainer supports are kept: IndexedDB in the app. */
  readonly storage: CapabilityStorage
  /** Runs an action after some seconds: the control timers, the connect timeout and the 3 s search. */
  readonly schedule?: Schedule
  /** The monotonic clock the readings are stamped with; the system's by default. */
  readonly clock?: MonotonicTimeSource
}

const hostSchedule: Schedule = (seconds, action) => {
  globalThis.setTimeout(action, seconds * 1000)
}

/** The order notifications are turned on in: power first, so the rider sees a reading soonest. */
const notificationOrder: readonly number[] = [
  bluetoothCharacteristics.indoorBikeData,
  bluetoothCharacteristics.cyclingPowerMeasurement,
  bluetoothCharacteristics.heartRateMeasurement,
  bluetoothCharacteristics.cscMeasurement,
  bluetoothCharacteristics.fitnessMachineStatus,
]

/**
 * The trainer and sensors of a ride over Web Bluetooth: the `RideTrainer` the engine drives and the
 * `TrainerControlLink` its control session writes through.
 */
export class WebBluetoothSensors implements RideTrainer, TrainerControlLink {
  // MARK: Published state

  /** Sent after every accepted sensor notification has updated the readings. */
  readonly notificationTicks = new Signal<void>()
  /** Receipt events, not cached display values: a new ride cannot start from preflight power. */
  readonly trainerPowerObservations = new Signal<number>()
  readonly controlEvents = new Signal<RideEventKind>()
  /** The trainer link, capabilities or control grant changed. */
  readonly stateChanges = new Signal<void>()
  /**
   * Something a screen shows changed (a device's state, the readings, the control state). Sent
   * once per turn of the event loop, after the change, however many changes there were.
   */
  readonly changes = new Signal<void>()
  /** A press on the paired shifter: -1 for easier, +1 for harder; one per press. */
  readonly shiftPresses = new Signal<number>()

  /** What the rider is told about Bluetooth as a whole, such as "Searching" or "Bluetooth off". */
  private currentStatus: string
  private readonly deviceStates = new Map<SensorRole, string>()
  private currentReadings: SensorReadings = {}
  private currentCadenceSource: CadenceSource | undefined
  private currentCapabilities: Capabilities = {}
  private currentShifterFirmware: string | undefined
  private readonly shiftEdges = new ShiftEdges()
  private changePending = false

  // MARK: Collaborators

  private readonly bluetooth: BluetoothLike | undefined
  private readonly schedule: Schedule
  private readonly clock: MonotonicTimeSource
  private readonly storage: CapabilityStorage
  private readonly capabilityStore: TrainerCapabilityStore
  private readonly streams = new SensorStreams()
  private readonly lifecycle = new SensorConnectionLifecycle()
  private readonly control: TrainerControlSession

  // MARK: Connections

  /** The paired device of each role, by `BluetoothDevice.id`. */
  private chosen: ChosenDevices = {}
  private readonly names: Partial<Record<SensorRole, string>> = {}
  /** The `BluetoothDevice` objects this page has, by id: a dropout reconnects to the same one. */
  private readonly knownDevices = new Map<string, BluetoothDeviceLike>()
  /** Devices with a connection being made or set up. */
  private readonly attempting = new Set<string>()
  private readonly sessions = new Map<string, Session>()
  private readonly connectedRoles = new Set<SensorRole>()
  private readonly disconnectListeners = new Map<string, (event: unknown) => void>()
  private controlPoint: GattCharacteristic | undefined
  private controlReady = false
  private radioOn = true
  /** True only while a started trainer ride needs the connections to outlive the foreground. */
  private riding = false
  private availabilityListener: ((event: { readonly value?: boolean }) => void) | undefined

  constructor(options: WebBluetoothOptions) {
    this.bluetooth = options.bluetooth
    this.storage = options.storage
    this.capabilityStore = new TrainerCapabilityStore(options.storage)
    this.schedule = options.schedule ?? hostSchedule
    this.clock = options.clock ?? systemRideClock().source
    this.currentStatus = options.bluetooth === undefined ? 'Bluetooth unavailable' : 'Not searching'
    this.control = new TrainerControlSession(this, this.schedule)
    for (const role of sensorRoles) this.deviceStates.set(role, connectionStates.disconnected)
    this.listenForAvailability()
  }

  // MARK: Reading state

  /** Whether this browser has Web Bluetooth at all. */
  get supported(): boolean {
    return this.bluetooth !== undefined
  }
  /** A remembered device can reconnect without the chooser (`getDevices()` exists). */
  get canReconnectWithoutPicker(): boolean {
    return typeof this.bluetooth?.getDevices === 'function'
  }
  get status(): string {
    return this.currentStatus
  }
  /** A Bluetooth problem worth telling the rider, such as Bluetooth being off; undefined otherwise. */
  get bluetoothProblem(): string | undefined {
    return this.currentStatus.startsWith('Bluetooth') ? this.currentStatus.replace(' · ', '. ') : undefined
  }
  /** The device's connection in words, such as "Connected" or "Disconnected · Reconnecting". */
  stateOf(role: SensorRole): string {
    return this.deviceStates.get(role) ?? connectionStates.disconnected
  }
  /** The name the paired device of `role` had when it was paired. */
  pairedName(role: SensorRole): string | undefined {
    return this.names[role]
  }
  pairedId(role: SensorRole): string | undefined {
    return this.chosen[role]
  }
  /** A role is paired but this page has no device object for it: the rider has to use the chooser. */
  needsPicker(role: SensorRole): boolean {
    const id = this.chosen[role]
    return id !== undefined && !this.knownDevices.has(id)
  }
  isConnected(role: SensorRole): boolean {
    return this.connectedRoles.has(role)
  }
  get readings(): SensorReadings {
    return this.currentReadings
  }
  /** Where the cadence in `readings` comes from: the cadence sensor while it is reporting, else the trainer. */
  get cadenceSource(): CadenceSource | undefined {
    return this.currentCadenceSource
  }
  /** The trainer has sent a cadence reading on this connection, so bail-out can judge on cadence. */
  get trainerReportsCadence(): boolean {
    return this.streams.trainerReportsCadence
  }
  /** The paired cadence sensor has measured cadence on this connection. */
  get cadenceSensorReports(): boolean {
    return this.streams.cadenceSensorReports
  }
  /** The trainer or the cadence sensor reports cadence, so bail-out can judge on cadence. */
  get reportsCadence(): boolean {
    return this.streams.reportsCadence(this.clock.now())
  }
  get holdsForRide(): boolean {
    return this.riding
  }
  /** The paired shifter's firmware, once it has been read on this connection. */
  get shifterFirmware(): string | undefined {
    return this.currentShifterFirmware
  }
  /** What the rider should know about the paired shifter: firmware 1.3 or newer needs the Zwift app about once a day. */
  get shifterNote(): string | undefined {
    return this.chosen.shifter !== undefined && firmwareNeedsZwiftApp(this.currentShifterFirmware) ? needsZwiftAppNote : undefined
  }

  // MARK: RideTrainer

  get trainerConnected(): boolean {
    return this.connectedRoles.has('trainer')
  }
  get capabilities(): Capabilities {
    return this.currentCapabilities
  }
  get controlGranted(): boolean {
    return this.control.granted
  }
  get controlBlocked(): boolean {
    return this.control.blocked
  }
  /** Why trainer control is failing right now, such as "Trainer refused or failed a command · …". */
  get controlFailure(): string | undefined {
    return this.control.failure
  }
  get lastWrittenWatts(): number | undefined {
    return this.control.lastWrittenWatts
  }
  get lastWrittenRelease(): FreeRideRelease | undefined {
    return this.control.lastWrittenRelease
  }

  beginRide(): void {
    this.riding = true
  }

  endRide(): void {
    this.riding = false
    this.control.endRideControl()
  }

  /** Asks the trainer to hold `watts`; only one command awaits a response, and the newest target replaces a waiting one. */
  setTarget(watts: number, completion: (success: boolean) => void): void {
    this.control.send({ kind: 'power', watts }, (result) => completion(result ?? false))
  }

  /**
   * Leaves ERG for a free effort over the same serialized control point. Only the trainer's
   * success response completes it with `true`; a refusal, failure or timeout of the written
   * command completes `false`, and a release dropped before it was written completes `null`.
   */
  release(release: FreeRideRelease, completion: (success: boolean | null) => void): void {
    this.control.send({ kind: 'release', release }, completion)
  }

  refresh(): void {
    const now = this.clock.now()
    this.currentReadings = this.streams.buffer.display(now)
    this.currentCadenceSource = this.streams.buffer.cadenceSource(now)
    this.publish()
  }

  consumeReadings(): SensorReadings {
    return this.streams.buffer.consume(this.clock.now())
  }

  /** Releases every sensor at the end of a ride, and stops reconnecting until `reconnectRemembered`. */
  disconnectAll(): void {
    this.riding = false
    this.control.endRideControl()
    this.control.invalidate()
    this.controlReady = false
    this.controlPoint = undefined
    this.lifecycle.suspend()
    for (const id of new Set(Object.values(this.chosen))) {
      this.closeSession(id)
      this.attempting.delete(id)
      this.disconnect(id)
    }
    this.dropAllConnections()
    for (const role of sensorRoles) {
      if (!this.hasTimeoutHint(role)) this.deviceStates.set(role, connectionStates.disconnected)
    }
    this.publish()
  }

  // MARK: Remembered devices

  /**
   * Reads what a previous visit paired (and what the trainer was found to support) and tries to
   * reconnect without the chooser. Call once when the page starts.
   */
  async restore(): Promise<void> {
    if (this.bluetooth === undefined) return
    for (const role of sensorRoles) {
      // A device paired on this page since it started stays as it is.
      if (this.chosen[role] !== undefined) continue
      const id = await this.read(`sensor.${role}`)
      if (id === undefined || this.chosen[role] !== undefined) continue
      this.chosen[role] = id
      const name = await this.read(`sensorName.${role}`)
      if (name !== undefined) this.names[role] = name
      this.deviceStates.set(role, connectionStates.disconnected)
    }
    await this.restoreCapabilities()
    await this.checkAvailability()
    this.publish()
    if (Object.keys(this.chosen).length > 0) await this.reconnectRemembered()
  }

  /** Looks for the paired devices again, as tapping a device stuck connecting asks. */
  async reconnectRemembered(): Promise<void> {
    this.lifecycle.resume()
    await this.scanAndReconnect()
  }

  retry(): Promise<void> {
    return this.reconnectRemembered()
  }

  /**
   * Opens the browser's chooser for a device of `role` and pairs the one the rider picks. It has to
   * run from a tap. Pairing replaces the device of that role; during a ride only a missing heart
   * rate strap or cadence sensor can be paired.
   */
  async pair(role: SensorRole): Promise<PairResult> {
    const bluetooth = this.bluetooth
    if (bluetooth === undefined) return { kind: 'unavailable' }
    if (!SensorPairing.canPair(role, this.riding, this.chosen[role] !== undefined)) return { kind: 'notAllowed' }
    let device: BluetoothDeviceLike
    try {
      device = await bluetooth.requestDevice(requestOptions(role))
    } catch (error) {
      return pairFailure(error)
    }
    // The chooser was open for a while: a ride may have begun meanwhile.
    if (!SensorPairing.canPair(role, this.riding, this.chosen[role] !== undefined)) return { kind: 'notAllowed' }
    // Picking the device that is already paired keeps the browser's permission for it.
    await this.unpair(role, device.id)
    this.lifecycle.resume()
    const name = device.name ?? 'Unnamed sensor'
    this.adopt(device)
    this.chosen[role] = device.id
    this.names[role] = name
    this.deviceStates.set(role, connectionStates.connecting)
    if (role === 'trainer') this.control.reset()
    this.publish()
    this.connect(device)
    await this.remember(`sensor.${role}`, device.id)
    await this.remember(`sensorName.${role}`, name)
    return { kind: 'paired', id: device.id, name }
  }

  /**
   * Forgets the device of `role`: it is disconnected, the browser's permission for it is taken back
   * (unless it is `keepPermissionFor`, the device just picked again) and, for a trainer, what it
   * supports is forgotten.
   */
  async unpair(role: SensorRole, keepPermissionFor?: string): Promise<void> {
    const old = this.chosen[role]
    delete this.chosen[role]
    delete this.names[role]
    if (old !== undefined) this.lifecycle.forget(old)
    if (role === 'trainer') {
      this.riding = false
      this.control.endRideControl()
      this.controlReady = false
      this.controlPoint = undefined
      this.control.invalidate()
      this.setCapabilities({})
    }
    this.setConnected(role, false)
    this.clear(role)
    this.deviceStates.set(role, connectionStates.disconnected)
    let device: BluetoothDeviceLike | undefined
    if (old !== undefined && !Object.values(this.chosen).includes(old)) {
      device = this.knownDevices.get(old)
      this.closeSession(old)
      this.attempting.delete(old)
      this.disconnect(old)
      this.forgetDevice(old)
    }
    this.publish()
    await this.remove(`sensor.${role}`)
    await this.remove(`sensorName.${role}`)
    if (role === 'trainer' && old !== undefined) await this.capabilityStore.forget(old).catch(() => undefined)
    // Takes back the browser's permission for a device nothing uses any more.
    if (old !== keepPermissionFor) await device?.forget?.().catch(() => undefined)
  }

  // MARK: Connecting

  private async scanAndReconnect(): Promise<void> {
    if (this.bluetooth === undefined || this.lifecycle.suspended || !this.radioOn) return
    this.currentStatus = Object.keys(this.chosen).length > 0 ? 'Searching' : 'Not searching'
    await this.loadAllowedDevices()
    if (this.lifecycle.suspended || !this.radioOn) return
    for (const role of sensorRoles) {
      const id = this.chosen[role]
      if (id === undefined || this.connectedRoles.has(role)) continue
      const device = this.knownDevices.get(id)
      if (device === undefined) continue
      const state = searchingState(this.hasTimeoutHint(role))
      if (state !== undefined && !this.attempting.has(id)) this.deviceStates.set(role, state)
      this.connect(device)
    }
    this.publish()
  }

  /** Finds the paired devices among the ones the rider allowed this site to use, where the browser can list them. */
  private async loadAllowedDevices(): Promise<void> {
    const bluetooth = this.bluetooth
    if (bluetooth?.getDevices === undefined) return
    const wanted = Object.values(this.chosen).filter((id) => !this.knownDevices.has(id))
    if (wanted.length === 0) return
    try {
      for (const device of await bluetooth.getDevices()) {
        if (wanted.includes(device.id)) this.adopt(device)
      }
    } catch {
      // Listing failed: the rider can still pick the device again.
    }
  }

  private adopt(device: BluetoothDeviceLike): void {
    if (this.knownDevices.get(device.id) === device) return
    const previous = this.knownDevices.get(device.id)
    const listener = this.disconnectListeners.get(device.id)
    if (previous !== undefined && listener !== undefined) previous.removeEventListener('gattserverdisconnected', listener)
    const next = (): void => this.deviceDisconnected(device)
    device.addEventListener('gattserverdisconnected', next)
    this.disconnectListeners.set(device.id, next)
    this.knownDevices.set(device.id, device)
  }

  private forgetDevice(id: string): void {
    const device = this.knownDevices.get(id)
    const listener = this.disconnectListeners.get(id)
    if (device !== undefined && listener !== undefined) device.removeEventListener('gattserverdisconnected', listener)
    this.disconnectListeners.delete(id)
    this.knownDevices.delete(id)
  }

  private rolesOf(id: string): SensorRole[] {
    return sensorRoles.filter((role) => this.chosen[role] === id)
  }

  private hasTimeoutHint(role: SensorRole): boolean {
    const id = this.chosen[role]
    return id !== undefined && this.lifecycle.hasTimedOut(id)
  }

  private disconnect(id: string): void {
    try {
      this.knownDevices.get(id)?.gatt?.disconnect()
    } catch {
      // Already gone.
    }
  }

  /**
   * Connects to `device` and sets it up. A connection already being made, or made, is left alone.
   * The attempt has the 12 s timeout of `beginConnectAttempt`.
   */
  private connect(device: BluetoothDeviceLike): void {
    const gatt = device.gatt
    const id = device.id
    if (gatt === undefined || this.attempting.has(id) || this.lifecycle.suspended || !this.radioOn) return
    this.attempting.add(id)
    if (gatt.connected) {
      this.lifecycle.deviceConnected(id)
      void this.setUp(device)
      return
    }
    const attempt = beginConnectAttempt(this.lifecycle, id, this.schedule, {
      holdsForRide: () => this.riding,
      timedOut: () => {
        for (const role of this.rolesOf(id)) this.deviceStates.set(role, connectionStates.timedOut)
        this.publish()
      },
      // The pending connect rejects once the browser has dropped it.
      cancelConnection: () => this.disconnect(id),
    })
    gatt.connect().then(
      () => {
        if (!this.lifecycle.timeoutApplies(id, attempt) || this.rolesOf(id).length === 0) {
          // Released, unpaired or dropped while the connect was pending.
          this.attempting.delete(id)
          this.disconnect(id)
          return
        }
        this.lifecycle.deviceConnected(id)
        for (const role of this.rolesOf(id)) this.deviceStates.set(role, connectionStates.connecting)
        if (this.chosen.trainer === id) this.control.reset()
        this.publish()
        void this.setUp(device)
      },
      () => this.connectionEnded(device, true),
    )
  }

  /** The connection was set up as far as it will go: services found, reads done, notifications on. */
  private async setUp(device: BluetoothDeviceLike): Promise<void> {
    const id = device.id
    this.closeSession(id)
    const session = this.openSession(device)
    this.schedule(setupTimeoutSeconds, () => {
      if (session.closed || session.ready) return
      // Connected but never finished: drop it, and the dropout path searches again.
      this.disconnect(id)
      this.closeSession(id)
      this.connectionEnded(device, true)
    })
    try {
      await this.discover(session)
    } catch {
      if (session.closed) return
      // A step failed while the link is up: dropping it sends `gattserverdisconnected`.
      this.closeSession(id)
      this.disconnect(id)
      this.connectionEnded(device, true)
      return
    }
    session.ready = true
    this.attempting.delete(id)
    this.publish()
  }

  private openSession(device: BluetoothDeviceLike): Session {
    let abort: (reason: Error) => void = () => undefined
    const gone = new Promise<never>((_, reject) => {
      abort = reject
    })
    gone.catch(() => undefined)
    const session: Session = { device, closed: false, ready: false, teardown: [], abort, gone }
    this.sessions.set(device.id, session)
    return session
  }

  private closeSession(id: string): void {
    const session = this.sessions.get(id)
    if (session === undefined) return
    this.sessions.delete(id)
    session.closed = true
    for (const undo of session.teardown) undo()
    session.abort(new Error('The connection ended'))
  }

  private static step<Value>(session: Session, operation: Promise<Value>): Promise<Value> {
    return Promise.race([operation, session.gone])
  }

  /**
   * Finds the services and characteristics of a connected device, reads what the trainer
   * supports and turns on what the paired roles need: the control point's indications first
   * (commands wait for them), then the capability reads, then the measurements.
   */
  private async discover(session: Session): Promise<void> {
    const { device } = session
    const id = device.id
    const gatt = device.gatt
    if (gatt === undefined) throw new Error('The device has no GATT server')
    const found: { characteristic: GattCharacteristic; uuid: number }[] = []
    for (const service of sensorServices) {
      let primary: GattService
      try {
        primary = await WebBluetoothSensors.step(session, gatt.getPrimaryService(fullUuid(service)))
      } catch (error) {
        if (session.closed || errorName(error) !== 'NotFoundError') throw error
        continue
      }
      let characteristics: GattCharacteristic[]
      try {
        characteristics = await WebBluetoothSensors.step(session, primary.getCharacteristics())
      } catch (error) {
        if (session.closed || errorName(error) !== 'NotFoundError') throw error
        continue
      }
      for (const characteristic of characteristics) {
        const uuid = shortUuid(characteristic.uuid)
        if (uuid !== undefined) found.push({ characteristic, uuid })
      }
    }

    const reads: typeof found = []
    const notifications: typeof found = []
    for (const entry of found) {
      const plan = planCharacteristic(entry.uuid, { notify: entry.characteristic.properties.notify }, id, this.chosen)
      if (plan.controlPoint) {
        await this.setUpControlPoint(session, entry.characteristic)
      } else if (routeValue(entry.uuid, id, this.chosen) !== undefined) {
        if (plan.read) reads.push(entry)
        if (plan.notify) notifications.push(entry)
      }
    }
    for (const entry of reads) await this.readCapability(session, entry.characteristic, entry.uuid)

    if (this.chosen.shifter === id) await this.setUpShifter(session)

    notifications.sort((a, b) => notificationOrder.indexOf(a.uuid) - notificationOrder.indexOf(b.uuid))
    const subscribed = new Set<SensorRole>()
    const failures = new Map<SensorRole, unknown>()
    for (const { characteristic, uuid } of notifications) {
      const role = roleOfCharacteristic(uuid)
      if (this.chosen[role] !== id) continue
      const listener = (event: GattValueEvent): void => {
        if (!session.closed) this.receive(id, uuid, bytesOfValue(event.target?.value))
      }
      characteristic.addEventListener('characteristicvaluechanged', listener)
      session.teardown.push(() => characteristic.removeEventListener('characteristicvaluechanged', listener))
      try {
        await WebBluetoothSensors.step(session, characteristic.startNotifications())
      } catch (error) {
        if (session.closed) throw error
        // Machine status is optional; a measurement that will not start only matters if the role gets none.
        if (uuid !== bluetoothCharacteristics.fitnessMachineStatus && !failures.has(role)) failures.set(role, error)
        continue
      }
      if (uuid === bluetoothCharacteristics.fitnessMachineStatus && !subscribed.has(role)) continue
      subscribed.add(role)
      this.setConnected(role, true)
      this.deviceStates.set(role, connectionStates.connected)
      this.publish()
    }
    for (const [role, error] of failures) {
      if (!subscribed.has(role)) throw error
    }
  }

  /**
   * Reads the firmware, finds the controller's service and turns on its messages, then writes the
   * handshake that makes it send its buttons. A controller that hides its service (firmware that
   * needs the Zwift app to unlock it) is left unconnected with the reason, not retried in a loop.
   */
  private async setUpShifter(session: Session): Promise<void> {
    const gatt = session.device.gatt
    if (gatt === undefined) throw new Error('The device has no GATT server')
    this.currentShifterFirmware = await this.readShifterFirmware(session, gatt)
    let service: GattService | undefined
    for (const uuid of zwiftServiceUuids) {
      try {
        service = await WebBluetoothSensors.step(session, gatt.getPrimaryService(uuid))
        break
      } catch (error) {
        if (session.closed || errorName(error) !== 'NotFoundError') throw error
      }
    }
    if (service === undefined) {
      this.deviceStates.set('shifter', `${connectionStates.disconnected} · ${needsZwiftAppNote}`)
      this.publish()
      return
    }
    const characteristics = await WebBluetoothSensors.step(session, service.getCharacteristics())
    const named = (uuid: string): GattCharacteristic | undefined => characteristics.find((candidate) => candidate.uuid.toLowerCase() === uuid)
    const handshake = named(zwiftCharacteristicUuids.handshakeWrite)
    this.shiftEdges.reset()
    for (const uuid of [zwiftCharacteristicUuids.asynchronous, zwiftCharacteristicUuids.handshakeIndication]) {
      const characteristic = named(uuid)
      if (characteristic === undefined) continue
      const listener = (event: GattValueEvent): void => {
        if (!session.closed) this.receiveShifterMessage(bytesOfValue(event.target?.value))
      }
      characteristic.addEventListener('characteristicvaluechanged', listener)
      session.teardown.push(() => characteristic.removeEventListener('characteristicvaluechanged', listener))
      await WebBluetoothSensors.step(session, characteristic.startNotifications())
    }
    if (handshake === undefined) throw new Error('The controller has no handshake characteristic')
    const bytes = Uint8Array.from(rideOnBytes)
    const written = handshake.writeValueWithoutResponse?.(bytes) ?? handshake.writeValueWithResponse?.(bytes) ?? handshake.writeValue?.(bytes)
    if (written === undefined) throw new Error('The controller cannot be written')
    await WebBluetoothSensors.step(session, written)
    this.setConnected('shifter', true)
    this.deviceStates.set('shifter', connectionStates.connected)
    this.publish()
  }

  /** The firmware revision the controller reports, or undefined where it cannot be read. */
  private async readShifterFirmware(session: Session, gatt: GattServer): Promise<string | undefined> {
    try {
      const service = await WebBluetoothSensors.step(session, gatt.getPrimaryService(fullUuid(deviceInformationService)))
      for (const characteristic of await WebBluetoothSensors.step(session, service.getCharacteristics())) {
        if (shortUuid(characteristic.uuid) !== firmwareRevisionCharacteristic) continue
        const bytes = bytesOfValue(await WebBluetoothSensors.step(session, characteristic.readValue()))
        return bytes === undefined ? undefined : firmwareOfBytes(bytes)
      }
    } catch (error) {
      if (session.closed) throw error
    }
    return undefined
  }

  private receiveShifterMessage(bytes: number[] | undefined): void {
    const frame = bytes === undefined ? undefined : parseControllerFrame(bytes)
    if (frame === undefined) return
    for (const delta of this.shiftEdges.update(frame.shift)) this.shiftPresses.send(delta)
  }

  private async setUpControlPoint(session: Session, characteristic: GattCharacteristic): Promise<void> {
    const id = session.device.id
    const listener = (event: GattValueEvent): void => {
      if (!session.closed) this.receive(id, bluetoothCharacteristics.controlPoint, bytesOfValue(event.target?.value))
    }
    characteristic.addEventListener('characteristicvaluechanged', listener)
    session.teardown.push(() => characteristic.removeEventListener('characteristicvaluechanged', listener))
    this.controlPoint = characteristic
    this.controlReady = false
    try {
      await WebBluetoothSensors.step(session, characteristic.startNotifications())
    } catch (error) {
      if (session.closed) throw error
      this.control.fail('Trainer control unavailable · Retrying')
      return
    }
    this.controlReady = true
    this.control.controlPointReady()
  }

  private async readCapability(session: Session, characteristic: GattCharacteristic, uuid: number): Promise<void> {
    let bytes: number[] | undefined
    try {
      bytes = bytesOfValue(await WebBluetoothSensors.step(session, characteristic.readValue()))
    } catch (error) {
      if (session.closed) throw error
      return
    }
    this.receive(session.device.id, uuid, bytes)
  }

  // MARK: Values

  /** A value from `uuid` on device `id`: routed by the paired roles, then applied. */
  private receive(id: string, uuid: number, bytes: number[] | undefined): void {
    const kind = routeValue(uuid, id, this.chosen)
    if (kind === undefined || bytes === undefined) return
    switch (kind) {
      case 'controlPointResponse':
        this.control.handleResponse(bytes)
        return
      case 'machineStatus':
        if (controlPermissionLost(bytes)) this.control.fail('Trainer control lost · Reconnecting')
        return
      case 'features':
      case 'powerRange':
      case 'resistanceRange':
        this.receiveCapability(kind, bytes)
        return
      default: {
        const outcome = this.streams.receive(kind, bytes, this.clock.now())
        if (!outcome.accepted) return
        this.refresh()
        if (outcome.trainerPower !== undefined) this.trainerPowerObservations.send(outcome.trainerPower)
        this.notificationTicks.send()
      }
    }
  }

  private receiveCapability(kind: MeasurementKind, bytes: number[]): void {
    try {
      switch (kind) {
        case 'features':
          this.setCapabilities({ ...this.currentCapabilities, features: parseFeatures(bytes) })
          break
        case 'powerRange':
          this.setCapabilities({ ...this.currentCapabilities, range: parsePowerRange(bytes) })
          break
        case 'resistanceRange':
          this.setCapabilities({ ...this.currentCapabilities, resistance: parseResistanceRange(bytes) })
          break
        default:
          return
      }
    } catch (error) {
      // A malformed capability never reaches the trainer: the trainer stays read-only.
      if (!(error instanceof FtmsError)) throw error
      return
    }
    this.persistCapabilities()
  }

  private setCapabilities(next: Capabilities): void {
    if (JSON.stringify(next) === JSON.stringify(this.currentCapabilities)) return
    this.currentCapabilities = next
    this.stateChanges.send()
    this.publish()
  }

  private persistCapabilities(): void {
    const id = this.chosen.trainer
    if (id !== undefined) void this.capabilityStore.save(this.currentCapabilities, id).catch(() => undefined)
  }

  private async restoreCapabilities(): Promise<void> {
    const id = this.chosen.trainer
    if (id === undefined) return
    const stored = await this.capabilityStore.capabilities(id).catch(() => ({}))
    // The trainer may have been replaced, or already have answered, while the store did.
    if (this.chosen.trainer === id && Object.keys(this.currentCapabilities).length === 0) this.setCapabilities(stored)
  }

  private setConnected(role: SensorRole, connected: boolean): void {
    const was = this.connectedRoles.has(role)
    if (was === connected) return
    if (connected) this.connectedRoles.add(role)
    else this.connectedRoles.delete(role)
    if (role === 'trainer') this.stateChanges.send()
  }

  /** A device of `role` is gone: its readings and decoder state are dropped at once. */
  private clear(role: SensorRole): void {
    this.streams.clear(role)
    // The other source's cadence may still be fresh: it takes over at once.
    const now = this.clock.now()
    const display = this.streams.buffer.display(now)
    const readings: SensorReadings = { ...this.currentReadings }
    if (role === 'trainer') delete readings.power
    if (role === 'heartRate') delete readings.heartRate
    delete readings.cadence
    if (display.cadence !== undefined) readings.cadence = display.cadence
    this.currentReadings = readings
    this.currentCadenceSource = this.streams.buffer.cadenceSource(now)
    this.publish()
  }

  // MARK: Dropouts

  /** `gattserverdisconnected`: the device dropped, was released, or was dropped on purpose. */
  private deviceDisconnected(device: BluetoothDeviceLike): void {
    // An event from a connection that has since been replaced by a live one is stale.
    if (device.gatt?.connected === true) return
    if (!this.sessions.has(device.id) && !this.attempting.has(device.id)) return
    this.connectionEnded(device, false)
  }

  /**
   * A device dropped, or a connection to it failed (`noLink`: the attempt itself failed, so
   * there is no link to re-arm and the retry is the 3 s search alone; re-arming a failed attempt
   * at once would spin). Its readings are dropped at once; a trainer's control is lost. During a
   * ride a dropped paired device is re-armed at once.
   */
  private connectionEnded(device: BluetoothDeviceLike, noLink: boolean): void {
    const id = device.id
    this.closeSession(id)
    this.attempting.delete(id)
    for (const role of this.rolesOf(id)) {
      this.setConnected(role, false)
      this.clear(role)
      if (role === 'trainer') {
        this.controlReady = false
        this.controlPoint = undefined
        this.control.invalidate()
      }
      if (!this.hasTimeoutHint(role)) {
        this.deviceStates.set(role, this.radioOn ? disconnectedState(this.lifecycle.suspended) : this.currentStatus)
      }
    }
    const plan = planDisconnect(this.lifecycle, id, {
      holdsForRide: this.riding,
      isPaired: this.rolesOf(id).length > 0,
      isDisconnected: device.gatt?.connected !== true,
    })
    this.publish()
    if (plan.reconnectNow && !noLink && this.knownDevices.get(id) === device) this.connect(device)
    if (plan.searchAfterSeconds !== undefined) {
      this.schedule(plan.searchAfterSeconds, () => {
        void this.scanAndReconnect()
      })
    }
  }

  /** Every connection is gone (Bluetooth went off, or the ride released them). */
  private dropAllConnections(): void {
    for (const role of sensorRoles) {
      this.setConnected(role, false)
      this.clear(role)
    }
  }

  // MARK: Bluetooth on and off

  private listenForAvailability(): void {
    const bluetooth = this.bluetooth
    if (bluetooth?.addEventListener === undefined || this.availabilityListener !== undefined) return
    this.availabilityListener = (event) => this.availabilityChanged(event.value !== false)
    bluetooth.addEventListener('availabilitychanged', this.availabilityListener)
  }

  private async checkAvailability(): Promise<void> {
    const bluetooth = this.bluetooth
    if (bluetooth?.getAvailability === undefined) return
    try {
      this.availabilityChanged(await bluetooth.getAvailability())
    } catch {
      // Unknown: assume it works and let a connect say otherwise.
    }
  }

  private availabilityChanged(available: boolean): void {
    if (available === this.radioOn) return
    this.radioOn = available
    if (available) {
      this.currentStatus = 'Searching'
      void this.scanAndReconnect()
      return
    }
    this.currentStatus = 'Bluetooth off'
    this.controlReady = false
    this.controlPoint = undefined
    this.control.invalidate()
    for (const id of new Set(Object.values(this.chosen))) {
      this.closeSession(id)
      this.attempting.delete(id)
    }
    this.dropAllConnections()
    for (const role of sensorRoles) {
      if (!this.hasTimeoutHint(role)) this.deviceStates.set(role, this.currentStatus)
    }
    this.publish()
  }

  // MARK: TrainerControlLink

  get controlPointReady(): boolean {
    const id = this.chosen.trainer
    return this.controlReady && id !== undefined && this.knownDevices.get(id)?.gatt?.connected === true
  }

  get awaitsControlPoint(): boolean {
    return !this.controlReady
  }

  write(bytes: readonly number[], generation: number): void {
    const characteristic = this.controlPoint
    if (characteristic === undefined) return
    const failed = (): void => {
      // Only the command still waiting is failed; a late rejection for an older write is stale.
      if (generation === this.control.generation && this.control.awaitedOpcode !== undefined) {
        this.control.fail('Trainer command write failed · Retrying')
      }
    }
    const data = Uint8Array.from(bytes)
    try {
      const written = characteristic.writeValueWithResponse?.(data) ?? characteristic.writeValue?.(data)
      if (written === undefined) throw new Error('The control point cannot be written')
      written.then(undefined, failed)
    } catch {
      failed()
    }
  }

  /** Drops the trainer's connection after control that was held failed; the dropout path reconnects. */
  dropConnection(): void {
    const id = this.chosen.trainer
    if (id !== undefined) this.disconnect(id)
  }

  /** Retrying in place: turns the control point's indications on again if they aren't. */
  reenableControlPoint(): void {
    const characteristic = this.controlPoint
    if (characteristic === undefined || this.controlReady) return
    characteristic.startNotifications().then(
      () => {
        if (this.controlPoint !== characteristic) return
        this.controlReady = true
        this.control.controlPointReady()
      },
      () => {
        if (this.controlPoint === characteristic) this.control.fail('Trainer control unavailable · Retrying')
      },
    )
  }

  controlEvent(kind: ControlEventKind): void {
    this.controlEvents.send(kind)
  }

  controlStateWillChange(): void {
    this.publish()
  }

  controlGrantChanged(): void {
    this.stateChanges.send()
    this.publish()
  }

  // MARK: Changes and storage

  /** Tells `changes` listeners, once, after the current turn of the event loop. */
  private publish(): void {
    if (this.changePending) return
    this.changePending = true
    queueMicrotask(() => {
      this.changePending = false
      this.changes.send()
    })
  }

  private async read(key: string): Promise<string | undefined> {
    try {
      return await this.storage.get(key)
    } catch {
      return undefined
    }
  }

  private async remember(key: string, value: string): Promise<void> {
    try {
      await this.storage.set(key, value)
    } catch {
      // Not remembered: the rider picks the device again next time.
    }
  }

  private async remove(key: string): Promise<void> {
    try {
      await this.storage.remove(key)
    } catch {
      // Nothing to forget.
    }
  }
}
