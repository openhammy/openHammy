// Sensors for a ride: Bluetooth measurement decoding, what the ride reads and records from them,
// and the pure policy around pairing, connecting and reconnecting. Nothing here touches the DOM or
// the Web Bluetooth API: bytes come in, the clock is a number or an injected scheduler, and the
// caller (the Web Bluetooth adapter, later) does the I/O.
//
// Ported from the Swift BluetoothMeasurements, SensorObservationBuffer, SensorConnectionLifecycle
// and SensorPairing, plus the policy that lived in the iOS Bluetooth adapter.

/** What a sensor reported; a field is absent when nothing valid arrived. */
export interface SensorReadings {
  power?: number
  cadence?: number
  heartRate?: number
  /**
   * The trainer's own speed in m/s, from Indoor Bike Data. Read live by the virtual gears; never
   * recorded with the ride.
   */
  speed?: number
}

/** `SensorReadings` without keys for the values that are `undefined`. */
export function sensorReadings(values: {
  power?: number | undefined
  cadence?: number | undefined
  heartRate?: number | undefined
  speed?: number | undefined
}): SensorReadings {
  const readings: SensorReadings = {}
  if (values.speed !== undefined) readings.speed = values.speed
  if (values.power !== undefined) readings.power = values.power
  if (values.cadence !== undefined) readings.cadence = values.cadence
  if (values.heartRate !== undefined) readings.heartRate = values.heartRate
  return readings
}

export class BluetoothParseError extends Error {
  readonly reason: 'truncated' | 'reservedFlags'
  constructor(reason: 'truncated' | 'reservedFlags') {
    super(reason === 'truncated' ? 'The packet is shorter than its flags say' : 'The packet sets reserved flags')
    this.name = 'BluetoothParseError'
    this.reason = reason
  }
}

/** Bounds-checked little-endian reader. */
class Bytes {
  index = 0
  readonly bytes: ArrayLike<number>
  constructor(bytes: ArrayLike<number>) {
    this.bytes = bytes
  }
  /** An unsigned little-endian number of `count` bytes (at most four). */
  number(count: number): number {
    if (this.index + count > this.bytes.length) throw new BluetoothParseError('truncated')
    let value = 0
    for (let offset = 0; offset < count; offset += 1) value += (this.bytes[this.index + offset] as number) * 2 ** (8 * offset)
    this.index += count
    return value
  }
  skip(count: number): void {
    this.number(count)
  }
}

/** Two's complement reading of an unsigned 16-bit value. */
function signed16(value: number): number {
  return (value << 16) >> 16
}

/** Counters that roll over at 16 bits: the distance from `previous` to `current`. */
function delta16(current: number, previous: number): number {
  return (current - previous) & 0xffff
}

function indoorBike(data: ArrayLike<number>): SensorReadings {
  const b = new Bytes(data)
  const flags = b.number(2)
  if ((flags & 0xe000) !== 0) throw new BluetoothParseError('reservedFlags')
  const reading: SensorReadings = {}
  if ((flags & 1) === 0) b.skip(2) // instantaneous speed
  if ((flags & 2) !== 0) b.skip(2)
  if ((flags & 4) !== 0) reading.cadence = b.number(2) / 2
  if ((flags & 8) !== 0) b.skip(2)
  if ((flags & 16) !== 0) b.skip(3)
  if ((flags & 32) !== 0) b.skip(2)
  if ((flags & 64) !== 0) {
    const power = signed16(b.number(2))
    if (power >= 0) reading.power = power
  }
  if ((flags & 128) !== 0) b.skip(2)
  if ((flags & 256) !== 0) {
    b.skip(2)
    b.skip(2)
    b.skip(1)
  }
  if ((flags & 512) !== 0) reading.heartRate = b.number(1)
  if ((flags & 1024) !== 0) b.skip(1)
  if ((flags & 2048) !== 0) b.skip(2)
  if ((flags & 4096) !== 0) b.skip(2)
  return reading
}

/**
 * The trainer's instantaneous speed in m/s from Indoor Bike Data: uint16 in 0.01 km/h, present when
 * the "more data" flag bit is clear. Kept apart from `indoorBike` so the ported readings stay as they were.
 */
function indoorBikeSpeed(data: ArrayLike<number>): number | undefined {
  const b = new Bytes(data)
  const flags = b.number(2)
  return (flags & 1) === 0 ? b.number(2) / 100 / 3.6 : undefined
}

function heartRate(data: ArrayLike<number>): number | undefined {
  const b = new Bytes(data)
  const flags = b.number(1)
  if ((flags & 0xe0) !== 0) throw new BluetoothParseError('reservedFlags')
  const value = b.number((flags & 1) === 0 ? 1 : 2)
  if ((flags & 8) !== 0) b.skip(2)
  if ((flags & 16) !== 0) {
    while (b.index < data.length) b.skip(2)
  }
  // Contact supported but not detected: the sensor reports no valid reading.
  return (flags & 6) === 4 ? undefined : value
}

interface CrankEvent {
  revolutions: number
  time: number
}

/** Cycling Power Measurement (0x2A63): power, and cadence from the crank counters when present. */
export class CyclingPower {
  private previous: CrankEvent | undefined

  reset(): void {
    this.previous = undefined
  }

  decode(data: ArrayLike<number>): SensorReadings {
    const b = new Bytes(data)
    const flags = b.number(2)
    if ((flags & 0xe000) !== 0) throw new BluetoothParseError('reservedFlags')
    const power = signed16(b.number(2))
    if ((flags & 1) !== 0) b.skip(1)
    if ((flags & 4) !== 0) b.skip(2)
    if ((flags & 16) !== 0) {
      b.skip(4)
      b.skip(2)
    }
    let crank: CrankEvent | undefined
    if ((flags & 32) !== 0) crank = { revolutions: b.number(2), time: b.number(2) }
    for (const [bit, count] of [
      [6, 4],
      [7, 4],
      [8, 3],
      [9, 2],
      [10, 2],
      [11, 2],
    ] as const) {
      if ((flags & (1 << bit)) !== 0) b.skip(count)
    }
    let cadence: number | undefined
    if (crank !== undefined && this.previous !== undefined) {
      const ticks = delta16(crank.time, this.previous.time)
      const turns = delta16(crank.revolutions, this.previous.revolutions)
      if (ticks > 0) cadence = (turns * 60 * 1024) / ticks
    }
    // Only a packet that parsed completely moves the baseline.
    if (crank !== undefined) this.previous = crank
    return sensorReadings({ power: power >= 0 ? power : undefined, cadence })
  }
}

/**
 * A cadence sensor's CSC Measurement (0x2A5B): rpm from the cumulative crank revolutions and the
 * last crank event time (1/1024 s), both 16-bit counters that roll over. A packet with no new
 * revolution, as a sensor repeats while the rider coasts, keeps the last rpm until
 * `coastingSeconds` have passed since the last new revolution, then reads 0. Wheel data is
 * skipped: speed isn't used.
 */
export class CrankCadence {
  static readonly coastingSeconds = 3
  /**
   * Above this the counters jumped, as when the sensor restarts, rather than measured a pedal
   * stroke: the packet starts a new baseline instead of reading.
   */
  static readonly maximumRPM = 250
  /**
   * Longer than the 64 s the event time spans before it rolls over, so a revolution after a
   * longer gap can't be timed.
   */
  static readonly longestGapSeconds = 60

  private previous: CrankEvent | undefined
  /** When the last new revolution, or the first packet, arrived. */
  private lastRevolutionAt = -Infinity
  private rpm: number | undefined

  reset(): void {
    this.previous = undefined
    this.lastRevolutionAt = -Infinity
    this.rpm = undefined
  }

  /**
   * The rpm after this packet, received at `time` (seconds, monotonic); undefined until there is
   * one, such as on the first packet, one without crank data or one that starts a new baseline.
   */
  decode(data: ArrayLike<number>, time: number): number | undefined {
    const b = new Bytes(data)
    const flags = b.number(1)
    if ((flags & 0xfc) !== 0) throw new BluetoothParseError('reservedFlags')
    if ((flags & 1) !== 0) {
      b.skip(4)
      b.skip(2)
    }
    if ((flags & 2) === 0) return this.rpm
    const crank: CrankEvent = { revolutions: b.number(2), time: b.number(2) }
    const previous = this.previous
    this.previous = crank
    if (previous === undefined) {
      this.lastRevolutionAt = time
      return this.rpm
    }
    const turns = delta16(crank.revolutions, previous.revolutions)
    const ticks = delta16(crank.time, previous.time)
    if (turns === 0 || ticks === 0) {
      if (time - this.lastRevolutionAt >= CrankCadence.coastingSeconds) this.rpm = 0
      return this.rpm
    }
    const measured = (turns * 60 * 1024) / ticks
    const gap = time - this.lastRevolutionAt
    this.lastRevolutionAt = time
    if (!(measured <= CrankCadence.maximumRPM && gap < CrankCadence.longestGapSeconds)) {
      this.rpm = undefined
      return undefined
    }
    this.rpm = measured
    return this.rpm
  }
}

/**
 * Bounds-checked little-endian Bluetooth SIG measurement decoding. Malformed packets are
 * rejected in full, rather than publishing a partially decoded observation.
 */
export const BluetoothMeasurements = { indoorBike, indoorBikeSpeed, heartRate, CyclingPower, CrankCadence }

/** Where the cadence on display and in the recording comes from. */
export type CadenceSource = 'sensor' | 'trainer'

interface Observation {
  number: number
  time: number
}

type ObservationKey = 'power' | 'cadence' | 'heartRate' | 'sensorCadence' | 'speed'

/** How long a reading counts as current, and the window the displayed power is averaged over. */
const freshSeconds = 3

/**
 * Display observations expire independently; recording consumes only observations received
 * since the previous sampling tick, except a fresh cadence sensor's latest rpm (below). It never
 * fills gaps with a value that is no longer fresh.
 *
 * Cadence has two sources. A cadence sensor's readings win while they are fresh; otherwise the
 * trainer's cadence is used, so a sensor that goes quiet or disconnects never hides the
 * trainer's. While the sensor is fresh, a tick it sent no packet for records its latest rpm, so a
 * sensor slower than the tick doesn't leave cadence gaps.
 */
export class SensorObservationBuffer {
  private values = new Map<ObservationKey, Observation>()
  private pending: SensorReadings = {}
  private powerWindow: Observation[] = []

  receive(readings: SensorReadings, time: number): void {
    if (readings.power !== undefined) {
      this.values.set('power', { number: readings.power, time })
      this.powerWindow = this.powerWindow.filter((entry) => time - entry.time < freshSeconds)
      this.powerWindow.push({ number: readings.power, time })
      this.pending.power = readings.power
    }
    if (readings.cadence !== undefined) {
      this.values.set('cadence', { number: readings.cadence, time })
      this.pending.cadence = readings.cadence
    }
    if (readings.speed !== undefined) this.values.set('speed', { number: readings.speed, time })
    if (readings.heartRate !== undefined) {
      this.values.set('heartRate', { number: readings.heartRate, time })
      this.pending.heartRate = readings.heartRate
    }
  }

  /** A cadence sensor's rpm. */
  receiveSensorCadence(rpm: number, time: number): void {
    this.values.set('sensorCadence', { number: rpm, time })
  }

  private fresh(key: ObservationKey, time: number): number | undefined {
    const value = this.values.get(key)
    if (value === undefined || !(time >= value.time) || !(time - value.time < freshSeconds)) return undefined
    return value.number
  }

  /**
   * The source the cadence comes from at `time`: the sensor while its reading is fresh, else the
   * trainer while its reading is; undefined when neither has a fresh reading.
   */
  cadenceSource(time: number): CadenceSource | undefined {
    if (this.fresh('sensorCadence', time) !== undefined) return 'sensor'
    return this.fresh('cadence', time) !== undefined ? 'trainer' : undefined
  }

  display(time: number): SensorReadings {
    const window = this.powerWindow.filter((entry) => time >= entry.time && time - entry.time < freshSeconds)
    const power = window.length === 0 ? undefined : window.reduce((sum, entry) => sum + entry.number, 0) / window.length
    return sensorReadings({
      power,
      cadence: this.fresh('sensorCadence', time) ?? this.fresh('cadence', time),
      heartRate: this.fresh('heartRate', time),
      speed: this.fresh('speed', time),
    })
  }

  consume(time: number): SensorReadings {
    const fresh = this.display(time)
    let cadence: number | undefined
    switch (this.cadenceSource(time)) {
      case 'sensor':
        cadence = fresh.cadence
        break
      case 'trainer':
        cadence = this.pending.cadence
        break
      case undefined:
        cadence = undefined
    }
    const result = sensorReadings({
      power: fresh.power === undefined ? undefined : this.pending.power,
      cadence,
      heartRate: fresh.heartRate === undefined ? undefined : this.pending.heartRate,
    })
    this.pending = {}
    return result
  }

  clearTrainer(): void {
    this.values.delete('power')
    this.powerWindow = []
    this.values.delete('cadence')
    this.values.delete('speed')
    delete this.pending.power
    delete this.pending.cadence
  }

  clearHeartRate(): void {
    this.values.delete('heartRate')
    delete this.pending.heartRate
  }

  clearCadenceSensor(): void {
    this.values.delete('sensorCadence')
  }
}

/**
 * Reconnect policy for the sensor transport. Released sensors stay released until resumed, and a
 * connection timeout only applies to the attempt that started it. Devices are told apart by their
 * identifier (the `BluetoothDevice.id`).
 */
export class SensorConnectionLifecycle {
  private isSuspended = false
  private attempts = new Map<string, number>()
  private lastAttempt = 0
  private timedOut = new Set<string>()

  get suspended(): boolean {
    return this.isSuspended
  }

  suspend(): void {
    this.isSuspended = true
    this.attempts.clear()
  }

  resume(): void {
    this.isSuspended = false
  }

  beginAttempt(id: string): number {
    this.lastAttempt += 1
    this.attempts.set(id, this.lastAttempt)
    return this.lastAttempt
  }

  endAttempt(id: string): void {
    this.attempts.delete(id)
  }

  /**
   * Recovery hints survive retry, suspension and radio-state changes. Only a real connection or
   * an explicit pairing change clears them.
   */
  markTimeout(id: string, attempt: number): boolean {
    if (!this.timeoutApplies(id, attempt)) return false
    this.timedOut.add(id)
    return true
  }

  hasTimedOut(id: string): boolean {
    return this.timedOut.has(id)
  }

  deviceConnected(id: string): void {
    this.endAttempt(id)
    this.timedOut.delete(id)
  }

  forget(id: string): void {
    this.endAttempt(id)
    this.timedOut.delete(id)
  }

  timeoutApplies(id: string, attempt: number): boolean {
    return this.attempts.get(id) === attempt
  }
}

/** The kinds of device a household pairs: one of each, shared by every rider. */
export type SensorRole = 'trainer' | 'heartRate' | 'cadence' | 'shifter'
export const sensorRoles: readonly SensorRole[] = ['trainer', 'heartRate', 'cadence', 'shifter']

/**
 * Trainers and sensors in words and rules: what a device row says about its connection, and what
 * can be paired or forgotten. During a ride only a missing heart rate strap or cadence sensor can
 * be paired: the trainer and every paired device stay the ride's.
 */
export const SensorPairing = {
  /** Whether a found device of `role` can be paired now. */
  canPair(role: SensorRole, riding: boolean, paired: boolean): boolean {
    return !(riding && (role === 'trainer' || paired))
  },

  /** Whether a paired device can be forgotten now. */
  canForget(riding: boolean): boolean {
    return !riding
  },

  /** The row's name when nothing of `role` is paired. */
  unpairedName(role: SensorRole): string {
    switch (role) {
      case 'trainer':
        return 'No trainer paired'
      case 'heartRate':
        return 'No strap paired'
      case 'cadence':
        return 'No cadence sensor paired'
      case 'shifter':
        return 'No shifter paired'
    }
  },

  /**
   * The row's connection word and the note under the name, from the device's reported state such
   * as "Disconnected · Reconnecting". Without a cadence sensor, a trainer that reports cadence
   * covers it.
   */
  connection(
    role: SensorRole,
    state: string | undefined,
    cadenceSensorPaired: boolean,
    trainerReportsCadence: boolean,
  ): { word: string; note: string } {
    const fromTrainer = role === 'cadence' && !cadenceSensorPaired && trainerReportsCadence
    const text = fromTrainer ? 'Connected · Cadence from your trainer' : (state ?? 'Disconnected')
    const [word = text, ...rest] = text.split(' · ')
    return { word, note: rest.join(' · ') }
  },

  /** Under the trainer's name: whether openHammy can hold its targets. */
  controlLine(controllable: boolean): string {
    return controllable ? 'Target-power control supported' : 'Read-only · Not controlling resistance'
  },
}

// MARK: Policy of the Bluetooth adapter, as pure functions

/** Services and characteristics, as their 16-bit Bluetooth SIG numbers. */
export const bluetoothServices = {
  fitnessMachine: 0x1826,
  cyclingPower: 0x1818,
  heartRate: 0x180d,
  cyclingSpeedAndCadence: 0x1816,
} as const

export const bluetoothCharacteristics = {
  indoorBikeData: 0x2ad2,
  cyclingPowerMeasurement: 0x2a63,
  heartRateMeasurement: 0x2a37,
  cscMeasurement: 0x2a5b,
  fitnessMachineFeature: 0x2acc,
  supportedResistanceLevelRange: 0x2ad6,
  supportedPowerRange: 0x2ad8,
  controlPoint: 0x2ad9,
  fitnessMachineStatus: 0x2ada,
} as const

/** Fitness Machine and Cycling Power (trainers), Heart Rate, and Cycling Speed and Cadence. */
export const sensorServices: readonly number[] = [
  bluetoothServices.fitnessMachine,
  bluetoothServices.cyclingPower,
  bluetoothServices.heartRate,
  bluetoothServices.cyclingSpeedAndCadence,
]

/** Every characteristic the adapter looks for on a device's services. */
export const sensorCharacteristics: readonly number[] = Object.values(bluetoothCharacteristics)

/** How long a connection attempt may take before the device is reported as timed out. */
export const connectTimeoutSeconds = 12
/** The wait before searching for a dropped device again. */
export const reconnectDelaySeconds = 3

/** Runs `action` after `seconds`; the adapter's timer, and a scripted one in tests. */
export type Schedule = (seconds: number, action: () => void) => void

/** The roles a device offers, from the services it advertises. */
export function rolesOffered(services: readonly number[]): SensorRole[] {
  const roles: SensorRole[] = []
  if (services.includes(bluetoothServices.fitnessMachine) || services.includes(bluetoothServices.cyclingPower)) {
    roles.push('trainer')
  }
  if (services.includes(bluetoothServices.heartRate)) roles.push('heartRate')
  if (services.includes(bluetoothServices.cyclingSpeedAndCadence)) roles.push('cadence')
  return roles
}

/** The paired device of each role, by identifier. */
export type ChosenDevices = Partial<Record<SensorRole, string>>

export interface CharacteristicPlan {
  /** The trainer's control point: its indications are turned on and responses expected. */
  controlPoint: boolean
  /** A trainer capability characteristic: read once. */
  read: boolean
  /** A measurement or status characteristic: its notifications are turned on. */
  notify: boolean
}

/**
 * What to do with a characteristic found on `deviceId`. A trainer may also offer cadence (CSC);
 * it is only used when paired as the cadence sensor.
 */
export function planCharacteristic(
  uuid: number,
  properties: { notify: boolean },
  deviceId: string,
  chosen: ChosenDevices,
): CharacteristicPlan {
  const isTrainer = chosen.trainer === deviceId
  const controlPoint = isTrainer && uuid === bluetoothCharacteristics.controlPoint
  const read =
    isTrainer &&
    (uuid === bluetoothCharacteristics.fitnessMachineFeature ||
      uuid === bluetoothCharacteristics.supportedResistanceLevelRange ||
      uuid === bluetoothCharacteristics.supportedPowerRange)
  const skipped = uuid === bluetoothCharacteristics.cscMeasurement && chosen.cadence !== deviceId
  const notify =
    !skipped && properties.notify && uuid !== bluetoothCharacteristics.controlPoint
  return { controlPoint, read, notify }
}

/** What a value update means to the ride. */
export type MeasurementKind =
  | 'indoorBike'
  | 'cyclingPower'
  | 'heartRate'
  | 'crankCadence'
  | 'features'
  | 'powerRange'
  | 'resistanceRange'
  | 'controlPointResponse'
  | 'machineStatus'

/**
 * Which paired device a value update belongs to, from the characteristic it came from: heart rate
 * and cadence values count only from the strap or sensor paired for them, everything else only
 * from the paired trainer. Anything else is ignored (undefined).
 */
export function routeValue(uuid: number, deviceId: string, chosen: ChosenDevices): MeasurementKind | undefined {
  if (uuid === bluetoothCharacteristics.heartRateMeasurement) {
    return chosen.heartRate === deviceId ? 'heartRate' : undefined
  }
  if (uuid === bluetoothCharacteristics.cscMeasurement) {
    return chosen.cadence === deviceId ? 'crankCadence' : undefined
  }
  if (chosen.trainer !== deviceId) return undefined
  switch (uuid) {
    case bluetoothCharacteristics.controlPoint:
      return 'controlPointResponse'
    case bluetoothCharacteristics.fitnessMachineStatus:
      return 'machineStatus'
    case bluetoothCharacteristics.fitnessMachineFeature:
      return 'features'
    case bluetoothCharacteristics.supportedPowerRange:
      return 'powerRange'
    case bluetoothCharacteristics.supportedResistanceLevelRange:
      return 'resistanceRange'
    case bluetoothCharacteristics.indoorBikeData:
      return 'indoorBike'
    case bluetoothCharacteristics.cyclingPowerMeasurement:
      return 'cyclingPower'
    default:
      return undefined
  }
}

/** The role a notification-state change on `uuid` is about. */
export function roleOfCharacteristic(uuid: number): SensorRole {
  switch (uuid) {
    case bluetoothCharacteristics.heartRateMeasurement:
      return 'heartRate'
    case bluetoothCharacteristics.cscMeasurement:
      return 'cadence'
    default:
      return 'trainer'
  }
}

/** The words a device row shows for its connection. */
export const connectionStates = {
  connecting: 'Connecting',
  connected: 'Connected',
  disconnected: 'Disconnected',
  reconnecting: 'Disconnected · Reconnecting',
  timedOut: 'Connection timed out · Wake the sensor and close other cycling apps',
} as const

/** The state after a dropout: a released (suspended) sensor stays released and doesn't reconnect. */
export function disconnectedState(suspended: boolean): string {
  return suspended ? connectionStates.disconnected : connectionStates.reconnecting
}

/**
 * The state while searching for a paired device again. A device that timed out keeps saying so,
 * as its recovery hint must outlive a retry: undefined means leave the state as it is.
 */
export function searchingState(hasTimeoutHint: boolean): string | undefined {
  return hasTimeoutHint ? undefined : connectionStates.connecting
}

export interface ConnectAttemptEffects {
  /** A started trainer ride needs the connections to outlive the foreground. */
  holdsForRide(): boolean
  /** The attempt timed out and was still the current one. */
  timedOut(): void
  /** Give up on the pending connection. */
  cancelConnection(): void
}

/**
 * Starts a connection attempt and its 12 s timeout. A timeout only applies to the attempt that
 * started it. During a ride a pending connection is kept rather than cancelled: it has no expiry
 * and may just have succeeded.
 */
export function beginConnectAttempt(
  lifecycle: SensorConnectionLifecycle,
  deviceId: string,
  schedule: Schedule,
  effects: ConnectAttemptEffects,
): number {
  const attempt = lifecycle.beginAttempt(deviceId)
  schedule(connectTimeoutSeconds, () => {
    if (!lifecycle.markTimeout(deviceId, attempt)) return
    effects.timedOut()
    if (effects.holdsForRide()) return
    effects.cancelConnection()
  })
  return attempt
}

export interface DisconnectPlan {
  /** Re-arm a pending connection at once. */
  reconnectNow: boolean
  /** Search for the device again after this many seconds; undefined for no search. */
  searchAfterSeconds: number | undefined
}

/**
 * What to do when a device dropped or failed to connect. A released (suspended) sensor stays
 * released. During a ride a dropped paired device is re-armed at once: a backgrounded page is only
 * guaranteed to run for the callback that reported the dropout.
 */
export function planDisconnect(
  lifecycle: SensorConnectionLifecycle,
  deviceId: string,
  device: { holdsForRide: boolean; isPaired: boolean; isDisconnected: boolean },
): DisconnectPlan {
  lifecycle.endAttempt(deviceId)
  if (lifecycle.suspended) return { reconnectNow: false, searchAfterSeconds: undefined }
  return {
    reconnectNow: device.holdsForRide && device.isDisconnected && device.isPaired,
    searchAfterSeconds: reconnectDelaySeconds,
  }
}

/** What a value update changed, for the adapter to publish. */
export interface ValueOutcome {
  /** The packet was malformed or ignored: nothing became a reading. */
  accepted: boolean
  /** Power the trainer reported, as a receipt event (a new ride can't start from old power). */
  trainerPower: number | undefined
}

/**
 * The ride's sensor streams: the decoders, the observation buffer, and the rules between them.
 * The trainer reports power and cadence through Fitness Machine (Indoor Bike Data) and, for
 * power-meter-only trainers, Cycling Power. Cycling Power is dropped for 3 s after Indoor Bike
 * Data has carried the same kind of value, so a trainer offering both is not counted twice.
 * Malformed packets never become readings. Freshness still expires.
 */
export class SensorStreams {
  readonly buffer = new SensorObservationBuffer()
  private cyclingPower = new BluetoothMeasurements.CyclingPower()
  private crankCadence = new BluetoothMeasurements.CrankCadence()
  private fitnessMachinePowerTime = -Infinity
  private fitnessMachineCadenceTime = -Infinity
  /** The trainer has sent a cadence reading on this connection, so bail-out can judge on cadence. */
  trainerReportsCadence = false
  /** The paired cadence sensor has measured cadence on this connection. */
  cadenceSensorReports = false

  /** Applies a measurement received at `now` (seconds, monotonic). */
  receive(kind: MeasurementKind, data: ArrayLike<number>, now: number): ValueOutcome {
    try {
      switch (kind) {
        case 'heartRate': {
          const value = BluetoothMeasurements.heartRate(data)
          if (value === undefined) this.buffer.clearHeartRate()
          else this.buffer.receive({ heartRate: value }, now)
          return { accepted: true, trainerPower: undefined }
        }
        case 'crankCadence': {
          const rpm = this.crankCadence.decode(data, now)
          if (rpm !== undefined) {
            this.buffer.receiveSensorCadence(rpm, now)
            this.cadenceSensorReports = true
          }
          return { accepted: true, trainerPower: undefined }
        }
        case 'indoorBike': {
          const value = BluetoothMeasurements.indoorBike(data)
          if (value.power !== undefined) this.fitnessMachinePowerTime = now
          if (value.cadence !== undefined) this.fitnessMachineCadenceTime = now
          const speed = BluetoothMeasurements.indoorBikeSpeed(data)
          if (speed !== undefined) this.buffer.receive({ speed }, now)
          return this.receiveTrainer(value, now)
        }
        case 'cyclingPower': {
          const value = this.cyclingPower.decode(data)
          if (now - this.fitnessMachinePowerTime < freshSeconds) delete value.power
          if (now - this.fitnessMachineCadenceTime < freshSeconds) delete value.cadence
          return this.receiveTrainer(value, now)
        }
        default:
          return { accepted: false, trainerPower: undefined }
      }
    } catch (error) {
      if (error instanceof BluetoothParseError) return { accepted: false, trainerPower: undefined }
      throw error
    }
  }

  private receiveTrainer(value: SensorReadings, now: number): ValueOutcome {
    this.buffer.receive(sensorReadings({ power: value.power, cadence: value.cadence }), now)
    if (value.cadence !== undefined) this.trainerReportsCadence = true
    return { accepted: true, trainerPower: value.power }
  }

  /** A device of `role` is gone: its readings and decoder state are dropped at once. */
  clear(role: SensorRole): void {
    switch (role) {
      case 'trainer':
        this.buffer.clearTrainer()
        this.cyclingPower.reset()
        this.fitnessMachinePowerTime = -Infinity
        this.fitnessMachineCadenceTime = -Infinity
        this.trainerReportsCadence = false
        break
      case 'heartRate':
        this.buffer.clearHeartRate()
        break
      case 'cadence':
        this.buffer.clearCadenceSensor()
        this.crankCadence.reset()
        this.cadenceSensorReports = false
        break
      case 'shifter':
        // A shifter has no readings: its presses are events, handled by the adapter.
        break
    }
  }

  /** The trainer or the cadence sensor reports cadence, so bail-out can judge on cadence. */
  reportsCadence(now: number): boolean {
    return this.trainerReportsCadence || this.cadenceSensorReports || this.buffer.display(now).cadence !== undefined
  }
}
