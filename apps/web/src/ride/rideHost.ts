// The ride, from Preflight to Completion, as one small store the screens read. It owns what outlives
// any screen: the Bluetooth adapter (a trainer paired on Preflight is the one the ride uses), the
// engine of the ride in progress, the screen wake lock and the rides the journal holds. The screens
// only draw its state and call its methods; none of them starts a timer or a connection of its own.

import type { LibraryWorkout } from '@openhammy/domain/libraryWorkout'
import { RideEngine, type RideEngineOptions } from '@openhammy/ride/engine'
import type { CapabilityStorage } from '@openhammy/ride/ftms'
import type { RideHapticMoment } from '@openhammy/ride/haptics'
import { IndexedDbStorage, type IdbFactory } from '@openhammy/ride/indexedDbStorage'
import { RideJournal, type StoredRide, journalName, normalizeId } from '@openhammy/ride/journal'
import { type JournalStorage, MemoryJournalStorage } from '@openhammy/ride/journalStorage'
import { StorageJournalStore } from '@openhammy/ride/journalRecording'
import type { RideJournalStore } from '@openhammy/ride/recorder'
import { RideRecovery, type RecoveryRider } from '@openhammy/ride/recovery'
import type { SensorRole } from '@openhammy/ride/sensors'
import { type PairResult, type WebBluetoothSupport, WebBluetoothSensors, webBluetoothSupport } from '@openhammy/ride/webBluetooth'
import type { RideTrainer, Signal } from '@openhammy/ride/engine'
import { noteSavedRide } from '../profile/pendingSuggestions'
import { BrowserCapabilityStorage } from './capabilityStorage'
import type { FtpCondition } from './preflightChecks'
import { type FinishedRides, noFinishedRides } from './finishedRides'
import type { RideEngineView, RideSensorsView } from './rideEngineView'
import type { RiderFigures } from './rideModel'
import { vibrateForMoment } from './vibrate'
import { ScreenWakeLock } from './wakeLock'

/** The trainer and sensors as the host drives them: what `WebBluetoothSensors` is, and what a test stands in for. */
export interface RideSensors extends Omit<RideTrainer, 'readings'>, RideSensorsView {
  readonly supported: boolean
  readonly canReconnectWithoutPicker: boolean
  /** The trainer or a cadence sensor reports cadence, so ERG bail-out can judge on cadence. */
  readonly reportsCadence: boolean
  /** A Bluetooth problem worth telling the rider (Bluetooth being off), or undefined. */
  readonly bluetoothProblem: string | undefined
  /** A press on a paired Zwift controller: -1 shifts the virtual gear easier, +1 harder. */
  readonly shiftPresses: Signal<number>
  /** What to tell the rider about the paired shifter, such as that its firmware needs the Zwift app; undefined when nothing. */
  readonly shifterNote: string | undefined
  pair(role: SensorRole): Promise<PairResult>
  restore(): Promise<void>
  reconnectRemembered(): Promise<void>
  /** A role is paired but this page has no device for it: the chooser is needed. */
  needsPicker(role: SensorRole): boolean
}

/** What a ride is started from: the workout, the FTP the targets scale from and where it was started. */
export interface RideRequest {
  readonly workout: LibraryWorkout
  /** The plan entry the ride was started from (Today or Plan), recorded with the ride. */
  readonly planEntryId?: string | undefined
  /** The rider riding: the ride is journalled under them. */
  readonly riderId: string
  /** Whether the rider allows saving their heart rate with the ride; asked as each sample is taken. */
  readonly savesHeartRate: () => boolean
}

export interface ActiveRide {
  readonly engine: RideEngineView
  readonly request: RideRequest
  /** What the rider's profile adds to the board: their weight at the start, and the unit it is shown in. */
  readonly figures: RiderFigures
  /** The ride screen is out of the way, as a strip above the tab bar; the ride goes on. */
  readonly minimised: boolean
}

/** A ride that has ended and been saved on this device, for the Completion screen. */
export interface CompletedRide {
  readonly ride: StoredRide
  readonly workout: LibraryWorkout
  /** The browser has not confirmed that the ride is stored: its last writes failed, or are still unanswered. */
  readonly unconfirmed?: true
}

/** An interrupted ride offered at the next visit. */
export interface RecoveryOffer {
  readonly ride: StoredRide
  readonly riderId: string
  /** Named only when two riders share the device. */
  readonly ownerName: string | undefined
  /** Why saving or discarding it failed, when it did. */
  readonly error: string | undefined
}

export interface RideHostState {
  /** Preflight is open for this ride. */
  readonly preflight: RideRequest | null
  readonly ride: ActiveRide | null
  readonly completion: CompletedRide | null
  readonly recovery: RecoveryOffer | null
  /** Whether this browser can ride, and if not what to tell the rider. */
  readonly support: WebBluetoothSupport
  /** The role whose chooser is open. */
  readonly pairing: SensorRole | null
  /** What the last pairing said, when it did not pair. */
  readonly pairingMessage: string | null
  /** Bumped when something the screens read from the engine or the sensors changed. */
  readonly version: number
}

/** The parts of the page's `document` the host listens to: when the page is back in front, the ride is brought up to date. */
export interface HostDocument {
  readonly visibilityState: DocumentVisibilityState
  addEventListener(type: 'visibilitychange', listener: () => void): void
  removeEventListener(type: 'visibilitychange', listener: () => void): void
}

/** The part of the browser's `navigator.locks` the host uses. */
export interface RideLocks {
  request(name: string, options: { mode: 'exclusive' }, callback: () => Promise<void>): Promise<unknown>
  query(): Promise<{ held?: readonly { name?: string }[] }>
}

export interface RideHostOptions {
  readonly support?: WebBluetoothSupport
  readonly capabilityStorage?: CapabilityStorage
  /** The folder of a rider's ride journals. */
  readonly journalStorage?: (riderId: string) => JournalStorage
  readonly wakeLock?: Pick<ScreenWakeLock, 'acquire' | 'release'>
  /** Where a finished ride goes next (the app: the outbox that uploads it). */
  readonly finishedRides?: FinishedRides
  readonly haptic?: (moment: RideHapticMoment) => void
  readonly createSensors?: (support: WebBluetoothSupport, storage: CapabilityStorage) => RideSensors
  readonly createEngine?: (options: RideEngineOptions) => RideEngineView & { start(): void }
  readonly document?: HostDocument
  readonly setInterval?: (handler: () => void, milliseconds: number) => unknown
  readonly clearInterval?: (handle: unknown) => void
  /** The browser's Web Locks: a recording ride holds one, so another tab never offers it as interrupted. */
  readonly locks?: RideLocks | undefined
}

/** How long the end of a ride waits for the browser to store it before Completion opens all the same. */
const storingLimitMs = 3000

const databaseName = (riderId: string): string => `openhammy-rides-${riderId}`
const rideLockName = (rideId: string): string => `openhammy-ride-${rideId}`

/**
 * The journals of each rider, in IndexedDB: one database per rider. A browser without IndexedDB (some private
 * windows) still rides: its journals are kept in memory, so the ride shows on Completion but does not survive a reload.
 */
export function browserJournalStorage(riderId: string, factory: IdbFactory | undefined = (globalThis as { indexedDB?: IdbFactory }).indexedDB): JournalStorage {
  return factory === undefined ? new MemoryJournalStorage() : new IndexedDbStorage(factory, databaseName(riderId))
}

export class RideHost {
  private current: RideHostState
  private readonly listeners = new Set<() => void>()
  private readonly options: RideHostOptions
  private readonly wakeLock: Pick<ScreenWakeLock, 'acquire' | 'release'>
  private readonly finished: FinishedRides
  private readonly storages = new Map<string, JournalStorage>()
  private readonly capabilityStorage: CapabilityStorage
  private sensorsHandle: RideSensors | null = null
  private restored = false
  private stopSensors: (() => void) | null = null
  private stopEngine: (() => void) | null = null
  private store: StorageJournalStore | null = null
  private holdingScreen = false
  private ending = false
  private releaseRideLock: (() => void) | null = null
  private readonly locks: RideLocks | undefined
  private refreshHandle: unknown
  private readonly onVisibility = (): void => {
    if (this.options.document?.visibilityState !== 'visible') return
    this.current.ride?.engine.refresh()
  }

  constructor(options: RideHostOptions = {}) {
    this.options = options
    this.wakeLock = options.wakeLock ?? new ScreenWakeLock()
    this.finished = options.finishedRides ?? noFinishedRides
    this.capabilityStorage = options.capabilityStorage ?? new BrowserCapabilityStorage()
    this.locks = 'locks' in options ? options.locks : (globalThis.navigator as Navigator | undefined)?.locks
    this.current = {
      preflight: null,
      ride: null,
      completion: null,
      recovery: null,
      support: options.support ?? webBluetoothSupport(),
      pairing: null,
      pairingMessage: null,
      version: 0,
    }
    options.document?.addEventListener('visibilitychange', this.onVisibility)
  }

  // MARK: The store

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly getState = (): RideHostState => this.current

  private update(patch: Partial<RideHostState>): void {
    this.current = { ...this.current, ...patch, version: this.current.version + 1 }
    for (const listener of [...this.listeners]) listener()
  }

  /** The trainer and sensors: made when first needed, and the same for every ride after. */
  get sensors(): RideSensors {
    if (this.sensorsHandle === null) {
      const { support } = this.current
      this.sensorsHandle =
        this.options.createSensors?.(support, this.capabilityStorage) ??
        new WebBluetoothSensors({ bluetooth: support.available ? support.bluetooth : undefined, storage: this.capabilityStorage })
      this.stopSensors = this.sensorsHandle.changes.subscribe(() => this.update({}))
    }
    return this.sensorsHandle
  }

  /** Whether a ride is on, in any phase: Preflight open, riding, or the Completion screen. */
  get busy(): boolean {
    return this.current.preflight !== null || this.current.ride !== null
  }

  // MARK: Preflight

  /** Opens "Ready to ride?" for a workout. A ride already in progress comes back instead. */
  openPreflight(request: RideRequest): void {
    if (this.current.ride !== null) {
      this.expand()
      return
    }
    this.update({ preflight: request, completion: null, pairingMessage: null })
    // Paired devices come back without the chooser where the browser allows it; the readings (a heart rate) refresh every second.
    if (this.current.support.available) {
      const sensors = this.sensors
      if (!this.restored) {
        this.restored = true
        void sensors.restore().then(() => this.update({}))
      } else if (!sensors.trainerConnected) {
        void sensors.reconnectRemembered()
      }
      this.startRefreshing()
    }
  }

  closePreflight(): void {
    this.stopRefreshing()
    this.update({ preflight: null, pairingMessage: null })
  }

  /** Opens the browser's chooser for a device. It has to be called from the tap. */
  async pair(role: SensorRole): Promise<PairResult> {
    const pairing = this.sensors.pair(role)
    this.update({ pairing: role, pairingMessage: null })
    const result = await pairing
    this.update({ pairing: null, pairingMessage: pairingMessage(result) })
    return result
  }

  /** Tries the paired device again. */
  async connect(role: SensorRole): Promise<void> {
    // The chooser is needed when this page has no device object for it.
    if (this.sensors.needsPicker(role)) {
      await this.pair(role)
      return
    }
    await this.sensors.reconnectRemembered()
    this.update({})
  }

  private startRefreshing(): void {
    if (this.refreshHandle !== undefined) return
    const every = this.options.setInterval ?? ((handler, milliseconds) => globalThis.setInterval(handler, milliseconds))
    this.refreshHandle = every(() => {
      this.sensorsHandle?.refresh()
      this.update({})
    }, 1000)
  }

  private stopRefreshing(): void {
    if (this.refreshHandle === undefined) return
    const stop = this.options.clearInterval ?? ((handle) => globalThis.clearInterval(handle as number))
    stop(this.refreshHandle)
    this.refreshHandle = undefined
  }

  // MARK: The ride

  /**
   * Starts the ride Preflight confirmed, at the FTP it showed (null for the Ramp Test, or a free ride ridden without one).
   * Called from the Start button: the wake lock needs the tap.
   */
  start(ftp: FtpCondition | null, figures: RiderFigures): void {
    const request = this.current.preflight
    if (request === null || this.current.ride !== null) return
    this.stopRefreshing()
    const sensors = this.sensors
    const rideId = crypto.randomUUID()
    const store = new StorageJournalStore(this.journalStorage(request.riderId), () => rideId)
    this.store = store
    this.holdRideLock(normalizeId(rideId) ?? rideId)
    const engineOptions: RideEngineOptions = {
      workout: request.workout,
      ftp: ftp === null ? null : { watts: ftp.watts },
      source: 'trainer',
      sensors,
      journal: store as RideJournalStore,
      // The journal keeps the plan entry as a UUID, and refuses a header with anything else: a ride is never lost to it.
      ...(request.planEntryId === undefined || normalizeId(request.planEntryId) === undefined ? {} : { planEntryId: request.planEntryId }),
      savesHeartRate: request.savesHeartRate,
      haptic: this.options.haptic ?? ((moment) => vibrateForMoment(moment)),
    }
    const engine = this.options.createEngine?.(engineOptions) ?? (new RideEngine(engineOptions) as unknown as RideEngineView & { start(): void })
    const stopChanges = engine.changes.subscribe(() => this.engineChanged())
    // A press on the paired controller shifts the engine's gear exactly as the screen's buttons do.
    const stopShifts = sensors.shiftPresses.subscribe((delta) => engine.shiftGear(delta))
    this.stopEngine = () => {
      stopChanges()
      stopShifts()
    }
    engine.start()
    this.holdingScreen = false
    this.update({ preflight: null, ride: { engine, request, figures, minimised: false } })
    this.syncScreen()
  }

  private holdRideLock(rideId: string): void {
    if (this.locks === undefined) return
    const held = new Promise<void>((resolve) => {
      this.releaseRideLock = resolve
    })
    void this.locks.request(rideLockName(rideId), { mode: 'exclusive' }, () => held).catch(() => undefined)
  }

  private letGoOfRideLock(): void {
    this.releaseRideLock?.()
    this.releaseRideLock = null
  }

  /** The rides another tab is recording: their locks are held. */
  private async ridesRecordingElsewhere(): Promise<ReadonlySet<string>> {
    if (this.locks === undefined) return new Set()
    try {
      const { held = [] } = await this.locks.query()
      return new Set(held.map((lock) => lock.name).filter((name): name is string => name !== undefined))
    } catch {
      return new Set()
    }
  }

  /** Puts the ride screen away as a strip above the tab bar. The ride goes on. */
  minimise(): void {
    const ride = this.current.ride
    if (ride === null || ride.minimised) return
    this.update({ ride: { ...ride, minimised: true } })
  }

  /** Brings the ride screen back where it was. */
  expand(): void {
    const ride = this.current.ride
    if (ride === null || !ride.minimised) return
    ride.engine.refresh()
    this.update({ ride: { ...ride, minimised: false } })
  }

  private engineChanged(): void {
    this.syncScreen()
    this.update({})
    // The workout ran to its end and the engine saved it: the ride ends by itself. A ride whose recording failed is not
    // saved, and stays on screen with why. Left to a microtask, so the engine finishes the turn that told us.
    if (this.current.ride?.engine.recorder?.isSaved === true && !this.ending) queueMicrotask(() => void this.end())
  }

  /** The screen stays on while the clock runs: from Start, until the ride pauses or ends, and again on resume. */
  private syncScreen(): void {
    const ride = this.current.ride
    const state = ride?.engine.snapshot?.workout
    const wanted = ride !== null && state?.paused !== true && state?.completed !== true
    if (wanted === this.holdingScreen) return
    this.holdingScreen = wanted
    if (wanted) void this.wakeLock.acquire()
    else this.wakeLock.release()
  }

  /**
   * Ends the ride: End was pressed, or the workout ran to its end. A ride that recorded something is
   * saved as it stands (a partial ride, or the whole of one that ran to its end) and Completion shows
   * it; a ride that recorded nothing just closes; a ride whose recording failed is left in its journal,
   * to be offered at the next visit.
   */
  async end(): Promise<void> {
    const ride = this.current.ride
    if (ride === null || this.ending) return
    this.ending = true
    try {
      await this.finishRide(ride)
    } finally {
      this.ending = false
    }
  }

  private async finishRide(ride: ActiveRide): Promise<void> {
    const { engine, request } = ride
    const recorder = engine.recorder
    if (recorder?.isRecording === true) engine.savePartialRide()
    engine.end()
    this.holdingScreen = false
    this.wakeLock.release()
    let completion: CompletedRide | null = null
    if (recorder?.isSaved === true) {
      const stored = recorder.soFar() as StoredRide | undefined
      const writes = this.store?.flush() ?? Promise.resolve()
      const storing = await outcomeWithin(writes, storingLimitMs)
      if (stored !== undefined) {
        completion = { ride: stored, workout: request.workout }
        if (storing === 'done') noteSavedRide(request.riderId, stored)
        // The ride is in memory and shown; the next visit offers what the journal holds.
        else completion = { ...completion, unconfirmed: true }
        if (storing === 'unanswered') this.confirmLater(writes, completion)
        this.finished.add({ riderId: request.riderId, ride: stored, planEntryId: request.planEntryId })
      }
    }
    this.stopEngine?.()
    this.stopEngine = null
    this.store = null
    this.letGoOfRideLock()
    this.update({ ride: null, completion })
  }

  /** The writes of a ride already on Completion are still going: it says so until they land, and the ride's lock is held, so no tab offers it as interrupted. */
  private confirmLater(writes: Promise<void>, { ride, workout }: CompletedRide): void {
    const release = this.releaseRideLock
    this.releaseRideLock = null
    void writes
      .then(
        () => {
          if (this.current.completion?.ride === ride) this.update({ completion: { ride, workout } })
        },
        () => undefined,
      )
      .finally(() => release?.())
  }

  /** A rider's rides saved on this device, newest first. Those whose id is in `excluding` are not read. */
  async savedRides(riderId: string, excluding: ReadonlySet<string> = new Set()): Promise<StoredRide[]> {
    return (await RideJournal.saved(this.journalStorage(riderId), excluding)).rides
  }

  /** Closes the Completion screen. */
  dismissCompletion(): void {
    this.update({ completion: null })
  }

  // MARK: An interrupted ride

  private journalStorage(riderId: string): JournalStorage {
    let storage = this.storages.get(riderId)
    if (storage === undefined) {
      storage = this.options.journalStorage?.(riderId) ?? browserJournalStorage(riderId)
      this.storages.set(riderId, storage)
    }
    return storage
  }

  /**
   * Looks for a ride that was interrupted (the page was closed or crashed mid-ride) and offers it:
   * the active rider's first. Does nothing while a ride is on.
   */
  async checkRecovery(riders: readonly RecoveryRider[], active: string | null): Promise<void> {
    if (this.busy || this.current.recovery !== null) return
    const pending = new Map<string, StoredRide>()
    const elsewhere = await this.ridesRecordingElsewhere()
    for (const rider of riders) {
      try {
        const { rides } = await RideJournal.unfinished(this.journalStorage(rider.id))
        const first = rides.find((ride) => !elsewhere.has(rideLockName(ride.id)))
        if (first !== undefined) pending.set(rider.id, first)
      } catch {
        // A journal that cannot be read is not offered.
      }
    }
    if (this.busy) return
    const offer = RideRecovery.offer(riders, active, (rider) => pending.get(rider))
    if (offer === undefined) return
    this.update({ recovery: { ride: offer.ride, riderId: offer.rider, ownerName: offer.ownerName, error: undefined } })
  }

  /** Saves the offered ride as a partial ride, or throws it away (the rider has confirmed). */
  async resolveRecovery(save: boolean): Promise<void> {
    const offer = this.current.recovery
    if (offer === null) return
    try {
      const journal = await RideJournal.reopen(this.journalStorage(offer.riderId), journalName(offer.ride.id))
      if (save) await journal.finalize()
      else await journal.discard(true)
    } catch (error) {
      this.update({ recovery: { ...offer, error: `The ride could not be ${save ? 'saved' : 'discarded'}: ${error instanceof Error ? error.message : String(error)}` } })
      return
    }
    if (save) {
      const saved: StoredRide = { ...offer.ride, outcome: 'finalized' }
      noteSavedRide(offer.riderId, saved)
      this.finished.add({ riderId: offer.riderId, ride: saved, planEntryId: offer.ride.context?.planEntryId })
    }
    this.update({ recovery: null })
  }

  /** Puts the offer off until the next visit; the journal stays as it is. */
  postponeRecovery(): void {
    this.update({ recovery: null })
  }

  dispose(): void {
    this.stopRefreshing()
    this.options.document?.removeEventListener('visibilitychange', this.onVisibility)
    this.stopEngine?.()
    this.stopSensors?.()
    this.wakeLock.release()
    this.letGoOfRideLock()
  }
}

/** How `work` went, or `unanswered` when it has not settled within `milliseconds`. */
async function outcomeWithin(work: Promise<void>, milliseconds: number): Promise<'done' | 'failed' | 'unanswered'> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<'unanswered'>((resolve) => {
    timer = setTimeout(() => resolve('unanswered'), milliseconds)
  })
  try {
    return await Promise.race([
      work.then(
        () => 'done' as const,
        () => 'failed' as const,
      ),
      limit,
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** What to tell the rider when a pairing did not pair; nothing when it did or the rider closed the chooser. */
export function pairingMessage(result: PairResult): string | null {
  switch (result.kind) {
    case 'paired':
    case 'cancelled':
      return null
    case 'unavailable':
      return 'This browser has no Bluetooth to pair with.'
    case 'notAllowed':
      return 'This device can’t be paired now.'
    case 'blocked':
      return `The browser did not allow Bluetooth: ${result.message}`
    case 'failed':
      return `Pairing failed: ${result.message}`
  }
}

/** The host the app uses: the browser's Bluetooth, IndexedDB and Screen Wake Lock. */
export function createBrowserRideHost(options: Pick<RideHostOptions, 'finishedRides'> = {}): RideHost {
  return new RideHost({ document, ...options })
}
