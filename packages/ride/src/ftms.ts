// The trainer's Fitness Machine Service (FTMS) control, with no Bluetooth in it: the wire contract
// (what the bytes mean), what a trainer was found to support, and a state machine for the control
// point. Writes and indications come in and go out through a small interface and the clock is an
// injected scheduler, so the Web Bluetooth adapter and the tests drive it the same way.
//
// A successful response acknowledges a command, not achieved power or physically verified
// resistance.
//
// Ported from the Swift FTMSControl, TrainerControlSession and TrainerCapabilityStore.

export type FtmsErrorKind = 'malformed' | 'invalidRange' | 'refused'

export class FtmsError extends Error {
  readonly kind: FtmsErrorKind
  /** The result code a trainer refused with (2...5), for `refused`. */
  readonly code: number | undefined
  constructor(kind: FtmsErrorKind, code?: number) {
    super(kind === 'refused' ? `The trainer refused the command (result ${code})` : `FTMS ${kind}`)
    this.name = 'FtmsError'
    this.kind = kind
    this.code = code
  }
}

/** Fitness Machine Feature (0x2ACC): which machine and target settings the trainer supports. */
export interface Features {
  machine: number
  targets: number
}

function word(bytes: ArrayLike<number>, offset: number): number {
  let value = 0
  for (let index = 0; index < 4; index += 1) value += (bytes[offset + index] as number) * 2 ** (8 * index)
  return value
}

function int16(low: number, high: number): number {
  return ((low | (high << 8)) << 16) >> 16
}

function uint16(low: number, high: number): number {
  return low | (high << 8)
}

export function parseFeatures(bytes: ArrayLike<number>): Features {
  if (bytes.length !== 8) throw new FtmsError('malformed')
  return { machine: word(bytes, 0), targets: word(bytes, 4) }
}

export const supportsTargetPower = (features: Features): boolean => (features.targets & (1 << 3)) !== 0
export const supportsTargetResistance = (features: Features): boolean => (features.targets & (1 << 2)) !== 0
export const supportsSimulation = (features: Features): boolean => (features.targets & (1 << 13)) !== 0

/** Supported Power Range (0x2AD8), in watts. */
export interface PowerRange {
  minimum: number
  maximum: number
  increment: number
}

/** The lowest request on the grid that is not negative must exist, or the range is unusable. */
function validPowerRange(minimum: number, maximum: number, increment: number): boolean {
  return (
    minimum <= maximum &&
    maximum >= 0 &&
    increment > 0 &&
    minimum + Math.trunc((maximum - minimum) / increment) * increment >= 0
  )
}

export function parsePowerRange(bytes: ArrayLike<number>): PowerRange {
  if (bytes.length !== 6) throw new FtmsError('malformed')
  const minimum = int16(bytes[0] as number, bytes[1] as number)
  const maximum = int16(bytes[2] as number, bytes[3] as number)
  const increment = uint16(bytes[4] as number, bytes[5] as number)
  if (!validPowerRange(minimum, maximum, increment)) throw new FtmsError('invalidRange')
  return { minimum, maximum, increment }
}

function isInteger(value: unknown, low: number, high: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new FtmsError('malformed')
  return value as Record<string, unknown>
}

/** A saved range is validated before reuse, as bytes from the trainer are. */
export function decodePowerRange(json: unknown): PowerRange {
  const values = record(json)
  const { minimum, maximum, increment } = values
  if (
    !isInteger(minimum, -32768, 32767) ||
    !isInteger(maximum, 0, 32767) ||
    !isInteger(increment, 1, 65535) ||
    !validPowerRange(minimum, maximum, increment)
  ) {
    throw new FtmsError('invalidRange')
  }
  return { minimum, maximum, increment }
}

/**
 * The request for `watts`: held within the trainer's range and on its grid. ERG requests are
 * nonnegative, even when the signed wire range starts below zero.
 */
export function clampPower(range: PowerRange, watts: number): number {
  const { minimum, maximum, increment } = range
  const safe = Number.isFinite(watts) ? watts : minimum
  const bounded = Math.min(maximum, Math.max(minimum, safe))
  const steps = Math.round((bounded - minimum) / increment)
  const maximumSteps = Math.trunc((maximum - minimum) / increment)
  const minimumSteps = watts >= 0 ? Math.ceil((Math.max(0, minimum) - minimum) / increment) : 0
  return minimum + Math.min(maximumSteps, Math.max(minimumSteps, steps)) * increment
}

/**
 * Supported Resistance Level Range (0x2AD6): sint16 minimum and maximum, uint16 increment, all
 * unitless with resolution 0.1. Only the lowest level that Set Target Resistance Level (a uint8
 * in 0.1 steps) can carry is kept, with the highest level and the step between levels that virtual gears are
 * mapped onto. A range saved before gears has only `lowest`.
 */
export interface ResistanceRange {
  /** The lowest nonnegative level on the trainer's grid, in 0.1 steps. */
  lowest: number
  /** The highest level Set Target Resistance Level can carry, in 0.1 steps. */
  highest?: number
  /** The step between the trainer's levels, in 0.1 steps. */
  increment?: number
}

export function parseResistanceRange(bytes: ArrayLike<number>): ResistanceRange {
  if (bytes.length !== 6) throw new FtmsError('malformed')
  const minimum = int16(bytes[0] as number, bytes[1] as number)
  const maximum = int16(bytes[2] as number, bytes[3] as number)
  const increment = uint16(bytes[4] as number, bytes[5] as number)
  if (!(minimum <= maximum && increment > 0)) throw new FtmsError('invalidRange')
  const steps = minimum >= 0 ? 0 : Math.trunc((-minimum + increment - 1) / increment)
  const level = minimum + steps * increment
  if (!(level <= maximum && level <= 255)) throw new FtmsError('invalidRange')
  return { lowest: level, highest: Math.min(255, maximum), increment }
}

/** How a trainer leaves ERG so the rider sets the resistance (the 20-minute test's free effort). */
export type FreeRideRelease =
  /**
   * Indoor Bike Simulation with no wind: a flat road, or the road steepness a virtual gear asks
   * for, `grade` in 0.01 % (0 when absent).
   */
  | { kind: 'simulation'; grade?: number }
  /** The lowest target resistance level, in 0.1 steps. */
  | { kind: 'resistance'; level: number }

/** What a trainer was found to support. Plain data, so it can be stored as JSON. */
export interface Capabilities {
  features?: Features
  range?: PowerRange
  resistance?: ResistanceRange
}

/** Target power is supported and the range to hold it in is known. */
export function controllable(capabilities: Capabilities): boolean {
  return capabilities.features !== undefined && supportsTargetPower(capabilities.features) && capabilities.range !== undefined
}

/** Simulation when supported, otherwise the lowest resistance level; undefined when neither is. */
export function freeRideRelease(capabilities: Capabilities): FreeRideRelease | undefined {
  const { features, resistance } = capabilities
  if (features === undefined) return undefined
  if (supportsSimulation(features)) return { kind: 'simulation' }
  if (supportsTargetResistance(features) && resistance !== undefined) return { kind: 'resistance', level: resistance.lowest }
  return undefined
}

/** A free effort needs a release only when ERG can hold the rider; a read-only trainer never does. */
export function supportsFreeEffort(capabilities: Capabilities): boolean {
  return !controllable(capabilities) || freeRideRelease(capabilities) !== undefined
}

/** Saved capabilities, validated: a corrupt entry throws rather than reaching the trainer. */
export function decodeCapabilities(json: unknown): Capabilities {
  const values = record(json)
  const capabilities: Capabilities = {}
  if (values.features !== undefined) {
    const features = record(values.features)
    if (!isInteger(features.machine, 0, 0xffffffff) || !isInteger(features.targets, 0, 0xffffffff)) {
      throw new FtmsError('malformed')
    }
    capabilities.features = { machine: features.machine, targets: features.targets }
  }
  if (values.range !== undefined) capabilities.range = decodePowerRange(values.range)
  if (values.resistance !== undefined) {
    const resistance = record(values.resistance)
    if (!isInteger(resistance.lowest, 0, 255)) throw new FtmsError('invalidRange')
    const stored: ResistanceRange = { lowest: resistance.lowest }
    if (resistance.highest !== undefined) {
      if (!isInteger(resistance.highest, resistance.lowest, 255)) throw new FtmsError('invalidRange')
      stored.highest = resistance.highest
    }
    if (resistance.increment !== undefined) {
      if (!isInteger(resistance.increment, 1, 0xffff)) throw new FtmsError('invalidRange')
      stored.increment = resistance.increment
    }
    capabilities.resistance = stored
  }
  return capabilities
}

/** Fitness Machine Status: Control Permission Lost has no parameters. */
export function controlPermissionLost(bytes: ArrayLike<number>): boolean {
  return bytes.length === 1 && bytes[0] === 0xff
}

export const requestControl: readonly number[] = [0x00]

export function targetPower(watts: number, range: PowerRange): number[] {
  const value = clampPower(range, watts) & 0xffff
  return [0x05, value & 255, value >> 8]
}

/**
 * Set Indoor Bike Simulation Parameters (0x11): wind speed sint16 in 0.001 m/s, grade sint16 in
 * 0.01 %, rolling resistance uint8 in 0.0001 and wind resistance uint8 in 0.01 kg/m. The release
 * is a flat road with no wind, crr 0.004 and cw 0.51 kg/m. Set Target Resistance Level (0x04)
 * carries a uint8 in 0.1 steps.
 */
/** Rolling resistance (0.0001) and wind resistance (0.01 kg/m) of the simulated road, shared with the virtual gears' maths. */
export const simulationRollingResistance = 40
export const simulationWindResistance = 51

export function releaseCommand(release: FreeRideRelease): number[] {
  switch (release.kind) {
    case 'simulation': {
      const grade = Math.max(-32768, Math.min(32767, Math.round(release.grade ?? 0))) & 0xffff
      return [0x11, 0, 0, grade & 255, grade >> 8, simulationRollingResistance, simulationWindResistance]
    }
    case 'resistance':
      return [0x04, release.level]
  }
}

/** Checks a Control Point indication (`0x80`, opcode, result): throws unless it is a success for `opcode`. */
export function parseResponse(bytes: ArrayLike<number>, opcode: number): void {
  const result = bytes[2] as number
  if (bytes.length !== 3 || bytes[0] !== 0x80 || bytes[1] !== opcode || !(result >= 1 && result <= 5)) {
    throw new FtmsError('malformed')
  }
  if (result !== 1) throw new FtmsError('refused', result)
}

// MARK: Remembered capabilities

/** Where capabilities are kept: IndexedDB in the browser, a map in tests. */
export interface CapabilityStorage {
  get(key: string): Promise<string | undefined>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
}

/**
 * What each paired trainer was found to support (target power, its range, how it releases ERG),
 * remembered by the trainer's identity so a ride knows before the trainer has answered again.
 * Unpairing forgets it.
 */
export class TrainerCapabilityStore {
  private readonly storage: CapabilityStorage

  constructor(storage: CapabilityStorage) {
    this.storage = storage
  }

  private static key(trainer: string): string {
    return `trainerCapabilities.${trainer}`
  }

  async save(capabilities: Capabilities, trainer: string): Promise<void> {
    await this.storage.set(TrainerCapabilityStore.key(trainer), JSON.stringify(capabilities))
  }

  /** The trainer's remembered capabilities; none for an unknown, unpaired or corrupt entry. */
  async capabilities(trainer: string | undefined): Promise<Capabilities> {
    if (trainer === undefined) return {}
    const text = await this.storage.get(TrainerCapabilityStore.key(trainer))
    if (text === undefined) return {}
    try {
      return decodeCapabilities(JSON.parse(text))
    } catch {
      return {}
    }
  }

  async forget(trainer: string): Promise<void> {
    await this.storage.remove(TrainerCapabilityStore.key(trainer))
  }
}

// MARK: The control point as a queue

/** Control granted, lost or a failed command, for the ride's journal. */
export type ControlEventKind = 'controlGranted' | 'controlLost' | 'commandFailed'

/**
 * The transport under a `TrainerControlSession`: the trainer's link and capabilities, the
 * control point, and what the session asks of it. The Web Bluetooth adapter is one; tests use a
 * scripted one.
 */
export interface TrainerControlLink {
  readonly trainerConnected: boolean
  readonly capabilities: Capabilities
  /** The control point can take a write now. */
  readonly controlPointReady: boolean
  /**
   * The control point is still being set up (its indications aren't on yet), so a command waits
   * for it, and setting it up has a deadline.
   */
  readonly awaitsControlPoint: boolean
  /**
   * Writes one command to the control point. `generation` identifies it: a response or a timeout
   * for an older generation is stale.
   */
  write(bytes: readonly number[], generation: number): void
  /**
   * Drops the trainer's connection after control that was held failed: a new connection starts
   * from the floor with a fresh control request.
   */
  dropConnection(): void
  /** Retrying in place: turns the control point's indications on again if they aren't. */
  reenableControlPoint(): void
  /** Control granted, lost or a failed command, for the ride's journal. */
  controlEvent(kind: ControlEventKind): void
  /** The session's published state (grant, failure, last written command) is about to change. */
  controlStateWillChange(): void
  /** The control grant changed, which the ride reconciles on its next turn. */
  controlGrantChanged(): void
}

/** A command the ride sends. */
export type TrainerCommand = { kind: 'power'; watts: number } | { kind: 'release'; release: FreeRideRelease }

/**
 * The trainer's response: true when it accepted the command, false when it refused, failed or
 * didn't answer, and null when the command was dropped before it was written.
 */
export type CommandResult = boolean | null

interface Queued {
  command: TrainerCommand
  completion: (result: CommandResult) => void
}

/**
 * The trainer's FTMS control point as a queue: control is requested before any command, only one
 * command awaits a response at a time and the newest target replaces one still waiting. A
 * command the trainer refuses or doesn't answer in 5 s fails: with control held the connection is
 * dropped, so the trainer can't keep holding a possibly high target; without it (another app
 * holds control) the request is retried in place after 15, 30, then every 60 s while measured
 * power keeps flowing.
 */
export class TrainerControlSession {
  /** How long a command, or setting up the control point, may take before it fails. */
  static readonly responseSeconds = 5
  /** The first wait before retrying a refused control request; it doubles up to `maximumRetry`. */
  static readonly firstRetry = 15
  static readonly maximumRetry = 60

  private readonly link: TrainerControlLink
  private readonly schedule: (seconds: number, action: () => void) => void

  /** The trainer granted control on this connection. */
  private isGranted = false
  /** Why control is failing right now, such as "Trainer refused or failed a command · …". */
  private currentFailure: string | undefined
  /**
   * Set while a control failure is being handled (until the retry or reconnect); no new command
   * should be queued meanwhile.
   */
  private isBlocked = false
  /** The watts of the last target written, clamped to the trainer's range. */
  private writtenWatts: number | undefined
  /** The last free-effort release written. */
  private writtenRelease: FreeRideRelease | undefined
  /** The opcode of the command awaiting a response, if one is. */
  private opcode: number | undefined
  /** The generation of the latest write; responses and timeouts for older ones are stale. */
  private writeGeneration = 0
  /** The wait before the next in-place retry of a refused request. */
  private delay: number = TrainerControlSession.firstRetry
  /** The ride has sent a command on this connection. */
  private rideControl = false
  private retryGeneration = 0
  private pending: Queued | undefined
  private current: Queued | undefined

  constructor(link: TrainerControlLink, schedule: (seconds: number, action: () => void) => void) {
    this.link = link
    this.schedule = schedule
  }

  get granted(): boolean {
    return this.isGranted
  }
  get failure(): string | undefined {
    return this.currentFailure
  }
  get blocked(): boolean {
    return this.isBlocked
  }
  get lastWrittenWatts(): number | undefined {
    return this.writtenWatts
  }
  get lastWrittenRelease(): FreeRideRelease | undefined {
    return this.writtenRelease
  }
  get awaitedOpcode(): number | undefined {
    return this.opcode
  }
  get generation(): number {
    return this.writeGeneration
  }
  get retryDelay(): number {
    return this.delay
  }

  /** Queues `command`; it replaces a command still waiting to be written. */
  send(command: TrainerCommand, completion: (result: CommandResult) => void): void {
    this.enqueue({ command, completion })
  }

  private enqueue(queued: Queued): void {
    const link = this.link
    if (!link.trainerConnected || !controllable(link.capabilities)) return
    link.controlStateWillChange()
    this.rideControl = true
    this.pending = queued
    if (link.awaitsControlPoint) {
      const generation = this.writeGeneration
      this.schedule(TrainerControlSession.responseSeconds, () => {
        if (
          generation !== this.writeGeneration ||
          !this.rideControl ||
          !link.trainerConnected ||
          !link.awaitsControlPoint ||
          this.isBlocked
        ) {
          return
        }
        this.fail('Trainer control setup timed out · Retrying')
      })
    }
    this.drain()
  }

  /** The control point's indications are on: a waiting command is written. */
  controlPointReady(): void {
    this.drain()
  }

  /**
   * Writes the next command once nothing awaits a response: the control request until control is
   * granted, then the waiting command.
   */
  private drain(): void {
    const link = this.link
    const range = link.capabilities.range
    if (
      !this.rideControl ||
      this.isBlocked ||
      !link.trainerConnected ||
      !controllable(link.capabilities) ||
      range === undefined ||
      this.opcode !== undefined ||
      this.pending === undefined ||
      !link.controlPointReady
    ) {
      return
    }
    link.controlStateWillChange()
    let bytes: readonly number[]
    if (!this.isGranted) {
      bytes = requestControl
    } else {
      const next = this.pending
      this.current = next
      this.pending = undefined
      switch (next.command.kind) {
        case 'power':
          bytes = targetPower(next.command.watts, range)
          this.writtenWatts = clampPower(range, next.command.watts)
          break
        case 'release':
          bytes = releaseCommand(next.command.release)
          this.writtenRelease = next.command.release
          break
      }
    }
    this.opcode = bytes[0]
    this.writeGeneration += 1
    const generation = this.writeGeneration
    link.write(bytes, generation)
    this.schedule(TrainerControlSession.responseSeconds, () => {
      if (generation !== this.writeGeneration || this.opcode === undefined) return
      this.fail('Trainer command timed out · Retrying')
    })
  }

  /** The trainer's response on the control point. */
  handleResponse(bytes: ArrayLike<number>): void {
    const expected = this.opcode
    if (expected === undefined) return
    this.link.controlStateWillChange()
    try {
      parseResponse(bytes, expected)
    } catch (error) {
      if (!(error instanceof FtmsError)) throw error
      this.fail('Trainer refused or failed a command · Close other cycling apps · Retrying')
      return
    }
    this.opcode = undefined
    this.writeGeneration += 1
    this.currentFailure = undefined
    if (expected === 0) {
      this.setGranted(true)
      this.delay = TrainerControlSession.firstRetry
      this.link.controlEvent('controlGranted')
    } else {
      const command = this.current
      this.current = undefined
      command?.completion(true)
    }
    this.drain()
  }

  /** A command failed: refused, unanswered, unwritable, or control was taken away. */
  fail(message: string): void {
    const link = this.link
    link.controlStateWillChange()
    const hadControl = this.isGranted
    this.isBlocked = true
    this.currentFailure = message
    link.controlEvent('commandFailed')
    this.invalidate()
    // Do not retain a possibly high target under an owned but failed control session. A new
    // connection invalidates late responses and re-requests the floor first.
    if (hadControl) {
      link.dropConnection()
      return
    }
    // Control was never granted, e.g. another app holds it: stay connected and retry in place.
    const wait = this.delay
    this.delay = Math.min(wait * 2, TrainerControlSession.maximumRetry)
    this.retryGeneration += 1
    const generation = this.retryGeneration
    this.schedule(wait, () => {
      if (generation !== this.retryGeneration || !this.isBlocked) return
      this.retry()
    })
  }

  /** Retries over the existing connection; measured power keeps flowing meanwhile. */
  private retry(): void {
    this.link.controlStateWillChange()
    this.isBlocked = false
    this.link.reenableControlPoint()
    if (this.pending !== undefined) this.enqueue(this.pending)
  }

  /**
   * Control is gone (the trainer disconnected, Bluetooth went off, or a command failed): late
   * responses are stale, the written command fails and the waiting one is dropped.
   */
  invalidate(): void {
    this.link.controlStateWillChange()
    this.writeGeneration += 1
    this.opcode = undefined
    if (this.isGranted) this.link.controlEvent('controlLost')
    this.setGranted(false)
    const current = this.current
    const pending = this.pending
    this.current = undefined
    this.pending = undefined
    current?.completion(false)
    pending?.completion(null)
  }

  /** The ride has ended or the trainer is gone: no command is sent until the next one. */
  endRideControl(): void {
    this.rideControl = false
  }

  /** A new connection to the trainer (or a newly paired one) starts unblocked, with the first retry wait. */
  reset(): void {
    this.link.controlStateWillChange()
    this.isBlocked = false
    this.delay = TrainerControlSession.firstRetry
  }

  private setGranted(value: boolean): void {
    if (this.isGranted === value) return
    this.isGranted = value
    this.link.controlGrantChanged()
  }
}
