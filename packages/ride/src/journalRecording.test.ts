// Not a Swift port: the bridge between the engine's synchronous recorder and the asynchronous journal
// (`journalRecording.ts`). Input is checked on the spot; storage failures come back afterwards.
import { describe, expect, it } from 'vitest'
import { RideJournal, rideRecord } from './journal'
import { StorageJournalStore } from './journalRecording'
import { MemoryJournalStorage, StorageError } from './journalStorage'
import { RideRecorder, type RideContext } from './recorder'
import { endingOf } from './summary'

const context: RideContext = { workoutId: 'tempo', workoutName: 'Tempo', plannedSeconds: 1_800, source: 'trainer', tolerance: 0.05 }
const started = new Date(1_790_000_000_250)

describe('StorageJournalStore', () => {
  it('records what the engine hands it, in order, and the journal holds the ride once it is flushed', async () => {
    const storage = new MemoryJournalStorage()
    const store = new StorageJournalStore(storage)
    const journal = store.create(started, 250, context)
    journal.recordEvent({ t: new Date(1_790_000_000_250), kind: 'stepEntered', value: 0, elapsed: 0 })
    journal.recordSample({ t: new Date(1_790_000_001_250), power: 200, targetPower: 210, elapsed: 1 })
    journal.recordSample({ t: new Date(1_790_000_002_250), cadence: 90, elapsed: 2 })
    journal.recordEvent({ t: new Date(1_790_000_003_250), kind: 'ended', elapsed: 3 })
    journal.finalize()
    expect(journal.outcome).toBe('finalized')
    await store.flush()
    const [saved] = (await RideJournal.saved(storage)).rides
    expect(saved).toMatchObject({ id: journal.id, startedAt: 1_790_000_000.25, ftpWatts: 250, context, outcome: 'finalized' })
    expect(saved!.events).toEqual([
      { t: 1_790_000_000.25, kind: 'stepEntered', value: 0, elapsed: 0 },
      { t: 1_790_000_003.25, kind: 'ended', value: null, elapsed: 3 },
    ])
    expect(saved!.samples).toEqual([
      { t: 1_790_000_001.25, power: 200, targetPower: 210, cadence: null, heartRate: null, speed: null, elapsed: 1 },
      { t: 1_790_000_002.25, power: null, targetPower: null, cadence: 90, heartRate: null, speed: null, elapsed: 2 },
    ])
    expect(endingOf(rideRecord(saved!))).toBe('endedEarly')
  })

  it('reads back what was recorded so far, before anything has reached storage', () => {
    const journal = new StorageJournalStore(new MemoryJournalStorage()).create(started, 250, context)
    journal.recordSample({ t: started, power: 180, elapsed: 0 })
    expect(journal.load()).toMatchObject({ id: journal.id, outcome: null, samples: [{ power: 180, elapsed: 0 }], events: [] })
    journal.discard()
    expect(journal.load()).toMatchObject({ outcome: 'discarded' })
  })

  it('refuses a bad reading on the spot and goes on recording', async () => {
    const storage = new MemoryJournalStorage()
    const store = new StorageJournalStore(storage)
    const journal = store.create(started, 250, context)
    expect(() => journal.recordSample({ t: started, power: -5 })).toThrowError(expect.objectContaining({ kind: 'invalidReading' }))
    expect(() => journal.recordEvent({ t: started, kind: 'stepEntered' })).toThrowError(expect.objectContaining({ kind: 'invalidEvent' }))
    journal.recordSample({ t: started, power: 100 })
    await store.flush()
    const [pending] = (await RideJournal.unfinished(storage)).rides
    expect(pending!.samples.map((sample) => sample.power)).toEqual([100])
  })

  it('refuses a ride that cannot be a ride before it opens anything', async () => {
    const storage = new MemoryJournalStorage()
    const store = new StorageJournalStore(storage)
    expect(() => store.create(started, null, context)).toThrowError(expect.objectContaining({ kind: 'invalidFTP' }))
    expect(() => store.create(started, 250, { ...context, plannedSeconds: Number.NaN })).toThrowError(expect.objectContaining({ kind: 'invalidHeader' }))
    expect(() => store.create(new Date(Number.NaN), 250, context)).toThrowError(expect.objectContaining({ kind: 'invalidTimestamp' }))
    await store.flush()
    expect(await storage.list()).toEqual([])
  })

  it('writes a ride with no FTP only for the Ramp Test', async () => {
    const storage = new MemoryJournalStorage()
    const store = new StorageJournalStore(storage)
    const ramp = store.create(started, null, { ...context, workoutId: 'ftp-test-ramp', workoutName: 'Ramp Test' })
    ramp.finalize()
    await store.flush()
    expect((await RideJournal.saved(storage)).rides[0]!.ftpWatts).toBeNull()
  })

  it('does not record after the ride is finished', () => {
    const journal = new StorageJournalStore(new MemoryJournalStorage()).create(started, 250, context)
    journal.finalize()
    expect(() => journal.recordSample({ t: started })).toThrowError(expect.objectContaining({ kind: 'closedRide' }))
    expect(() => journal.finalize()).toThrowError(expect.objectContaining({ kind: 'closedRide' }))
  })

  it('reports a write that failed in storage on the next call, and from flush', async () => {
    const storage = new MemoryJournalStorage()
    const failure = new StorageError('EIO', 'quota')
    const failing = Object.assign(Object.create(storage) as MemoryJournalStorage, {
      append: async (): Promise<void> => {
        throw failure
      },
    })
    const store = new StorageJournalStore(failing)
    const journal = store.create(started, 250, context)
    journal.recordSample({ t: started, power: 100 })
    await expect(store.flush()).rejects.toBe(failure)
    expect(journal.failure).toBe(failure)
    expect(() => journal.recordSample({ t: started, power: 101 })).toThrowError(expect.objectContaining({ kind: 'writerFailed' }))
    expect(() => journal.finalize()).toThrowError(expect.objectContaining({ kind: 'writerFailed' }))
  })

  it('reports a journal that could not be created', async () => {
    const storage = new MemoryJournalStorage()
    const id = crypto.randomUUID()
    await storage.create(`${id}.ride`, new Uint8Array([1]))
    const store = new StorageJournalStore(storage, () => id)
    const journal = store.create(started, 250, context)
    await expect(store.flush()).rejects.toMatchObject({ code: 'EEXIST' })
    expect(() => journal.recordSample({ t: started })).toThrowError(expect.objectContaining({ kind: 'writerFailed' }))
  })

  it('journals a ride through the engine’s recorder', async () => {
    const storage = new MemoryJournalStorage()
    const store = new StorageJournalStore(storage)
    const recorder = new RideRecorder(context, 250, store)
    expect(recorder.isRecording).toBe(true)
    recorder.sample({ elapsedSeconds: 1, paused: false, currentTarget: { watts: 200 } } as never, { power: 190 })
    recorder.finish(true, 1)
    expect(recorder.isSaved && recorder.failure === null).toBe(true)
    await store.flush()
    const [saved] = (await RideJournal.saved(storage)).rides
    expect(saved!.id).toBe(recorder.rideID)
    expect(saved!.samples).toHaveLength(1)
    expect(saved!.events.map((event) => event.kind)).toEqual(['ended'])
  })
})
