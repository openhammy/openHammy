import { makeWorkout, steady } from '@openhammy/domain'
import { RideJournal, type StoredRide, rideRecord } from '@openhammy/ride/journal'
import { MemoryJournalStorage } from '@openhammy/ride/journalStorage'
import { RideEngine, type RideEngineOptions } from '@openhammy/ride/engine'
import { freeRideWorkout } from '@openhammy/domain/libraryWorkout'
import { libraryWorkout } from '@openhammy/domain/swiftFixtures'
import { evaluateFtpTest } from '@openhammy/ride/ftpTest'
import { TestClock } from '@openhammy/ride/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FinishedRide } from './finishedRides'
import { RideHost, type RideHostOptions, type RideLocks, type RideRequest, pairingMessage } from './rideHost'
import { FakeRideEngine, FakeSensors, FakeWakeLock, shortWorkout } from './testRide'

const available = {
  available: true,
  bluetooth: { requestDevice: async () => Promise.reject(new Error('not used')) },
  canReconnectWithoutPicker: true,
} as const
const figures = { weight: null, unit: 'metric' } as const
const ftp = { watts: 250, setOn: new Date(2026, 10, 9) }
const entryId = '00000000-0000-4000-8000-0000000000e1'

const request = (overrides: Partial<RideRequest> = {}): RideRequest => ({
  workout: shortWorkout,
  planEntryId: entryId,
  riderId: 'anna',
  savesHeartRate: () => false,
  ...overrides,
})

/** A host over fakes: the sensors, the engine, the wake lock, the journal folder and the finished rides. */
function setup(options: RideHostOptions = {}) {
  const sensors = new FakeSensors()
  const wakeLock = new FakeWakeLock()
  const storage = new MemoryJournalStorage()
  const finished: FinishedRide[] = []
  const engines: { engine: FakeRideEngine; options: RideEngineOptions }[] = []
  const host = new RideHost({
    support: available,
    capabilityStorage: { get: async () => undefined, set: async () => undefined, remove: async () => undefined },
    createSensors: () => sensors,
    createEngine: (engineOptions) => {
      const engine = new FakeRideEngine(engineOptions.workout, engineOptions.ftp)
      engines.push({ engine, options: engineOptions })
      return engine
    },
    wakeLock,
    journalStorage: () => storage,
    finishedRides: { add: (ride) => finished.push(ride) },
    setInterval: () => 1,
    clearInterval: () => undefined,
    locks: undefined,
    ...options,
  })
  return { host, sensors, wakeLock, storage, finished, engines }
}

/** Web Locks within one page: what each tab's host holds, as `navigator.locks.query()` reports it. */
class FakeLocks implements RideLocks {
  readonly held = new Set<string>()
  async request(name: string, _options: { mode: 'exclusive' }, callback: () => Promise<void>): Promise<void> {
    this.held.add(name)
    try {
      await callback()
    } finally {
      this.held.delete(name)
    }
  }
  async query(): Promise<{ held: { name: string }[] }> {
    return { held: [...this.held].map((name) => ({ name })) }
  }
}

const savedRecorder = (stored: StoredRide): NonNullable<FakeRideEngine['recorder']> => ({
  rideID: stored.id,
  isRecording: false,
  isSaved: true,
  keepsUnfinishedRide: false,
  failure: null,
  soFar: () => stored,
})

describe('RideHost: Preflight', () => {
  it('opens Preflight for a workout, brings the remembered devices back once, and tries again on the next visit', async () => {
    const { host, sensors } = setup()
    host.openPreflight(request())
    expect(host.getState().preflight?.workout.name).toBe('Short Spin')
    await Promise.resolve()
    expect(sensors.restored).toBe(1)
    host.closePreflight()
    expect(host.getState().preflight).toBeNull()
    host.openPreflight(request())
    expect(sensors.restored).toBe(1)
    expect(sensors.reconnects).toHaveLength(1)
    // A trainer that is already connected is left alone.
    host.closePreflight()
    sensors.connect('trainer', 'Scripted trainer')
    host.openPreflight(request())
    expect(sensors.reconnects).toHaveLength(1)
  })

  it('touches no Bluetooth in a browser that has none', () => {
    let made = 0
    const { host } = setup({
      support: { available: false, reason: 'unsupportedBrowser', message: 'Safari does not support Web Bluetooth.' },
      createSensors: () => {
        made += 1
        return new FakeSensors()
      },
    })
    host.openPreflight(request())
    expect(host.getState().support.available).toBe(false)
    expect(made).toBe(0)
  })

  it('pairs through the chooser and says what a refusal was', async () => {
    const { host, sensors } = setup()
    host.openPreflight(request())
    const pairing = host.pair('trainer')
    expect(host.getState().pairing).toBe('trainer')
    expect((await pairing).kind).toBe('paired')
    expect(host.getState().pairing).toBeNull()
    expect(sensors.isConnected('trainer')).toBe(true)
    sensors.pairAnswer = { kind: 'blocked', message: 'Bluetooth is blocked for this site.' }
    await host.pair('heartRate')
    expect(host.getState().pairingMessage).toBe('The browser did not allow Bluetooth: Bluetooth is blocked for this site.')
    sensors.pairAnswer = { kind: 'cancelled' }
    await host.pair('heartRate')
    expect(host.getState().pairingMessage).toBeNull()
  })

  it('connects a paired device again, through the chooser only when this page has no device for it', async () => {
    const { host, sensors } = setup()
    host.openPreflight(request())
    await host.connect('trainer')
    expect(sensors.reconnects).toHaveLength(1)
    sensors.pickerNeeded.add('trainer')
    await host.connect('trainer')
    expect(sensors.paired).toStrictEqual(['trainer'])
  })

  it('words every pairing outcome', () => {
    expect(pairingMessage({ kind: 'paired', id: 'x', name: 'x' })).toBeNull()
    expect(pairingMessage({ kind: 'cancelled' })).toBeNull()
    expect(pairingMessage({ kind: 'unavailable' })).toBe('This browser has no Bluetooth to pair with.')
    expect(pairingMessage({ kind: 'notAllowed' })).toBe('This device can’t be paired now.')
    expect(pairingMessage({ kind: 'failed', message: 'GATT error' })).toBe('Pairing failed: GATT error')
  })
})

describe('RideHost: the ride', () => {
  it('starts the engine on the paired trainer at the FTP Preflight showed, and holds the screen on', () => {
    const { host, sensors, wakeLock, engines } = setup()
    host.openPreflight(request())
    sensors.connect('trainer', 'Scripted trainer')
    host.start(ftp, figures)
    const { engine, options } = engines[0]!
    expect(engine.started).toBe(true)
    expect(options.source).toBe('trainer')
    expect(options.ftp).toStrictEqual({ watts: 250 })
    expect(options.planEntryId).toBe(entryId)
    expect(options.sensors).toBe(sensors)
    expect(options.workout.id).toBe('short-spin')
    expect(host.getState().preflight).toBeNull()
    expect(host.getState().ride?.minimised).toBe(false)
    expect(wakeLock.calls).toStrictEqual(['acquire'])
  })

  it('leaves a plan entry out of the ride when its id is not one the journal can keep', () => {
    const { host, engines } = setup()
    host.openPreflight(request({ planEntryId: 'not a uuid' }))
    host.start(ftp, figures)
    expect(engines[0]!.options.planEntryId).toBeUndefined()
  })

  it('starts a test without an FTP with none', () => {
    const { host, engines } = setup()
    // The Ramp Test rides in watts, so it needs no FTP.
    const inWatts = { ...shortWorkout, id: 'ramp-in-watts', document: makeWorkout([steady(20, 100), steady(20, 150)], 'absolute') }
    host.openPreflight(request({ workout: inWatts }))
    host.start(null, figures)
    expect(engines[0]!.options.ftp).toBeNull()
  })

  it('does not start a second ride, and a ride in progress comes back instead of a second Preflight', () => {
    const { host, engines } = setup()
    host.openPreflight(request())
    host.start(ftp, figures)
    host.minimise()
    host.start(ftp, figures)
    expect(engines).toHaveLength(1)
    host.openPreflight(request())
    expect(host.getState().preflight).toBeNull()
    expect(host.getState().ride?.minimised).toBe(false)
  })

  it('lets the screen sleep when the ride pauses, holds it again on resume, and lets go for good at the end of the workout', () => {
    const { host, wakeLock, engines } = setup()
    host.openPreflight(request())
    host.start(ftp, figures)
    const { engine } = engines[0]!
    engine.advance(1)
    expect(wakeLock.calls).toStrictEqual(['acquire'])
    engine.perform((driver) => driver.pause())
    expect(wakeLock.calls).toStrictEqual(['acquire', 'release'])
    engine.perform((driver) => driver.resumeWorkout())
    expect(wakeLock.calls).toStrictEqual(['acquire', 'release', 'acquire'])
    engine.advance(100)
    expect(engine.snapshot?.workout.completed).toBe(true)
    expect(wakeLock.calls).toStrictEqual(['acquire', 'release', 'acquire', 'release'])
  })

  it('puts the ride away as a strip and brings it back, refreshing it', () => {
    const { host, engines } = setup()
    host.openPreflight(request())
    host.start(ftp, figures)
    const { engine } = engines[0]!
    const before = host.getState().version
    host.minimise()
    expect(host.getState().ride?.minimised).toBe(true)
    // The ride goes on behind the strip: the engine is not stopped.
    expect(engine.ended).toBe(false)
    host.expand()
    expect(host.getState().ride?.minimised).toBe(false)
    expect(host.getState().version).toBeGreaterThan(before)
  })

  it('refreshes the ride when the page is back in front', () => {
    const listeners: (() => void)[] = []
    const document = {
      visibilityState: 'visible' as DocumentVisibilityState,
      addEventListener: (_type: 'visibilitychange', listener: () => void) => void listeners.push(listener),
      removeEventListener: () => undefined,
    }
    const { host, engines } = setup({ document })
    host.openPreflight(request())
    host.start(ftp, figures)
    const { engine } = engines[0]!
    engine.clock.time += 30
    listeners[0]!()
    expect(engine.snapshot?.workout.elapsedSeconds).toBe(30)
  })

  it('saves a ride that recorded something when it ends, shows it, and hands it to the finished rides', async () => {
    const { host, wakeLock, finished, engines } = setup()
    host.openPreflight(request())
    host.start(ftp, figures)
    const { engine } = engines[0]!
    const stored: StoredRide = { id: 'ride-1', startedAt: 1_790_000_000, ftpWatts: 250, context: null, samples: [], events: [], outcome: 'finalized' }
    let saved = false
    engine.recorder = {
      rideID: 'ride-1',
      get isRecording() {
        return !saved
      },
      get isSaved() {
        return saved
      },
      keepsUnfinishedRide: false,
      failure: null,
      soFar: () => stored,
    }
    engine.savePartialRide = () => {
      saved = true
      engine.savedPartial += 1
    }
    await host.end()
    expect(engine.savedPartial).toBe(1)
    expect(engine.ended).toBe(true)
    expect(wakeLock.calls.at(-1)).toBe('release')
    expect(host.getState().ride).toBeNull()
    expect(host.getState().completion?.ride).toBe(stored)
    expect(host.getState().completion?.workout.name).toBe('Short Spin')
    expect(finished).toStrictEqual([{ riderId: 'anna', ride: stored, planEntryId: entryId }])
    host.dismissCompletion()
    expect(host.getState().completion).toBeNull()
  })

  it('hands a ride to the finished rides once when End is pressed again while it is being saved', async () => {
    const { host, finished, engines } = setup()
    host.openPreflight(request())
    host.start(ftp, figures)
    const stored: StoredRide = { id: 'ride-1', startedAt: 1_790_000_000, ftpWatts: 250, context: null, samples: [], events: [], outcome: 'finalized' }
    engines[0]!.engine.recorder = savedRecorder(stored)
    await Promise.all([host.end(), host.end()])
    expect(finished).toStrictEqual([{ riderId: 'anna', ride: stored, planEntryId: entryId }])
    expect(host.getState().completion?.ride).toBe(stored)
  })

  it('holds a lock for the ride while it records, and lets go of it when the ride ends', async () => {
    const locks = new FakeLocks()
    const { host } = setup({ locks })
    host.openPreflight(request())
    host.start(ftp, figures)
    await Promise.resolve()
    expect([...locks.held]).toHaveLength(1)
    expect([...locks.held][0]).toMatch(/^openhammy-ride-[0-9a-f-]{36}$/u)
    await host.end()
    await Promise.resolve()
    expect(locks.held.size).toBe(0)
  })

  it('does not save a ride that was never started by a pedal stroke, and keeps a ride whose recording failed for recovery', async () => {
    const waiting = setup()
    waiting.host.openPreflight(request())
    waiting.host.start(ftp, figures)
    await waiting.host.end()
    expect(waiting.host.getState().completion).toBeNull()
    expect(waiting.host.getState().ride).toBeNull()
    expect(waiting.finished).toHaveLength(0)

    const failed = setup()
    failed.host.openPreflight(request())
    failed.host.start(ftp, figures)
    failed.engines[0]!.engine.recorder = { rideID: 'ride-2', isRecording: false, isSaved: false, keepsUnfinishedRide: true, failure: 'Recording stopped: disk full', soFar: () => undefined }
    await failed.host.end()
    expect(failed.engines[0]!.engine.savedPartial).toBe(0)
    expect(failed.host.getState().completion).toBeNull()
    expect(failed.finished).toHaveLength(0)
  })
})

// Intent: when the workout's clock runs out the ride ends by itself: it is saved and Completion opens, once, with
// nothing pressed. These ride the real engine, on a clock moved on by hand.
describe('RideHost: a workout that runs to its end', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  /** A ride under way over the real engine; `ride` moves its clock on, a second and a tick at a time. */
  function riding(options: RideHostOptions & { workout?: RideRequest['workout'] } = {}) {
    const clock = new TestClock()
    let tick = (): void => undefined
    const { workout = shortWorkout, ...hostOptions } = options
    const made = setup({
      createEngine: (engineOptions) =>
        new RideEngine({ ...engineOptions, clock: clock.source, ticker: { restart: (handler) => void (tick = handler), stop: () => void (tick = () => undefined) } }),
      haptic: () => undefined,
      ...hostOptions,
    })
    const { host, sensors } = made
    sensors.consumeReadings = () => ({ power: 200 })
    const completions = new Set<unknown>()
    host.subscribe(() => {
      if (host.getState().completion !== null) completions.add(host.getState().completion)
    })
    sensors.connect('trainer', 'Scripted trainer')
    host.openPreflight(request({ workout }))
    host.start(ftp, figures)
    sensors.trainerPowerObservations.send(200)
    const ride = (seconds: number): void => {
      for (let second = 0; second < seconds; second += 1) {
        clock.time += 1
        tick()
      }
    }
    return { ...made, clock, ride, completions }
  }
  /** Lets the journal's writes land, and no time pass. */
  const settle = async (): Promise<void> => void (await vi.advanceTimersByTimeAsync(0))

  it.each(['on the ride screen', 'put away as the strip', 'without its trainer'])('saves the ride and opens Completion by itself: %s', async (how) => {
    const { host, sensors, wakeLock, storage, finished, ride, completions } = riding()
    ride(60)
    if (how === 'put away as the strip') host.minimise()
    if (how === 'without its trainer') {
      sensors.trainerConnected = false
      sensors.consumeReadings = () => ({})
      sensors.stateChanges.send()
      await settle()
    }
    expect(host.getState().completion).toBeNull()
    ride(10)
    await settle()
    expect(host.getState().ride).toBeNull()
    expect(host.getState().completion?.ride.outcome).toBe('finalized')
    expect(host.getState().completion?.unconfirmed).toBeUndefined()
    expect(host.getState().completion?.ride.events.map((event) => event.kind)).not.toContain('ended')
    expect(completions.size).toBe(1)
    expect(finished.map((each) => each.ride)).toStrictEqual([host.getState().completion?.ride])
    expect((await RideJournal.saved(storage)).rides).toHaveLength(1)
    expect(wakeLock.calls.at(-1)).toBe('release')
    // Closed, it stays closed.
    host.dismissCompletion()
    ride(5)
    await settle()
    expect(host.getState().completion).toBeNull()
    expect(finished).toHaveLength(1)
  })

  it('opens Completion when a page that slept through the end is back in front', async () => {
    const listeners: (() => void)[] = []
    const document = {
      visibilityState: 'visible' as DocumentVisibilityState,
      addEventListener: (_type: 'visibilitychange', listener: () => void) => void listeners.push(listener),
      removeEventListener: () => undefined,
    }
    const { host, clock, finished } = riding({ document })
    clock.time += 600
    listeners[0]!()
    await settle()
    expect(host.getState().completion).not.toBeNull()
    expect(finished).toHaveLength(1)
  })

  it('ends once when End is pressed as the workout runs out', async () => {
    const { host, finished, ride, completions } = riding()
    ride(70)
    await Promise.all([host.end(), host.end()])
    await settle()
    expect(finished).toHaveLength(1)
    expect(completions.size).toBe(1)
  })

  it.each(['ftp-test-ramp', 'ftp-test-20min'])('opens Completion on the result of a finished FTP test: %s', async (id) => {
    const { host, ride } = riding({ workout: libraryWorkout(id) })
    ride(2 * 3600)
    await settle()
    const completion = host.getState().completion
    expect(completion).not.toBeNull()
    expect(evaluateFtpTest(rideRecord(completion!.ride))?.outcome.kind).toBe('suggestion')
  })

  it('leaves a free ride to the rider: it goes on until End, which ends it once', async () => {
    const { host, finished, ride } = riding({ workout: freeRideWorkout })
    ride(3600)
    await settle()
    expect(host.getState().ride).not.toBeNull()
    await host.end()
    expect(host.getState().completion).not.toBeNull()
    expect(finished).toHaveLength(1)
  })

  it('keeps the ride on screen, with why, when its recording failed, until End is pressed', async () => {
    const storage = new MemoryJournalStorage()
    const { host, finished, ride } = riding({ journalStorage: () => storage })
    ride(30)
    await settle()
    storage.append = () => Promise.reject(new Error('disk full'))
    ride(1)
    await settle()
    ride(60)
    await settle()
    const state = host.getState()
    expect(state.ride?.engine.snapshot?.workout.completed).toBe(true)
    expect(state.ride?.engine.recorder?.failure).toMatch(/^Recording stopped: /u)
    expect(state.completion).toBeNull()
    await host.end()
    expect(host.getState().ride).toBeNull()
    expect(finished).toHaveLength(0)
    // What was recorded is kept for the next visit.
    expect((await RideJournal.unfinished(storage)).rides).toHaveLength(1)
  })

  it('opens Completion after a few seconds when the browser never answers the last writes, and confirms the ride once it does', async () => {
    const storage = new MemoryJournalStorage()
    const locks = new FakeLocks()
    const { host, finished, ride } = riding({ journalStorage: () => storage, locks })
    ride(60)
    await settle()
    let answer = (): void => undefined
    const append = storage.append.bind(storage)
    const answered = new Promise<void>((resolve) => {
      answer = resolve
    })
    storage.append = async (name, bytes) => {
      await answered
      await append(name, bytes)
    }
    ride(10)
    await settle()
    expect(host.getState().ride).not.toBeNull()
    await vi.advanceTimersByTimeAsync(3000)
    expect(host.getState().ride).toBeNull()
    expect(host.getState().completion?.unconfirmed).toBe(true)
    expect(finished).toHaveLength(1)
    // Its journal is still being written, so it is not an interrupted ride yet.
    expect(locks.held.size).toBe(1)
    answer()
    await settle()
    expect(host.getState().completion?.unconfirmed).toBeUndefined()
    expect(locks.held.size).toBe(0)
    expect((await RideJournal.saved(storage)).rides).toHaveLength(1)
    expect(finished).toHaveLength(1)
  })

  it('says the ride is not confirmed when its last writes failed', async () => {
    const storage = new MemoryJournalStorage()
    const { host, ride } = riding({ journalStorage: () => storage })
    ride(60)
    await settle()
    storage.append = () => Promise.reject(new Error('disk full'))
    ride(10)
    await settle()
    expect(host.getState().completion?.unconfirmed).toBe(true)
  })
})

// Intent: a press on a paired Zwift controller shifts the ride's gear once, as the screen's buttons do.
describe('RideHost: a Zwift controller', () => {
  it('shifts the gear of the ride in progress, one step per press, and stops when the ride ends', () => {
    const { host, sensors, engines } = setup()
    host.openPreflight(request())
    host.start(ftp, figures)
    const { engine } = engines[0]!
    sensors.shiftPresses.send(1)
    sensors.shiftPresses.send(1)
    sensors.shiftPresses.send(-1)
    expect(engine.shifts).toStrictEqual([1, 1, -1])
    host.end()
    sensors.shiftPresses.send(1)
    expect(engine.shifts).toStrictEqual([1, 1, -1])
  })

  it('does nothing before a ride starts', () => {
    const { host, sensors } = setup()
    host.openPreflight(request())
    sensors.shiftPresses.send(1)
    expect(host.getState().ride).toBeNull()
  })
})

describe('RideHost: an interrupted ride', () => {
  async function interrupted(storage: MemoryJournalStorage, id: string, name = 'Short Spin'): Promise<void> {
    const journal = await RideJournal.create(storage, {
      id,
      startedAt: 1_790_000_000,
      ftpWatts: 250,
      context: { workoutId: 'short-spin', workoutName: name, plannedSeconds: 70, source: 'trainer', planEntryId: entryId },
    })
    await journal.recordSample({ t: 1_790_000_001, power: 180, targetPower: 125, cadence: null, heartRate: null, speed: null, elapsed: 1 })
  }
  const anna = { id: 'anna', name: 'Anna' }
  const ben = { id: 'ben', name: 'Ben' }
  const ids = { one: '00000000-0000-4000-8000-000000000001', two: '00000000-0000-4000-8000-000000000002' }

  it('offers the rider’s own interrupted ride first, and names its rider only when two share the device', async () => {
    const storages = new Map([
      ['anna', new MemoryJournalStorage()],
      ['ben', new MemoryJournalStorage()],
    ])
    await interrupted(storages.get('anna')!, ids.one, 'Anna’s ride')
    await interrupted(storages.get('ben')!, ids.two, 'Ben’s ride')
    const { host } = setup({ journalStorage: (rider) => storages.get(rider)! })
    await host.checkRecovery([anna, ben], 'ben')
    expect(host.getState().recovery?.ride.id).toBe(ids.two)
    expect(host.getState().recovery?.ownerName).toBe('Ben')

    const alone = setup({ journalStorage: (rider) => storages.get(rider)! })
    await alone.host.checkRecovery([anna], 'anna')
    expect(alone.host.getState().recovery?.ride.id).toBe(ids.one)
    expect(alone.host.getState().recovery?.ownerName).toBeUndefined()
  })

  it('offers nothing when nothing was interrupted, or while a ride is on', async () => {
    const empty = setup()
    await empty.host.checkRecovery([anna], 'anna')
    expect(empty.host.getState().recovery).toBeNull()

    const busy = setup()
    await interrupted(busy.storage, ids.one)
    busy.host.openPreflight(request())
    await busy.host.checkRecovery([anna], 'anna')
    expect(busy.host.getState().recovery).toBeNull()
  })

  it('does not offer a ride another tab is still recording: its lock is held', async () => {
    const locks = new FakeLocks()
    const { host, storage } = setup({ locks })
    await interrupted(storage, ids.one)
    locks.held.add(`openhammy-ride-${ids.one}`)
    await host.checkRecovery([anna], 'anna')
    expect(host.getState().recovery).toBeNull()
    locks.held.clear()
    await host.checkRecovery([anna], 'anna')
    expect(host.getState().recovery?.ride.id).toBe(ids.one)
  })

  it('saves the offered ride as it stands, and does not offer it again', async () => {
    const { host, storage, finished } = setup()
    await interrupted(storage, ids.one)
    await host.checkRecovery([anna], 'anna')
    await host.resolveRecovery(true)
    expect(host.getState().recovery).toBeNull()
    expect(finished).toHaveLength(1)
    expect(finished[0]!.planEntryId).toBe(entryId)
    expect(finished[0]!.riderId).toBe('anna')
    expect((await RideJournal.saved(storage)).rides.map((ride) => ride.id)).toStrictEqual([ids.one])
    expect((await RideJournal.unfinished(storage)).rides).toHaveLength(0)
    await host.checkRecovery([anna], 'anna')
    expect(host.getState().recovery).toBeNull()
  })

  it('discards the offered ride when the rider confirms: it is not saved', async () => {
    const { host, storage, finished } = setup()
    await interrupted(storage, ids.one)
    await host.checkRecovery([anna], 'anna')
    await host.resolveRecovery(false)
    expect(host.getState().recovery).toBeNull()
    expect(finished).toHaveLength(0)
    expect((await RideJournal.saved(storage)).rides).toHaveLength(0)
    expect((await RideJournal.unfinished(storage)).rides).toHaveLength(0)
  })

  it('keeps the offer, with why, when saving fails, and puts it off until the next visit on request', async () => {
    const { host, storage } = setup()
    await interrupted(storage, ids.one)
    await host.checkRecovery([anna], 'anna')
    await storage.remove(`${ids.one}.ridejournal`)
    await host.resolveRecovery(true)
    expect(host.getState().recovery?.error).toMatch(/^The ride could not be saved: /u)
    host.postponeRecovery()
    expect(host.getState().recovery).toBeNull()
  })
})
