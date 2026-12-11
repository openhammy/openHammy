// Test support for the ride screens: a ride made of a real workout clock but no Bluetooth, no timers and
// no journal. Nothing in the app imports it.
import { type LibraryWorkout, makeWorkout, profileOf, steady } from '@openhammy/domain'
import { type GearState, Signal } from '@openhammy/ride/engine'
import { HeartRateTrace } from '@openhammy/ride/heartRateTrace'
import { ErgRideControl, FreeEffortRelease } from '@openhammy/ride/erg'
import type { Capabilities, FreeRideRelease } from '@openhammy/ride/ftms'
import type { RideEventKind, RideSource } from '@openhammy/ride/recorder'
import { ReadOnlyRideDriver, type RideSnapshot } from '@openhammy/ride/runtime'
import type { CadenceSource, SensorReadings, SensorRole } from '@openhammy/ride/sensors'
import { TestClock } from '@openhammy/ride/testing'
import type { PairResult } from '@openhammy/ride/webBluetooth'
import type { RideEngineView } from './rideEngineView'
import type { RideSensors } from './rideHost'

const scriptedNames: Record<SensorRole, string> = {
  trainer: 'Scripted trainer',
  heartRate: 'Scripted strap',
  cadence: 'Scripted cadence sensor',
  shifter: 'Scripted shifter',
}

/** Three steps and 70 seconds: 20 s at 50% of FTP, 30 s at 70%, 20 s at 50%. */
export const shortWorkout: LibraryWorkout = {
  id: 'short-spin',
  name: 'Short Spin',
  focus: 'Endurance',
  detail: 'A very short ride for testing.',
  document: makeWorkout([steady(20, 0.5), steady(30, 0.7), steady(20, 0.5)]),
  test: null,
  openEnded: false,
  curated: false,
}

export const trainerCapabilities: Capabilities = {
  features: { machine: 0x4487, targets: 0x200c },
  range: { minimum: 30, maximum: 600, increment: 1 },
  resistance: { lowest: 0 },
}

/** What the screens read from the trainer and the sensors, set by hand. */
export class FakeSensors implements RideSensors {
  readonly notificationTicks = new Signal<void>()
  readonly trainerPowerObservations = new Signal<number>()
  readonly controlEvents = new Signal<RideEventKind>()
  readonly stateChanges = new Signal<void>()
  readonly changes = new Signal<void>()
  readonly shiftPresses = new Signal<number>()
  shifterNote: string | undefined = undefined
  supported = true
  canReconnectWithoutPicker = true
  reportsCadence = false
  bluetoothProblem: string | undefined = undefined
  trainerConnected = false
  capabilities: Capabilities = {}
  controlGranted = true
  controlBlocked = false
  controlFailure: string | undefined = undefined
  readings: SensorReadings = {}
  cadenceSource: CadenceSource | undefined = undefined
  trainerReportsCadence = false
  readonly names: Partial<Record<SensorRole, string>> = {}
  readonly connected = new Set<SensorRole>()
  readonly paired: SensorRole[] = []
  readonly reconnects: number[] = []
  /** What `pair` answers; a paired role gets `deviceNames[role]` and connects. */
  pairAnswer: PairResult | null = null
  restored = 0
  pickerNeeded = new Set<SensorRole>()

  isConnected(role: SensorRole): boolean {
    return this.connected.has(role)
  }
  pairedName(role: SensorRole): string | undefined {
    return this.names[role]
  }
  stateOf(role: SensorRole): string {
    return this.connected.has(role) ? 'Connected' : 'Disconnected'
  }
  needsPicker(role: SensorRole): boolean {
    return this.pickerNeeded.has(role)
  }
  async pair(role: SensorRole): Promise<PairResult> {
    this.paired.push(role)
    const answer = this.pairAnswer ?? { kind: 'paired' as const, id: role, name: scriptedNames[role] }
    if (answer.kind === 'paired') this.connect(role, answer.name)
    return answer
  }
  async restore(): Promise<void> {
    this.restored += 1
  }
  async reconnectRemembered(): Promise<void> {
    this.reconnects.push(this.reconnects.length)
  }
  /** A device is paired and connected. */
  connect(role: SensorRole, name: string): void {
    this.names[role] = name
    this.connected.add(role)
    if (role === 'trainer') {
      this.trainerConnected = true
      this.capabilities = trainerCapabilities
    }
    this.changes.send()
  }
  refresh(): void {}
  consumeReadings(): SensorReadings {
    return {}
  }
  disconnectAll(): void {
    this.trainerConnected = false
  }
  beginRide(): void {}
  endRide(): void {}
  setTarget(_watts: number, completion: (success: boolean) => void): void {
    completion(true)
  }
  release(_release: FreeRideRelease, completion: (success: boolean | null) => void): void {
    completion(true)
  }
}

/** An engine that runs the workout's own clock (a real `ReadOnlyRideDriver`) and is moved on by hand. */
export class FakeRideEngine implements RideEngineView {
  readonly clock = new TestClock()
  readonly driver: ReadOnlyRideDriver
  readonly changes = new Signal<void>()
  snapshot: RideSnapshot | null
  error: string | null = null
  recorder: RideEngineView['recorder'] = null
  erg: ErgRideControl | null = null
  freeEffortRelease = new FreeEffortRelease()
  energy: { kilocalories: number | undefined } = { kilocalories: undefined }
  heartRateTrace = new HeartRateTrace()
  powerTrace: number[] = []
  controlsResistance = true
  waitingForPedalling = false
  inFreeEffort = false
  coolDownStep: number | undefined = undefined
  gearState: GearState | undefined = undefined
  readonly shifts: number[] = []
  enteredSteps: number[] = [0]
  started = false
  ended = false
  savedPartial = 0
  coolDowns = 0
  readonly performed: number[] = []

  constructor(
    readonly workout: LibraryWorkout,
    readonly ftp: { watts: number } | null = { watts: 250 },
    readonly source: RideSource = 'trainer',
  ) {
    this.driver = new ReadOnlyRideDriver(profileOf(workout), ftp?.watts ?? null, this.clock.source)
    this.snapshot = this.driver.poll()
  }

  start(): void {
    this.started = true
    this.changes.send()
  }
  /** Moves the clock on and polls, as the engine's once-a-second tick does. */
  advance(seconds: number): void {
    this.clock.time += seconds
    this.snapshot = this.driver.poll()
    this.changes.send()
  }
  perform(action: (driver: ReadOnlyRideDriver) => RideSnapshot): void {
    this.snapshot = action(this.driver)
    this.performed.push(this.performed.length)
    this.changes.send()
  }
  shiftGear(delta: number): void {
    this.shifts.push(delta)
    if (this.gearState === undefined) return
    const gear = Math.min(this.gearState.count, Math.max(1, this.gearState.gear + delta))
    this.gearState = { ...this.gearState, gear, canShiftDown: gear > 1, canShiftUp: gear < this.gearState.count }
    this.changes.send()
  }
  startCoolDown(): void {
    this.coolDowns += 1
  }
  savePartialRide(): void {
    this.savedPartial += 1
  }
  end(): void {
    this.ended = true
    this.changes.send()
  }
  refresh(): void {
    this.snapshot = this.driver.poll()
    this.changes.send()
  }
}

/** Records what the screen wake lock is asked, and answers at once. */
export class FakeWakeLock {
  readonly calls: ('acquire' | 'release')[] = []
  async acquire(): Promise<void> {
    this.calls.push('acquire')
  }
  release(): void {
    this.calls.push('release')
  }
}

