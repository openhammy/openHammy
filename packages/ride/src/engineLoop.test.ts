// Not a Swift port: the pieces that replace Combine and Dispatch in the engine (`Signal`, the
// one-second ticker, the next-turn deferral, the `changes` signal) and two things Swift leaves
// untested in the engine (the sample taken on the first pedal stroke, and a journal that cannot
// be created).
import catalogFile from '@openhammy/catalog/catalog.json'
import { parseCatalog } from '@openhammy/domain/catalog'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IntervalRideTicker, RideEngine, type RideTrainer, Signal } from './engine'
import { type RideEventKind } from './recorder'
import type { SensorReadings } from './sensors'
import { MemoryJournalStore, TestClock } from './testing'

afterEach(() => {
  vi.useRealTimers()
})

describe('Signal', () => {
  it('calls listeners in subscription order and stops one that unsubscribed', () => {
    const signal = new Signal<number>()
    const heard: string[] = []
    const stopFirst = signal.subscribe((value) => heard.push(`a${value}`))
    signal.subscribe((value) => heard.push(`b${value}`))
    signal.send(1)
    stopFirst()
    signal.send(2)
    expect(heard).toStrictEqual(['a1', 'b1', 'b2'])
  })

  it('lets a listener unsubscribe during a send without skipping the others', () => {
    const signal = new Signal()
    const heard: string[] = []
    const stop = signal.subscribe(() => {
      heard.push('first')
      stop()
    })
    signal.subscribe(() => heard.push('second'))
    signal.send(undefined)
    signal.send(undefined)
    expect(heard).toStrictEqual(['first', 'second', 'second'])
  })
})

describe('IntervalRideTicker', () => {
  it('ticks once a second, realigns on restart and stops on stop', () => {
    vi.useFakeTimers()
    const ticker = new IntervalRideTicker()
    let ticks = 0
    ticker.restart(() => (ticks += 1))
    vi.advanceTimersByTime(2_500)
    expect(ticks).toBe(2)
    ticker.restart(() => (ticks += 10))
    vi.advanceTimersByTime(900)
    expect(ticks, 'a restart drops the old cadence: nothing is due 0.9 s later').toBe(2)
    vi.advanceTimersByTime(100)
    expect(ticks).toBe(12)
    ticker.stop()
    vi.advanceTimersByTime(5_000)
    expect(ticks).toBe(12)
    ticker.stop()
  })
})

class QuietTrainer implements RideTrainer {
  trainerConnected = true
  capabilities = {}
  controlGranted = true
  controlBlocked = false
  readonly notificationTicks = new Signal<void>()
  readonly trainerPowerObservations = new Signal<number>()
  readonly controlEvents = new Signal<RideEventKind>()
  readonly stateChanges = new Signal<void>()
  readings: SensorReadings = {}
  refresh(): void {}
  consumeReadings(): SensorReadings {
    return { ...this.readings }
  }
  disconnectAll(): void {}
  beginRide(): void {}
  endRide(): void {}
  setTarget(): void {}
  release(): void {}
}

const rec = (() => {
  const workout = parseCatalog(catalogFile).library.find((candidate) => candidate.id === 'rec')
  if (workout === undefined) throw new Error('The catalog has no rec workout')
  return workout
})()

function engineOn(trainer: RideTrainer, journal = new MemoryJournalStore(), source: 'trainer' | 'simulated' = 'trainer') {
  const clock = new TestClock()
  clock.time = 500
  let tick: (() => void) | undefined
  const engine = new RideEngine({
    workout: rec,
    ftp: { watts: 250 },
    source,
    sensors: trainer,
    journal,
    clock: clock.source,
    ticker: { restart: (handler) => (tick = handler), stop: () => (tick = undefined) },
  })
  return { engine, clock, journal, fire: () => tick?.() }
}

describe('the engine in an event loop', () => {
  it('defers a transport change to the next turn of the loop, and not past a stop', () => {
    vi.useFakeTimers()
    const trainer = new QuietTrainer()
    const { engine, journal } = engineOn(trainer)
    engine.start()
    trainer.trainerPowerObservations.send(180)
    trainer.trainerConnected = false
    trainer.stateChanges.send()
    expect(journal.journals[0]?.events.map((event) => event.kind), 'not before the loop turns').not.toContain('dropout')
    vi.advanceTimersByTime(0)
    expect(journal.journals[0]?.events.map((event) => event.kind)).toContain('dropout')
    trainer.trainerConnected = true
    trainer.stateChanges.send()
    engine.stop()
    vi.advanceTimersByTime(0)
    expect(journal.journals[0]?.events.map((event) => event.kind), 'a stopped ride takes no more changes').not.toContain('reconnect')
  })

  it('records the first stroke as the ride’s first sample, with the stroke’s own power', () => {
    const trainer = new QuietTrainer()
    const { engine, journal } = engineOn(trainer)
    engine.start()
    trainer.trainerPowerObservations.send(220)
    const first = journal.journals[0]?.samples[0]
    expect(first?.power).toBe(220)
    expect(first?.elapsed).toBe(0)
    expect(first?.targetPower).toBe(100)
    expect(engine.energy.kilocalories, 'the first sample opens the energy count').toBeUndefined()
  })

  it('tells its listeners after every turn that can change what it shows', () => {
    const trainer = new QuietTrainer()
    const { engine, fire } = engineOn(trainer)
    let changes = 0
    engine.changes.subscribe(() => (changes += 1))
    engine.start()
    const afterStart = changes
    expect(afterStart).toBeGreaterThan(0)
    trainer.trainerPowerObservations.send(180)
    expect(changes).toBeGreaterThan(afterStart)
    const afterStroke = changes
    fire()
    expect(changes).toBeGreaterThan(afterStroke)
  })

  it('shows why a ride could not begin when its journal cannot be created, and rides on without recording', () => {
    const trainer = new QuietTrainer()
    const journal = new MemoryJournalStore()
    journal.failure = new Error('no space left')
    const { engine, clock, fire } = engineOn(trainer, journal, 'simulated')
    engine.start()
    expect(engine.recorder?.failure).toBe('Recording unavailable: no space left')
    expect(engine.recorder?.isRecording).toBe(false)
    expect(engine.recorder?.keepsUnfinishedRide, 'there is nothing to recover').toBe(false)
    clock.time += 3
    fire()
    expect(engine.snapshot?.workout.elapsedSeconds, 'the clock runs on').toBe(3)
  })

  it('reports a workout that cannot be flattened as the ride’s error and starts nothing', () => {
    const trainer = new QuietTrainer()
    const broken = { ...rec, document: { ...rec.document, structure: { ...rec.document.structure, steps: [] } } }
    const engine = new RideEngine({
      workout: broken,
      ftp: { watts: 250 },
      source: 'simulated',
      sensors: trainer,
      journal: new MemoryJournalStore(),
      clock: new TestClock().source,
      ticker: { restart: () => {}, stop: () => {} },
    })
    engine.start()
    expect(engine.error).not.toBeNull()
    expect(engine.snapshot).toBeNull()
    expect(engine.recorder).toBeNull()
  })

  it('keeps one set of listeners and its error when a trainer ride that could not start is pedalled', () => {
    const trainer = new QuietTrainer()
    const subscribe = vi.spyOn(trainer.trainerPowerObservations, 'subscribe')
    const broken = { ...rec, document: { ...rec.document, structure: { ...rec.document.structure, steps: [] } } }
    const engine = new RideEngine({
      workout: broken,
      ftp: { watts: 250 },
      source: 'trainer',
      sensors: trainer,
      journal: new MemoryJournalStore(),
      clock: new TestClock().source,
      ticker: { restart: () => {}, stop: () => {} },
    })
    engine.start()
    const error = engine.error
    expect(error).not.toBeNull()
    trainer.trainerPowerObservations.send(180)
    trainer.trainerPowerObservations.send(180)
    trainer.trainerPowerObservations.send(180)
    expect(subscribe).toHaveBeenCalledTimes(1)
    expect(engine.error).toBe(error)
    expect(engine.snapshot).toBeNull()
    expect(engine.recorder).toBeNull()
  })
})
