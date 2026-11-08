// Ported one to one from the Swift suite RideJournalTests (13 cases). Each case keeps its Swift name
// and its figures. The Swift tests write to a temporary folder; these write to a `MemoryJournalStorage`
// (the same `JournalStorage` the browser fills from IndexedDB), and everything that touches storage is
// awaited. Times are Unix seconds. After the Swift cases come the tests of what only this port has:
// the checksum written in 32-bit halves, and the journal's files going through the storage interface.
import { describe, expect, it } from 'vitest'
import {
  RideDeletion,
  RideJournal,
  type StoredRide,
  type RideSample,
  averageCadence,
  averageHeartRate,
  averagePower,
  journalName,
  rideEvent,
  rideFileName,
  rideRecord,
  rideSample,
} from './journal'
import { endingOf, recordedSecondsOf, rideBlocks } from './summary'
import { MemoryJournalStorage, StorageError } from './journalStorage'

const sample = (second: number, readings: Partial<Omit<RideSample, 't'>> = {}): RideSample => rideSample(second, readings)

/** The checksum of a payload as Swift writes it: FNV-1a over 64 bits, with the multiplication done as a BigInt. */
function referenceChecksum(bytes: Uint8Array): Uint8Array {
  let hash = 14_695_981_039_346_656_037n
  for (const byte of bytes) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 1_099_511_628_211n)
  const out = new Uint8Array(8)
  new DataView(out.buffer).setBigUint64(0, hash)
  return out
}

describe('RideJournalTests', () => {
  it('restartPreservesOnlyObservedSamplesAndEvents', async () => {
    const storage = new MemoryJournalStorage()
    const start = 1_000
    const journal = await RideJournal.create(storage, { startedAt: start, ftpWatts: 213 })
    await journal.recordSample(sample(1_000, { power: 190, cadence: 87 }))
    await journal.recordEvent(rideEvent(start + 1, 'dropout'))
    await journal.recordSample(sample(1_005, { cadence: 90 })) // four absent seconds are NOT generated
    await journal.recordEvent(rideEvent(start + 6, 'biasChanged', { value: 1.1 }))
    const pending = (await RideJournal.unfinished(storage)).rides[0]!
    expect(pending.id === journal.id && pending.ftpWatts === 213).toBe(true)
    expect(pending.samples).toEqual([sample(1_000, { power: 190, cadence: 87 }), sample(1_005, { cadence: 90 })])
    expect(pending.samples[1]!.power === null && pending.samples[1]!.speed === null).toBe(true)
    expect(pending.events.map((event) => event.kind)).toEqual(['dropout', 'biasChanged'])
    const recovered = await RideJournal.reopen(storage, journal.name)
    await recovered.recordSample(sample(1_006, { power: 205 }))
    await recovered.finalize()
    expect((await RideJournal.unfinished(storage)).rides).toEqual([])
    expect(recovered.name.endsWith('.ride')).toBe(true)
    expect(await storage.list()).toEqual([recovered.name])
    const saved = await RideJournal.load(storage, recovered.name)
    expect(saved.samples.map((entry) => entry.t)).toEqual([1_000, 1_005, 1_006])
    expect(saved.outcome === 'finalized' && saved.ftpWatts === 213).toBe(true)
    await expect(RideJournal.reopen(storage, recovered.name)).rejects.toMatchObject({ kind: 'closedRide' })
    await expect(recovered.recordSample(sample(1_007))).rejects.toMatchObject({ kind: 'closedRide' })
  })

  it('tornTailIsDroppedBeforeAppendingAndHeaderMustBeIntact', async () => {
    const storage = new MemoryJournalStorage()
    const journal = await RideJournal.create(storage, { startedAt: 100, ftpWatts: 200 })
    await journal.recordSample(sample(100, { power: 100 }))
    const committed = (await storage.read(journal.name))!
    // A valid prefix followed by a partial length/payload/checksum frame.
    // Partial frames, a complete final frame with a bad checksum, and a zero-filled tail.
    const tails = [
      [0, 0],
      [0, 0, 0, 80, 123, 34],
      [0, 0, 0, 2, 123, 125, 0],
      [0, 0, 0, 2, 123, 125, ...new Array<number>(8).fill(0)],
      new Array<number>(24).fill(0),
    ]
    for (const tail of tails) {
      await storage.replace(journal.name, new Uint8Array([...committed, ...tail]))
      expect((await RideJournal.load(storage, journal.name)).samples).toHaveLength(1)
      const resumed = await RideJournal.reopen(storage, journal.name)
      await resumed.recordSample(sample(102, { power: 120 }))
      expect((await RideJournal.load(storage, journal.name)).samples.map((entry) => entry.power)).toEqual([100, 120])
    }
    await storage.replace(journal.name, new Uint8Array([0, 0]))
    await expect(RideJournal.load(storage, journal.name)).rejects.toMatchObject({ kind: 'invalidHeader' })
  })

  it('corruptionAndInvalidInputsDoNotFabricateRecords', async () => {
    const storage = new MemoryJournalStorage()
    await expect(RideJournal.create(storage, { startedAt: 100, ftpWatts: Number.NaN })).rejects.toMatchObject({ kind: 'invalidFTP' })
    const journal = await RideJournal.create(storage, { startedAt: 100, ftpWatts: 200 })
    await journal.recordSample(sample(100))
    await expect(RideJournal.create(storage, { id: journal.id, startedAt: 100, ftpWatts: 200 })).rejects.toMatchObject({ code: 'EEXIST' })
    await expect(journal.recordSample(sample(101, { power: Number.POSITIVE_INFINITY }))).rejects.toMatchObject({ kind: 'invalidReading' })
    await expect(journal.recordEvent(rideEvent(101, 'stepExtended'))).rejects.toMatchObject({ kind: 'invalidEvent' })
    await expect(journal.discard(false)).rejects.toMatchObject({ kind: 'unconfirmedDiscard' })
    expect((await RideJournal.load(storage, journal.name)).samples).toHaveLength(1)
    const data = (await storage.read(journal.name))!
    data[4] = data[4]! ^ 0xff
    await storage.replace(journal.name, data)
    await expect(RideJournal.load(storage, journal.name)).rejects.toMatchObject({ kind: 'corruptRecord' })
    const other = await RideJournal.create(storage, { startedAt: 200, ftpWatts: 250 })
    const scan = await RideJournal.unfinished(storage)
    expect(scan.rides.map((ride) => ride.id)).toEqual([other.id])
    expect(scan.unreadable).toEqual([journal.name])
  })

  it('wallClockSteppingBackwardStillRecordsInArrivalOrder', async () => {
    const storage = new MemoryJournalStorage()
    const journal = await RideJournal.create(storage, { startedAt: 100, ftpWatts: 200 })
    await journal.recordSample(sample(101, { power: 150 }))
    await journal.recordSample(sample(99, { power: 151 }))
    await journal.recordSample(sample(99, { power: 152 }))
    await journal.recordEvent(rideEvent(98, 'paused'))
    const pending = (await RideJournal.unfinished(storage)).rides[0]!
    expect(pending.samples.map((entry) => entry.power)).toEqual([150, 151, 152])
    expect(pending.events.map((event) => event.kind)).toEqual(['paused'])
    expect(await storage.list()).toEqual([journal.name])
  })

  it('confirmedDiscardPersistsTerminalMarkerWithoutDeletingData', async () => {
    const storage = new MemoryJournalStorage()
    const journal = await RideJournal.create(storage, { startedAt: 100, ftpWatts: 200 })
    await journal.recordSample(sample(100, { cadence: 85 }))
    await journal.discard(true)
    expect((await RideJournal.unfinished(storage)).rides).toEqual([])
    expect((await RideJournal.load(storage, journal.name)).samples).toHaveLength(1)
    expect((await RideJournal.load(storage, journal.name)).outcome).toBe('discarded')
    expect(await storage.list()).toEqual([journal.name])
  })

  it('scanRetiresTerminalJournalLeftBeforeRename', async () => {
    const storage = new MemoryJournalStorage()
    const journal = await RideJournal.create(storage, { startedAt: 100, ftpWatts: 200 })
    const active = journal.name
    await journal.finalize()
    // Simulate an interruption after the terminal marker landed but before the rename.
    await storage.rename(journal.name, active)
    expect((await RideJournal.unfinished(storage)).rides).toEqual([])
    expect(await storage.list()).toEqual([journal.name])
    expect((await RideJournal.load(storage, journal.name)).outcome).toBe('finalized')
  })

  it('finishedRideIdCannotBeReused', async () => {
    const storage = new MemoryJournalStorage()
    const journal = await RideJournal.create(storage, { startedAt: 100, ftpWatts: 200 })
    await journal.finalize()
    await expect(RideJournal.create(storage, { id: journal.id, startedAt: 200, ftpWatts: 250 })).rejects.toMatchObject({ code: 'EEXIST' })
    expect(await storage.list()).toEqual([journal.name])
    expect((await RideJournal.load(storage, journal.name)).ftpWatts).toBe(200)
  })

  it('savedListsOnlyFinalizedRidesWithTheirContextAndEnding', async () => {
    const storage = new MemoryJournalStorage()
    const context = { workoutId: 'rec', workoutName: 'Recovery Spin 40', plannedSeconds: 2_400, source: 'simulated' as const }
    const completed = await RideJournal.create(storage, { startedAt: 100, ftpWatts: 250, context })
    await completed.recordSample(sample(100, { targetPower: 100, elapsed: 0 }))
    await completed.recordEvent(rideEvent(101, 'paused'))
    await completed.recordEvent(rideEvent(105, 'resumed'))
    await completed.recordSample(sample(106, { targetPower: 125, elapsed: 2 }))
    await completed.recordEvent(rideEvent(106, 'workoutCompleted'))
    await completed.finalize()
    const ended = await RideJournal.create(storage, { startedAt: 300, ftpWatts: 250, context })
    await ended.recordEvent(rideEvent(301, 'ended'))
    await ended.finalize()
    const discarded = await RideJournal.create(storage, { startedAt: 400, ftpWatts: 250, context })
    await discarded.discard(true)
    const open = await RideJournal.create(storage, { startedAt: 500, ftpWatts: 250, context })
    await storage.create(`${crypto.randomUUID()}.ride`, new Uint8Array([1, 2, 3]))

    const saved = await RideJournal.saved(storage)
    expect(saved.rides.map((ride) => ride.id)).toEqual([ended.id, completed.id])
    expect(saved.unreadable).toHaveLength(1)
    const first = saved.rides.at(-1)!
    expect(first.context).toEqual(context)
    expect(endingOf(rideRecord(first))).toBe('completed')
    expect(recordedSecondsOf(rideRecord(first))).toBe(2)
    expect(first.samples.every((entry) => entry.power === null && entry.cadence === null && entry.heartRate === null)).toBe(true)
    expect(endingOf(rideRecord(saved.rides[0]!))).toBe('endedEarly')
    expect(recordedSecondsOf(rideRecord(saved.rides[0]!))).toBeUndefined()
    expect((await RideJournal.unfinished(storage)).rides.map((ride) => ride.id)).toEqual([open.id])
    expect(journalName(open.id)).toBe(open.name)
    expect((await RideJournal.load(storage, discarded.name)).outcome).toBe('discarded')
  })

  it('recoveredRideIsInterruptedAndKeepsContext', async () => {
    const storage = new MemoryJournalStorage()
    const context = { workoutId: 'end', workoutName: 'Endurance 60', plannedSeconds: 3_600, source: 'simulated' as const }
    const journal = await RideJournal.create(storage, { startedAt: 100, ftpWatts: 250, context })
    await journal.recordSample(sample(130, { targetPower: 140, elapsed: 30 }))
    const pending = (await RideJournal.unfinished(storage)).rides[0]!
    expect(pending.context).toEqual(context)
    expect(recordedSecondsOf(rideRecord(pending))).toBe(30)
    const recovered = await RideJournal.reopen(storage, journalName(pending.id))
    expect(recovered.context).toEqual(context)
    await recovered.finalize()
    const saved = (await RideJournal.saved(storage)).rides[0]!
    expect(endingOf(rideRecord(saved)) === 'interrupted' && recordedSecondsOf(rideRecord(saved)) === 30 && saved.ftpWatts === 250).toBe(true)
    const writer = await RideJournal.create(storage, { startedAt: 200, ftpWatts: 250 })
    await expect(writer.recordSample(sample(200, { elapsed: -1 }))).rejects.toMatchObject({ kind: 'invalidReading' })
    await expect(
      RideJournal.create(storage, { startedAt: 300, ftpWatts: 250, context: { workoutId: 'x', workoutName: 'X', plannedSeconds: Number.NaN, source: 'simulated' } }),
    ).rejects.toMatchObject({ kind: 'invalidHeader' })
  })

  it('observedAveragesIgnoreMissingAndNeverUseTargetWatts', async () => {
    const storage = new MemoryJournalStorage()
    const journal = await RideJournal.create(storage, { startedAt: Date.now() / 1000, ftpWatts: 250 })
    const record = (power: number | null, heartRate: number | null, cadence: number | null, target: number) =>
      journal.recordSample(rideSample(Date.now() / 1000, { power, targetPower: target, cadence, heartRate }))
    await record(null, null, null, 900)
    await record(180, 110, 70, 900)
    await record(null, 130, 90, 900)
    await record(220, null, null, 900)
    await journal.finalize()
    const ride = await RideJournal.load(storage, journal.name)
    expect(averagePower(ride)).toBe(200)
    expect(averageHeartRate(ride)).toBe(120)
    expect(averageCadence(ride)).toBe(80)
    const absent = await RideJournal.create(storage, { startedAt: Date.now() / 1000, ftpWatts: 250 })
    await absent.recordSample(rideSample(Date.now() / 1000, { targetPower: 200 }))
    const noSensors = await RideJournal.load(storage, absent.name)
    expect(averagePower(noSensors) === null && averageHeartRate(noSensors) === null && averageCadence(noSensors) === null).toBe(true)
  })

  it('blocksRequireRecordedRuntimeEntryExitAndSkipEvidence', async () => {
    const storage = new MemoryJournalStorage()
    const now = (): number => Date.now() / 1000
    const journal = await RideJournal.create(storage, { startedAt: now(), ftpWatts: 250 })
    const record = (kind: Parameters<typeof rideEvent>[1], elapsed: number, index?: number) =>
      journal.recordEvent(rideEvent(now(), kind, { value: index ?? null, elapsed }))
    await record('stepEntered', 0, 0)
    await record('stepExited', 60, 0)
    await record('stepEntered', 60, 1)
    await record('stepSkipped', 80, 1)
    await record('stepExited', 80, 1)
    await record('stepEntered', 80, 2)
    await journal.recordSample(rideSample(now(), { targetPower: 200, elapsed: 91 }))
    const partial = await RideJournal.load(storage, journal.name)
    expect(rideBlocks(rideRecord(partial))).toEqual([
      { index: 0, elapsedSeconds: 60, status: 'completed' },
      { index: 1, elapsedSeconds: 20, status: 'skipped' },
      { index: 2, elapsedSeconds: 11, status: 'partial' },
    ])
    await record('stepExited', 100, 2)
    await record('workoutCompleted', 100)
    await journal.finalize()
    const finished = await RideJournal.load(storage, journal.name)
    expect(rideBlocks(rideRecord(finished)).at(-1)).toEqual({ index: 2, elapsedSeconds: 20, status: 'completed' })
    const old = await RideJournal.create(storage, { startedAt: now(), ftpWatts: 250 })
    await old.recordEvent(rideEvent(now(), 'workoutCompleted'))
    await old.finalize()
    expect(rideBlocks(rideRecord(await RideJournal.load(storage, old.name)))).toEqual([])
    const noSample = await RideJournal.create(storage, { startedAt: now(), ftpWatts: 250 })
    await noSample.recordEvent(rideEvent(now(), 'stepEntered', { value: 0, elapsed: 0 }))
    await noSample.recordEvent(rideEvent(now(), 'ended', { elapsed: 5 }))
    await noSample.finalize()
    expect(rideBlocks(rideRecord(await RideJournal.load(storage, noSample.name)))).toEqual([{ index: 0, elapsedSeconds: 5, status: 'partial' }])
    const writer = await RideJournal.create(storage, { startedAt: now(), ftpWatts: 250 })
    await expect(writer.recordEvent(rideEvent(now(), 'stepEntered', { value: -1, elapsed: 0 }))).rejects.toMatchObject({ kind: 'invalidEvent' })
  })

  it('journalWrittenBeforeContextExistedStillLoads', async () => {
    const storage = new MemoryJournalStorage()
    const id = crypto.randomUUID()
    const payload = new TextEncoder().encode(`{"header":{"id":"${id}","startedAt":0,"ftpWatts":210,"version":1}}`)
    const length = new Uint8Array(4)
    new DataView(length.buffer).setUint32(0, payload.length)
    await storage.create(journalName(id), new Uint8Array([...length, ...payload, ...referenceChecksum(payload)]))
    const ride = (await RideJournal.unfinished(storage)).rides[0]!
    expect(ride.id === id && ride.ftpWatts === 210 && ride.context === null && endingOf(rideRecord(ride)) === 'interrupted').toBe(true)
  })

  it('savedRideCountMatchesTheSavedRidesWithoutReplayingThem', async () => {
    const storage = new MemoryJournalStorage()
    expect(await RideJournal.savedRideCount(storage)).toBe(0)

    const ride = async (second: number): Promise<RideJournal> => {
      const journal = await RideJournal.create(storage, { startedAt: second, ftpWatts: 250 })
      await journal.recordSample(sample(second, { power: 200 }))
      return journal
    }
    await (await ride(1_000)).finalize()
    await (await ride(2_000)).finalize()
    await (await ride(3_000)).discard(true)
    await ride(4_000) // still being recorded
    const imported: StoredRide = {
      id: crypto.randomUUID(),
      startedAt: 5_000,
      ftpWatts: 230,
      context: null,
      samples: [sample(5_000, { power: 180 })],
      events: [],
      outcome: 'finalized',
    }
    await RideJournal.importFinalized(storage, imported)
    expect(await RideJournal.savedRideCount(storage)).toBe(3)

    // A deleted ride isn't counted, even while its file is still there.
    const deleted = await ride(6_000)
    await deleted.finalize()
    expect(await RideJournal.savedRideCount(storage)).toBe(4)
    await RideDeletion.delete(storage, deleted.id)
    expect(await RideJournal.savedRideCount(storage)).toBe(3)
    const interrupted = await ride(7_000)
    await interrupted.finalize()
    const tombstone = new TextEncoder().encode(`{"id":"${interrupted.id}","deletedAt":"2026-10-09T00:00:00Z"}`)
    await storage.create(`${interrupted.id}.ridedeleted`, tombstone)
    expect(await RideJournal.savedRideCount(storage)).toBe(3)

    // A torn write after the outcome is replayed, and still counts as saved.
    const torn = await ride(8_000)
    await torn.finalize()
    await storage.append(torn.name, new Uint8Array(7))
    expect(await RideJournal.savedRideCount(storage)).toBe(4)
    expect((await RideJournal.saved(storage, await RideDeletion.deletedIds(storage))).rides).toHaveLength(4)

    // Only the last frame is read: damage before it goes unnoticed by the count.
    const damaged = await ride(9_000)
    await damaged.finalize()
    const bytes = (await storage.read(damaged.name))!
    bytes[6] = bytes[6]! ^ 0xff
    await storage.replace(damaged.name, bytes)
    expect(await RideJournal.savedRideCount(storage)).toBe(5)
    expect((await RideJournal.saved(storage)).unreadable).toEqual([damaged.name])
  })
})

describe('the journal over its storage', () => {
  it('writes the checksum in 32-bit halves exactly as the 64-bit FNV-1a', async () => {
    const storage = new MemoryJournalStorage()
    const journal = await RideJournal.create(storage, { startedAt: 1_790_000_000.25, ftpWatts: 250 })
    for (let second = 0; second < 40; second += 1) await journal.recordSample(sample(1_790_000_000.25 + second + 0.0123, { power: 100 + second * 7.5, elapsed: second }))
    const bytes = (await storage.read(journal.name))!
    const view = new DataView(bytes.buffer)
    let offset = 0
    let frames = 0
    while (offset < bytes.length) {
      const length = view.getUint32(offset)
      const payload = bytes.subarray(offset + 4, offset + 4 + length)
      expect(bytes.subarray(offset + 4 + length, offset + 12 + length)).toEqual(referenceChecksum(payload))
      offset += 12 + length
      frames += 1
    }
    expect(frames).toBe(41)
  })

  it('writes the frames Swift reads: the header carries no FTP for a ride without one, as version 2', async () => {
    const storage = new MemoryJournalStorage()
    const context = { workoutId: 'ftp-test-ramp', workoutName: 'Ramp Test', plannedSeconds: 1_800, source: 'trainer' as const, tolerance: 0.05 }
    const journal = await RideJournal.create(storage, { startedAt: 978_307_200 + 12.5, ftpWatts: null, context })
    const bytes = (await storage.read(journal.name))!
    const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, bytes.length - 8)))
    expect(header).toEqual({
      header: { id: journal.id, startedAt: 12.5, version: 2, context: { workoutID: 'ftp-test-ramp', workoutName: 'Ramp Test', plannedSeconds: 1_800, source: 'trainer', tolerance: 0.05 } },
    })
    await expect(RideJournal.create(storage, { startedAt: 1, ftpWatts: null })).rejects.toMatchObject({ kind: 'invalidFTP' })
    await expect(RideJournal.create(storage, { startedAt: 1, ftpWatts: null, context: { ...context, workoutId: 'ftp-test-ramp-ftp' } })).rejects.toMatchObject({ kind: 'invalidFTP' })
    expect((await RideJournal.load(storage, journal.name)).ftpWatts).toBeNull()
  })

  it('refuses a header from a newer build and one that claims version 1 without an FTP', async () => {
    const storage = new MemoryJournalStorage()
    const frame = (json: string): number[] => {
      const payload = new TextEncoder().encode(json)
      const length = new Uint8Array(4)
      new DataView(length.buffer).setUint32(0, payload.length)
      return [...length, ...payload, ...referenceChecksum(payload)]
    }
    // A bad header that is not the last frame: only the last frame can be an unfinished write.
    const sampleFrame = frame('{"sample":{"_0":{"t":1}}}')
    const id = crypto.randomUUID()
    await storage.create('future.ridejournal', new Uint8Array([...frame(`{"header":{"id":"${id}","startedAt":0,"ftpWatts":210,"version":3}}`), ...sampleFrame]))
    await storage.create('noftp.ridejournal', new Uint8Array([...frame(`{"header":{"id":"${id}","startedAt":0,"version":1}}`), ...sampleFrame]))
    await expect(RideJournal.load(storage, 'future.ridejournal')).rejects.toMatchObject({ kind: 'unsupportedVersion' })
    await expect(RideJournal.load(storage, 'noftp.ridejournal')).rejects.toMatchObject({ kind: 'invalidFTP' })
  })

  it('keeps writes in the order they were called when the caller does not wait', async () => {
    const storage = new MemoryJournalStorage()
    const journal = await RideJournal.create(storage, { startedAt: 100, ftpWatts: 200 })
    const writes = Array.from({ length: 50 }, (_, second) => journal.recordSample(sample(100 + second, { power: second })))
    writes.push(journal.finalize())
    await Promise.all(writes)
    expect((await RideJournal.load(storage, journal.name)).samples.map((entry) => entry.power)).toEqual(Array.from({ length: 50 }, (_, second) => second))
  })

  it('stops writing after a write fails, as Swift does, and says why', async () => {
    const storage = new MemoryJournalStorage()
    const journal = await RideJournal.create(storage, { startedAt: 100, ftpWatts: 200 })
    await journal.recordSample(sample(100, { power: 100 }))
    const failing = Object.create(storage) as MemoryJournalStorage
    failing.append = async () => {
      throw new StorageError('EIO')
    }
    const broken = await RideJournal.reopen(storage, journal.name)
    ;(broken as unknown as { storage: MemoryJournalStorage }).storage = failing
    await expect(broken.recordSample(sample(101))).rejects.toMatchObject({ code: 'EIO' })
    await expect(broken.recordSample(sample(102))).rejects.toMatchObject({ kind: 'writerFailed' })
    await expect(broken.finalize()).rejects.toMatchObject({ kind: 'writerFailed' })
  })

  it('imports a finished ride only once, and not over a ride still being recorded', async () => {
    const storage = new MemoryJournalStorage()
    const recording = await RideJournal.create(storage, { startedAt: 100, ftpWatts: 200 })
    const ride: StoredRide = { id: recording.id, startedAt: 100, ftpWatts: 200, context: null, samples: [], events: [], outcome: 'finalized' }
    await expect(RideJournal.importFinalized(storage, ride)).rejects.toMatchObject({ code: 'EEXIST' })
    expect(await storage.exists(rideFileName(recording.id))).toBe(false)
  })

  it('deletes a saved ride and keeps its tombstone, but not a ride still being recorded', async () => {
    const storage = new MemoryJournalStorage()
    const saved = await RideJournal.create(storage, { startedAt: 100, ftpWatts: 200 })
    await saved.finalize()
    const recording = await RideJournal.create(storage, { startedAt: 200, ftpWatts: 200 })
    expect(await RideDeletion.delete(storage, saved.id)).toBe(true)
    expect(await RideDeletion.delete(storage, saved.id)).toBe(false)
    expect(await RideDeletion.isDeleted(storage, saved.id)).toBe(true)
    expect(await RideDeletion.deletedIds(storage)).toEqual(new Set([saved.id]))
    expect((await RideJournal.saved(storage)).rides).toEqual([])
    await expect(RideDeletion.delete(storage, recording.id)).rejects.toMatchObject({ kind: 'unfinished' })
    expect(await RideDeletion.isDeleted(storage, recording.id)).toBe(false)
  })
})
