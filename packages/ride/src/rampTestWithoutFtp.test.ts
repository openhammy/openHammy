// Ported from the Swift suite RampTestWithoutFTPTests (20 cases), each under its Swift name with its
// figures. The Ramp Test is the one ride that may start with no FTP entered: its targets are fixed
// watts. Such a ride stores no FTP, so NP is shown but IF and TSS are unavailable, and the rider's first
// FTP comes only from accepting its result. Every other ride still needs an entered FTP.
//
// Where this port differs from Swift, all forced by what the web has instead:
// - the profile is `FtpProfile` (the server keeps the entries) and the answers are a
//   `FtpSuggestionStore` on `MemoryFtpDecisionStorage`; journals are on `MemoryJournalStorage`;
// - `aSecondDeviceGetsTheRideWithoutAnFTP` has no sync engine to run (the client's sync is the
//   server's, tested in apps/server): the cloud is a map, and the two devices are the codec and a
//   journal each. The heart-rate consent step of the Swift engine is not covered here;
// - the Apple Health half of `appleHealthAndFITTakeARideWithoutAnFTP` is not ported (the web has no
//   Health export); the FIT half is;
// - the journal's frames are written byte by byte as the Swift app has always written them.
import { FtpProfile, FtpProfileError } from '@openhammy/domain'
import { WorkoutError } from '@openhammy/domain/workout'
import { describe, expect, it } from 'vitest'
import { RideSyncCodec, parseRemoteRide, summarizeRide } from './codec'
import { ErgBailout, ErgBailoutError } from './erg'
import { encodeFitActivity, fitBlocker } from './fit'
import {
  FtpSuggestionStore,
  FtpTest,
  MemoryFtpDecisionStorage,
  evaluateFtpTest,
  readyForRide,
} from './ftpTest'
import { RideJournal, type StoredRide, journalName, rideEvent, rideRecord, rideSample } from './journal'
import { MemoryJournalStorage } from './journalStorage'
import type { RideContext } from './recorder'
import { WorkoutRuntime } from './runtime'
import { RideIntervalResults, RideSummaryMetrics, figureValue, unavailableText } from './summary'
import { TestClock, expectKind } from './testing'

const start = 1_790_000_000
const ramp: RideContext = { workoutId: FtpTest.ramp.workoutId, workoutName: FtpTest.ramp.name, plannedSeconds: 1_920, source: 'trainer', tolerance: 0.05 }
const endurance: RideContext = { workoutId: 'endurance-60', workoutName: 'Endurance', plannedSeconds: 3_600, source: 'trainer' }
const twentyMinute: RideContext = { workoutId: FtpTest.twentyMinute.workoutId, workoutName: '20', plannedSeconds: 1, source: 'trainer' }

/**
 * The warm-up at 100 W, then one-minute steps from 120 W up to 260 W, ridden at the target. The best
 * minute is 260 W, so the suggestion is 195 W.
 */
async function recordRamp(storage: MemoryJournalStorage, ftpWatts: number | null = null): Promise<StoredRide> {
  const journal = await RideJournal.create(storage, { startedAt: start, ftpWatts, context: ramp })
  const step = (second: number): number => (second < 300 ? 0 : Math.min(8, Math.floor((second - 300) / 60) + 1))
  const target = (index: number): number => (index === 0 ? 100 : 120 + 20 * (index - 1))
  await journal.recordEvent(rideEvent(start, 'stepEntered', { value: 0, elapsed: 0 }))
  for (let second = 0; second <= 780; second += 1) {
    const at = start + second
    if (second > 0 && step(second) !== step(second - 1)) {
      await journal.recordEvent(rideEvent(at, 'stepExited', { value: step(second - 1), elapsed: second }))
      await journal.recordEvent(rideEvent(at, 'stepEntered', { value: step(second), elapsed: second }))
    }
    // A sample's power covers the second before it.
    await journal.recordSample(rideSample(at, { power: second === 0 ? null : target(step(second - 1)), targetPower: target(step(second)), cadence: 90, heartRate: 150, elapsed: second }))
  }
  await journal.recordEvent(rideEvent(start + 780, 'ended', { elapsed: 780 }))
  await journal.finalize()
  return RideJournal.load(storage, journal.name)
}

// MARK: Journal frames as the Swift app wrote them

/** The checksum of a payload as Swift writes it: FNV-1a over 64 bits. */
function checksum(bytes: Uint8Array): Uint8Array {
  let hash = 14_695_981_039_346_656_037n
  for (const byte of bytes) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 1_099_511_628_211n)
  const out = new Uint8Array(8)
  new DataView(out.buffer).setBigUint64(0, hash)
  return out
}

/** A journal frame: big-endian length, the JSON, the checksum. */
function frame(entry: unknown): Uint8Array {
  const payload = new TextEncoder().encode(JSON.stringify(entry))
  const length = new Uint8Array(4)
  new DataView(length.buffer).setUint32(0, payload.length)
  return new Uint8Array([...length, ...payload, ...checksum(payload)])
}

function payloads(data: Uint8Array): unknown[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const result: unknown[] = []
  for (let offset = 0; offset < data.length; ) {
    const length = view.getUint32(offset)
    result.push(JSON.parse(new TextDecoder().decode(data.subarray(offset + 4, offset + 4 + length))))
    offset += 12 + length
  }
  return result
}

/** The journal entry as written by any version: `ftpWatts` is left out when null. */
const header = (id: string, ftpWatts: number | null, version: number, context: unknown): unknown => ({
  header: { id, startedAt: start - 978_307_200, ...(ftpWatts === null ? {} : { ftpWatts }), version, ...(context === null ? {} : { context }) },
})
const swiftContext = (context: RideContext): unknown => ({ workoutID: context.workoutId, workoutName: context.workoutName, plannedSeconds: context.plannedSeconds, source: context.source, ...(context.tolerance === undefined ? {} : { tolerance: context.tolerance }) })
const finalized = { outcome: { _0: 'finalized' } }

/** How apps from before this change read a journal header: the FTP is required. */
function shippedHeader(data: Uint8Array): { ftp: number; version: number } {
  const entry = (payloads(data)[0] as { header: { ftpWatts?: unknown; version: number } }).header
  if (typeof entry.ftpWatts !== 'number') throw new Error('keyNotFound: ftpWatts')
  return { ftp: entry.ftpWatts, version: entry.version }
}

describe('RampTestWithoutFTPTests', () => {
  // MARK: The ride rule

  it('onlyTheRampTestMayStartWithoutAnFTP', () => {
    expect(FtpTest.allCases.filter((test) => test.ridesWithoutFtp)).toEqual([FtpTest.ramp])
    const empty = new FtpProfile()
    expect(readyForRide(empty, FtpTest.ramp.workoutId)).toBeNull()
    for (const id of [FtpTest.twentyMinute.workoutId, 'endurance-60', 'ftp-test-ramp-copy']) {
      expectKind(() => readyForRide(empty, id), FtpProfileError, 'noExplicitFtp')
    }
    expectKind(() => readyForRide(empty, FtpTest.ramp.workoutId, new Date(Number.NaN)), FtpProfileError, 'invalidDate')
  })

  it('anEnteredFTPIsAlwaysCapturedTheRampTestIncluded', () => {
    const profile = new FtpProfile()
    expect(readyForRide(profile, FtpTest.ramp.workoutId)).toBeNull()
    const entry = profile.addManual(240, new Date((start - 60) * 1000))
    for (const id of [FtpTest.ramp.workoutId, 'endurance-60']) {
      expect(readyForRide(profile, id, new Date(start * 1000))).toEqual({ watts: 240, entryId: entry.id, entryDate: entry.date })
    }
  })

  // MARK: Runtime and ERG

  it('theRampRunsInWattsWithoutAnFTPButARelativeWorkoutDoesNot', () => {
    const clock = new TestClock()
    const runtime = new WorkoutRuntime(FtpTest.ramp.flattened(), null, clock.source)
    const state = runtime.state()
    expect(state.currentTarget?.watts === 100 && state.nextTarget?.watts === 120).toBe(true)
    runtime.setIntensityBias(1.05)
    expect(runtime.state().currentTarget?.watts).toBe(105)
    expectKind(() => new WorkoutRuntime(FtpTest.twentyMinute.flattened(), null, new TestClock().source), WorkoutError, 'invalidFTP')
    expectKind(() => new WorkoutRuntime(FtpTest.ramp.flattened(), 0, new TestClock().source), WorkoutError, 'invalidFTP')
  })

  /** Engaged with the re-release lockout over, then pedalled at 50 rpm on a 120 W target for 8 s. */
  function lowCadence(ftp: number | null, power: number): ErgBailout {
    const machine = new ErgBailout(0, 120, ftp)
    machine.start(0, 120)
    machine.tick(3, 120)
    machine.acknowledge(machine.request.id, true, 3)
    for (let t = 13; t <= 21; t += 1) machine.sample(t, 50, power, 120, ftp)
    return machine
  }

  const stalled = (machine: ErgBailout): boolean => machine.events.some((event) => event.kind.type === 'released' && event.kind.reason === 'stalled')

  it('withoutAnFTPASlowCadenceAtTheTargetIsNotAStall', () => {
    // 120 W is not above 85% of a 250 W FTP, so a slow cadence there is not a stall.
    expect(lowCadence(250, 120).state).toBe('active')
    // A missing FTP must not make the bail-out stricter.
    const machine = lowCadence(null, 120)
    expect(machine.state).toBe('active')
    expect(stalled(machine)).toBe(false)
    expectKind(() => new ErgBailout(0, 120, 0), ErgBailoutError, 'invalidInput')
  })

  it('withoutAnFTPPowerUnderHalfTheTargetFor8sIsAStall', () => {
    const machine = lowCadence(null, 50)
    expect(machine.state).toBe('released')
    expect(stalled(machine)).toBe(true)
  })

  // MARK: Journal

  it('aRampRideWithoutAnFTPRecordsRecoversAndSaves', async () => {
    const storage = new MemoryJournalStorage()
    const journal = await RideJournal.create(storage, { startedAt: start, ftpWatts: null, context: ramp })
    expect(journal.ftpWatts).toBeNull()
    await journal.recordSample(rideSample(start, { power: 100, targetPower: 100, cadence: 90, elapsed: 0 }))
    // The app was closed: launch recovery finds the ride and it can still be saved.
    const pending = (await RideJournal.unfinished(storage)).rides[0]!
    expect(pending.ftpWatts === null && JSON.stringify(pending.context) === JSON.stringify(ramp)).toBe(true)
    const reopened = await RideJournal.reopen(storage, journal.name)
    await reopened.finalize()
    const saved = (await RideJournal.saved(storage)).rides[0]!
    expect(saved.id === journal.id && saved.ftpWatts === null && saved.samples.length === 1).toBe(true)
  })

  it('everyOtherRideStillNeedsARealFTP', async () => {
    const storage = new MemoryJournalStorage()
    for (const context of [endurance, twentyMinute, null]) {
      await expect(RideJournal.create(storage, { startedAt: start, ftpWatts: null, context })).rejects.toMatchObject({ kind: 'invalidFTP' })
      const ride: StoredRide = { id: crypto.randomUUID(), startedAt: start, ftpWatts: null, context, samples: [], events: [], outcome: 'finalized' }
      await expect(RideJournal.importFinalized(storage, ride)).rejects.toMatchObject({ kind: 'invalidFTP' })
    }
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(RideJournal.create(storage, { startedAt: start, ftpWatts: bad, context: ramp })).rejects.toMatchObject({ kind: 'invalidFTP' })
    }
    expect(await storage.list()).toEqual([])
  })

  // MARK: Journal format across app versions

  it('aRideWithAnFTPIsStillWrittenTheWayOlderAppsRead', async () => {
    const storage = new MemoryJournalStorage()
    for (const context of [ramp, endurance]) {
      const journal = await RideJournal.create(storage, { startedAt: start, ftpWatts: 250, context })
      const head = shippedHeader((await storage.read(journal.name))!)
      expect(head.ftp === 250 && head.version === 1).toBe(true)
    }
  })

  it('olderAppsCannotMisreadARideWithoutAnFTP', async () => {
    const storage = new MemoryJournalStorage()
    const journal = await RideJournal.create(storage, { startedAt: start, ftpWatts: null, context: ramp })
    const data = (await storage.read(journal.name))!
    const written = (payloads(data)[0] as { header: Record<string, unknown> }).header
    expect(written['ftpWatts'] === undefined && written['version'] === 2).toBe(true)
    // An older app fails to read the header, so it lists the ride as unreadable, never as a ride
    // with a made-up FTP.
    expect(() => shippedHeader(data)).toThrow()
  })

  it('journalsOlderAppsWroteStillLoad', async () => {
    const storage = new MemoryJournalStorage()
    const id = crypto.randomUUID()
    const sample = { sample: { _0: { t: 0, power: 200, targetPower: 180, cadence: 90, elapsed: 0 } } }
    const data = new Uint8Array([...frame(header(id, 230, 1, swiftContext(endurance))), ...frame(sample), ...frame(finalized)])
    await storage.create(`${id}.ride`, data)
    const ride = await RideJournal.load(storage, `${id}.ride`)
    expect(ride.id === id && ride.ftpWatts === 230 && JSON.stringify(ride.context) === JSON.stringify(endurance)).toBe(true)
    expect(ride.samples.map((entry) => entry.power)).toEqual([200])
    expect(ride.outcome).toBe('finalized')
  })

  it('aHeaderBreakingTheFTPRuleIsRefused', async () => {
    const storage = new MemoryJournalStorage()
    const cases: { ftp: number | null; version: number; context: RideContext | null; error: string }[] = [
      { ftp: null, version: 1, context: ramp, error: 'invalidFTP' }, // version 1 always carries an FTP
      { ftp: null, version: 2, context: endurance, error: 'invalidFTP' }, // only the Ramp Test rides without one
      { ftp: null, version: 2, context: null, error: 'invalidFTP' },
      { ftp: 0, version: 2, context: ramp, error: 'invalidFTP' },
      { ftp: 250, version: 3, context: endurance, error: 'unsupportedVersion' },
    ]
    // A bad final frame counts as a torn write, so each header is followed by the outcome.
    async function write(ftp: number | null, version: number, context: RideContext | null): Promise<string> {
      const id = crypto.randomUUID()
      await storage.create(`${id}.ride`, new Uint8Array([...frame(header(id, ftp, version, context === null ? null : swiftContext(context))), ...frame(finalized)]))
      return `${id}.ride`
    }
    for (const item of cases) {
      await expect(RideJournal.load(storage, await write(item.ftp, item.version, item.context))).rejects.toMatchObject({ kind: item.error })
    }
    // A version 2 header with an FTP is valid too; the app just never needs to write one.
    expect((await RideJournal.load(storage, await write(250, 2, ramp))).ftpWatts).toBe(250)
  })

  // MARK: Summary

  it('theSummaryShowsNPButNoIFOrTSSWithoutAnFTP', async () => {
    const ride = await recordRamp(new MemoryJournalStorage())
    const record = rideRecord(ride)
    const metrics = new RideSummaryMetrics(record)
    expect(metrics.ftpWatts).toBeNull()
    const np = figureValue(metrics.normalizedPower)
    expect(np !== undefined && np > 150 && np < 260).toBe(true)
    expect(metrics.intensityFactor).toEqual({ unavailable: 'noFTP' })
    expect(metrics.trainingStressScore).toEqual({ unavailable: 'noFTP' })
    expect(unavailableText('noFTP')).toBe('No FTP on this ride')
    expect(figureValue(metrics.workKilojoules) !== undefined && metrics.averagePower !== undefined).toBe(true)

    // The same samples with an FTP give every figure, and the same NP.
    const withFtp = new RideSummaryMetrics({ ...record, ftpWatts: 250 })
    expect(withFtp.normalizedPower).toEqual(metrics.normalizedPower)
    expect(figureValue(withFtp.intensityFactor) !== undefined && figureValue(withFtp.trainingStressScore) !== undefined).toBe(true)

    // Missing power or a short ride is still the reason given first.
    const short = new RideSummaryMetrics({ ...record, samples: record.samples.slice(0, 30) })
    expect(short.intensityFactor).toEqual({ unavailable: 'tooShort' })
  })

  it('intervalResultsKeepTheRampTargetsWithoutAnFTP', async () => {
    const ride = await recordRamp(new MemoryJournalStorage())
    const results = new RideIntervalResults(rideRecord(ride), FtpTest.ramp.flattened())
    expect(results.steps).toHaveLength(9)
    expect(results.steps[0]?.targetStartWatts).toBe(100)
    expect(results.steps.at(-1)?.targetStartWatts).toBe(260)
    expect(results.steps.every((step) => step.averagePower !== undefined)).toBe(true)
  })

  // MARK: Accepting the result

  it('acceptingTheResultSetsTheRidersFirstFTP', async () => {
    const profile = new FtpProfile()
    const decisions = await FtpSuggestionStore.open(new MemoryFtpDecisionStorage(), { addManual: (watts, date) => Promise.resolve(profile.addManual(watts, date)) })
    expect(readyForRide(profile, FtpTest.ramp.workoutId)).toBeNull()
    const rides = new MemoryJournalStorage()
    const ride = await recordRamp(rides)

    const outcome = evaluateFtpTest(rideRecord(ride))?.outcome
    if (outcome?.kind !== 'suggestion') throw new Error('no suggestion')
    const { suggestion } = outcome
    expect(suggestion.watts === 195 && suggestion.measuredWatts === 260).toBe(true)
    expect(profile.currentFtp()).toBeNull() // nothing changes before the rider accepts

    const entry = await decisions.accept(suggestion, ride.id, new Date((start + 900) * 1000))
    expect(entry.watts).toBe(195)
    expect(profile.history()).toEqual([entry])
    const ftp = readyForRide(profile, 'endurance-60')
    expect(ftp?.watts === 195 && ftp?.entryId === entry.id).toBe(true)
    // The saved ride keeps the FTP it was ridden with: none.
    const saved = (await RideJournal.saved(rides)).rides[0]!
    expect(saved.ftpWatts).toBeNull()
    expect(new RideSummaryMetrics(rideRecord(saved)).intensityFactor).toEqual({ unavailable: 'noFTP' })
  })

  // MARK: Exports

  it('appleHealthAndFITTakeARideWithoutAnFTP', async () => {
    const ride = await recordRamp(new MemoryJournalStorage())
    const record = rideRecord(ride)
    expect(fitBlocker(record)).toBeUndefined()
    expect(encodeFitActivity(record).length).toBeGreaterThan(0)
  })

  // MARK: Sync

  const account = crypto.randomUUID()
  const profileId = crypto.randomUUID()

  /** The row as the server hands it back: through JSON text both ways. */
  async function row(ride: StoredRide): Promise<{ wire: Record<string, unknown>; samplesObject: Uint8Array | null }> {
    const encoded = await RideSyncCodec.encode(ride, { account, profile: profileId, summarize: summarizeRide })
    return { wire: JSON.parse(JSON.stringify(encoded.row)) as Record<string, unknown>, samplesObject: encoded.samplesObject }
  }

  it('aRideWithoutAnFTPSurvivesTheWire', async () => {
    const ride = await recordRamp(new MemoryJournalStorage())
    const { wire, samplesObject } = await row(ride)
    expect(wire['ftp_watts'] === undefined && wire['schema_version'] === 2).toBe(true)
    const summary = wire['summary'] as Record<string, unknown>
    expect(summary['normalizedPower']).toBeDefined()
    expect(summary['ftpWatts'] === undefined && summary['intensityFactor'] === undefined).toBe(true)
    expect(summary['trainingStressScore']).toBeUndefined()

    // As the server returns it: `ftp_watts` explicitly null.
    const served = { ...wire, ftp_watts: null }
    const copy = await RideSyncCodec.decode(parseRemoteRide(served), samplesObject)
    expect(copy.ftpWatts === null && JSON.stringify(copy.context) === JSON.stringify(ride.context)).toBe(true)
    expect(copy.samples).toEqual(ride.samples)
    expect(copy.events).toEqual(ride.events)
    await RideJournal.importFinalized(new MemoryJournalStorage(), copy)
  })

  it('aRideWithAnFTPStillTravelsAsSchemaOne', async () => {
    const { wire } = await row(await recordRamp(new MemoryJournalStorage(), 250))
    expect(wire['ftp_watts'] === 250 && wire['schema_version'] === 1).toBe(true)
  })

  /** How apps from before this change read a `rides` row: readable only up to schema 1, else skipped as unreadable. */
  const shippedReadable = (wire: Record<string, unknown>): boolean => typeof wire['ftp_watts'] === 'number' && (wire['schema_version'] as number) <= 1

  it('olderAppsSkipARideWithoutAnFTPAndStillReadTheRest', async () => {
    const withoutFtp = { ...(await row(await recordRamp(new MemoryJournalStorage()))).wire, ftp_watts: null }
    expect(shippedReadable(withoutFtp)).toBe(false)
    // Even a null FTP read past the version check could not be decoded as a number.
    expect(shippedReadable({ ...withoutFtp, schema_version: 1 })).toBe(false)
    expect(shippedReadable((await row(await recordRamp(new MemoryJournalStorage(), 250))).wire)).toBe(true)
  })

  it('aRowBreakingTheFTPRuleIsRefused', async () => {
    const ride = await recordRamp(new MemoryJournalStorage())
    const { wire, samplesObject } = await row(ride)
    const decode = (change: Record<string, unknown>): Promise<StoredRide> => RideSyncCodec.decode(parseRemoteRide({ ...wire, ...change }), samplesObject)
    // Schema 1 always has an FTP.
    await expect(decode({ schema_version: 1 })).rejects.toMatchObject({ kind: 'malformed' })
    // Only the Ramp Test rides without one.
    await expect(decode({ workout_id: 'endurance-60' })).rejects.toMatchObject({ kind: 'malformed' })
    await expect(decode({ schema_version: 3 })).rejects.toMatchObject({ kind: 'unsupportedVersion' })
    expect((await decode({})).ftpWatts).toBeNull()
  })

  it('aSecondDeviceGetsTheRideWithoutAnFTP', async () => {
    const cloud = new Map<string, Uint8Array>()
    const rows = new Map<string, Record<string, unknown>>()
    const a = new MemoryJournalStorage()
    const b = new MemoryJournalStorage()
    const ride = await recordRamp(a)

    // Device A pushes: the row and the samples object it names.
    const { wire, samplesObject } = await row(ride)
    rows.set(ride.id, wire)
    cloud.set(wire['samples_path'] as string, samplesObject!)

    // Device B pulls the row as the server returns it, fetches the object, and keeps the ride.
    const pulled = { ...rows.get(ride.id)!, ftp_watts: null }
    const remote = parseRemoteRide(pulled)
    const copy = await RideSyncCodec.decode(remote, cloud.get(remote.samplesPath!))
    await RideJournal.importFinalized(b, copy)
    const kept = (await RideJournal.saved(b)).rides[0]!
    expect(kept.ftpWatts).toBeNull()
    expect(kept.samples).toEqual(ride.samples)
    expect(kept.events).toEqual(ride.events)
    expect(await b.list()).toEqual([`${ride.id}.ride`])
    expect(journalName(ride.id)).toBe(`${ride.id}.ridejournal`)
  })
})
