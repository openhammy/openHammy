// Ported one to one from the Swift suites RideSyncCodecTests (15 cases) and SyncLocalAdoptionTests
// (4 cases), 19 in all, each under its Swift name with its figures. Two need the sync client, which is
// not in this slice, and are `it.todo` where they stood, naming what they wait for: the server page
// (`PullPage`, two cases).
// Times are Unix seconds. After the Swift cases come the tests of what only this port has:
// the frozen objects the Swift encoder wrote read, and write back to the same JSON.
import { gzipSync, gunzipSync } from 'node:zlib'
import { FtpProfile, timestampOf } from '@openhammy/domain'
import { parseRideDetail } from '@openhammy/domain/rideRows'
import { loadFixture } from '@openhammy/domain/fixtures/rides'
import { describe, expect, it } from 'vitest'
import {
  Gzip,
  RideSyncCodec,
  type RemoteRide,
  type RideSummarizer,
  SyncDate,
  SyncHash,
  decodeWireEvent,
  parseRemoteRide,
  samplesDocument,
  sortedJson,
  summarizeRide,
} from './codec'
import { FtpSuggestionStore, FtpTest, MemoryFtpDecisionStorage } from './ftpTest'
import { RideJournal, type RideEvent, type StoredRide, type RideSample, rideEvent, rideSample } from './journal'
import { MemoryJournalStorage } from './journalStorage'
import type { RideContext } from './recorder'

const account = crypto.randomUUID()
const profile = crypto.randomUUID()
const start = 1_790_000_000.25

/** Fixed figures for the cases that check the rest of the row; `summarizeRide` works out the real ones. */
const summarize: RideSummarizer = () => ({
  summary: {
    duration: 29,
    powerCoverage: 1,
    ftpWatts: 250,
    averagePower: 230,
    normalizedPower: null,
    intensityFactor: null,
    trainingStressScore: null,
    workKilojoules: null,
    averageHeartRate: null,
    maximumHeartRate: null,
    averageCadence: 90.5,
    maximumCadence: 90.5,
  },
  stepResults: { tolerance: 0.05, controlledResistance: false, steps: [], spans: [] },
})

const defaultContext: RideContext = { workoutId: 'tempo', workoutName: 'Tempo', plannedSeconds: 1_800, source: 'trainer', tolerance: 0.05 }

function record(samples = 30, context: RideContext | null = defaultContext): StoredRide {
  const rideSamples: RideSample[] = Array.from({ length: samples }, (_, second) =>
    rideSample(start + (second + 0.0123), {
      power: second % 9 === 0 ? null : 210 + second,
      targetPower: 200,
      cadence: second % 2 === 0 ? 90.5 : null,
      elapsed: second,
    }),
  )
  return {
    id: crypto.randomUUID(),
    startedAt: start,
    ftpWatts: 250,
    context,
    samples: rideSamples,
    events: [
      rideEvent(start, 'stepEntered', { value: 0, elapsed: 0 }),
      rideEvent(start + 5, 'ergReleased', { elapsed: 5 }),
      rideEvent(start + 9, 'biasChanged', { value: 1.05, elapsed: 9 }),
      rideEvent(start + samples, 'stepExited', { value: 0, elapsed: samples }),
      rideEvent(start + samples, 'workoutCompleted', { elapsed: samples }),
    ],
    outcome: 'finalized',
  }
}

/** The row as the server hands it back: through JSON text both ways. */
const pulled = (row: unknown): RemoteRide => parseRemoteRide(JSON.parse(JSON.stringify(row)))

/** Through the wire format both ways: what one device sends is what another reads. */
async function roundTrip(ride: StoredRide): Promise<StoredRide> {
  const encoded = await RideSyncCodec.encode(ride, { account, profile, summarize })
  return RideSyncCodec.decode(pulled(encoded.row), encoded.samplesObject)
}

describe('RideSyncCodecTests', () => {
  // MARK: Gzip

  it('gzipRoundTripsAndIsDeterministic', async () => {
    const data = Uint8Array.from({ length: 5_000 }, (_, index) => (index * 7) & 0xff)
    const packed = await Gzip.compress(data)
    expect(await Gzip.decompress(packed)).toEqual(data)
    expect(await Gzip.compress(data)).toEqual(packed) // the same ride always makes the same bytes
    expect([...packed.subarray(0, 2)]).toEqual([0x1f, 0x8b])
  })

  it('gzipReadsWhatOtherToolsWrite', async () => {
    // python3: gzip.compress(payload, mtime=0)
    const fixture = Uint8Array.from(Buffer.from('H4sIAAAAAAAC/6tWKkstKs7Mz1OyMtRRSs4vzStRsjLSUQKS0YZ6pjpGeqaxOkoF+eWpRUARIwMDnbzSnJzYWgDPWfOFOAAAAA==', 'base64'))
    const text = new TextDecoder().decode(await Gzip.decompress(fixture))
    expect(text).toBe('{"version":1,"count":2,"t":[1.5,2.5],"power":[200,null]}')
  })

  it('gzipOutputIsReadableByGunzip', async () => {
    const data = new Uint8Array([...new TextEncoder().encode('samples '), ...new Uint8Array(4_000).fill(65)])
    // Node's zlib stands in for /usr/bin/gunzip.
    expect(new Uint8Array(gunzipSync(await Gzip.compress(data)))).toEqual(data)
  })

  it('gzipRefusesGarbageAndCorruption', async () => {
    await expect(Gzip.decompress(new TextEncoder().encode('plain text, not gzip'))).rejects.toMatchObject({ kind: 'notGzip' })
    const packed = await Gzip.compress(new Uint8Array(2_000).fill(7))
    packed[packed.length - 6] = packed[packed.length - 6]! ^ 0xff // damage the checksum
    await expect(Gzip.decompress(packed)).rejects.toMatchObject({ kind: 'corrupt' })
  })

  // MARK: Timestamps

  it('timestampsKeepMicrosecondsAndReadPostgresForms', () => {
    const date = 1_790_000_000.123456
    const text = SyncDate.string(date)
    expect(text).toBe('2026-09-21T14:13:20.123456Z')
    expect(Math.abs(SyncDate.parse(text)! - date)).toBeLessThan(1e-6)
    expect(SyncDate.parse('2026-09-21T14:13:20+00:00')).toBe(1_790_000_000)
    const short = SyncDate.parse('2026-09-21T14:13:20.5+00:00')!
    expect(Math.abs(short - 1_790_000_000.5)).toBeLessThan(1e-6)
    const offset = SyncDate.parse('2026-09-21T16:13:20.123456+02:00')!
    expect(Math.abs(offset - date)).toBeLessThan(1e-6)
    expect(SyncDate.parse('not a date')).toBeUndefined()
  })

  // MARK: The ride on the wire

  it('aRideSurvivesTheWireExactly', async () => {
    const ride = record()
    const copy = await roundTrip(ride)
    expect(copy.samples).toEqual(ride.samples) // every reading and every instant, bit for bit
    expect(copy.events).toEqual(ride.events)
    expect(copy.context).toEqual(ride.context)
    expect(copy.id === ride.id && copy.ftpWatts === ride.ftpWatts && copy.outcome === 'finalized').toBe(true)
    expect(Math.abs(copy.startedAt - ride.startedAt)).toBeLessThan(1e-6)
  })

  it('aRideWithoutContextOrSamplesStillRoundTrips', async () => {
    const bare: StoredRide = { id: crypto.randomUUID(), startedAt: start, ftpWatts: 200, context: null, samples: [], events: [rideEvent(start, 'ended', { elapsed: 0 })], outcome: 'finalized' }
    const encoded = await RideSyncCodec.encode(bare, { account, profile, summarize })
    expect(encoded.samplesObject === null && encoded.row.samples_path === undefined).toBe(true)
    const copy = await roundTrip(bare)
    expect(copy.context === null && copy.samples.length === 0).toBe(true)
    expect(copy.events).toEqual(bare.events)
  })

  // MARK: Event kinds across app versions

  /** Every event kind the app knew when rides first synced. An app from then reads `kind` as one of these and skips the whole ride when it cannot. */
  const shippedKinds = new Set([
    'erg_released', 'erg_resumed', 'dropout', 'reconnect', 'paused', 'resumed', 'step_skipped', 'step_extended', 'bias_changed', 'interval_extended',
    'workout_completed', 'ended', 'step_entered', 'step_exited', 'spinning_up', 'held_off', 'manual_erg_resume', 'control_granted', 'control_lost',
    'command_failed', 'free_effort_released', 'free_effort_release_failed',
  ])

  function heldOffRide(): StoredRide {
    const ride = record()
    const events: RideEvent[] = [...ride.events]
    events.splice(
      3,
      0,
      rideEvent(start + 12, 'ergReleased', { elapsed: 12 }),
      rideEvent(start + 12, 'ergHeldOff', { elapsed: 12 }),
      rideEvent(start + 22, 'spinningUp', { elapsed: 22 }),
      rideEvent(start + 25, 'ergResumed', { elapsed: 25 }),
    )
    return { ...ride, events }
  }

  it('aHeldOffRideSurvivesTheWireExactly', async () => {
    const ride = heldOffRide()
    const copy = await roundTrip(ride)
    expect(copy.events).toEqual(ride.events)
    expect(copy.events.filter((event) => event.kind === 'ergHeldOff').map((event) => event.elapsed)).toEqual([12])
  })

  it('heldOffTravelsAsAKindAppsBeforeItCanRead', async () => {
    const encoded = await RideSyncCodec.encode(heldOffRide(), { account, profile, summarize })
    const wire = (JSON.parse(JSON.stringify(encoded.row)) as { events: { kind: string; detail?: string; elapsed?: number }[] }).events
    const heldOff = wire.filter((event) => event.detail !== undefined)
    expect(heldOff).toHaveLength(1)
    expect(heldOff[0]!.kind).toBe('held_off')
    expect(heldOff[0]!.detail).toBe('erg_held_off')
    // An app from before reads every event, so the ride is not skipped as unreadable.
    const shipped = wire.filter((event) => shippedKinds.has(event.kind))
    expect(shipped).toHaveLength(wire.length)
    expect(shipped.filter((event) => event.kind === 'held_off').map((event) => event.elapsed)).toEqual([12])
  })

  it('aLegacyOrUnknownDetailFallsBackToTheKind', () => {
    const json = `[{"t":1,"kind":"held_off","elapsed":1},
       {"t":2,"kind":"held_off","detail":"erg_held_off","elapsed":2},
       {"t":3,"kind":"erg_released","detail":"erg_released_by_a_later_app","elapsed":3}]`
    const events = (JSON.parse(json) as unknown[]).map(decodeWireEvent)
    // Build 0.2.0 wrote `held_off` without a detail; a detail from a later app is not known here.
    expect(events.map((event) => event.kind)).toEqual(['heldOff', 'ergHeldOff', 'ergReleased'])
  })

  it('theObjectNameFixesItsContentAndMatchesTheServerRule', async () => {
    const ride = record()
    const encoded = await RideSyncCodec.encode(ride, { account, profile, summarize })
    const object = encoded.samplesObject!
    const sha = await SyncHash.sha256Hex(object)
    expect(encoded.row.samples_sha256 === sha && encoded.row.samples_bytes === object.length).toBe(true)
    expect(encoded.row.samples_path).toBe(`${account.toLowerCase()}/${profile.toLowerCase()}/${ride.id.toLowerCase()}-${sha}.json.gz`)
    // The same ride encodes to the same name and bytes (a retry sends the same object).
    const again = await RideSyncCodec.encode(ride, { account, profile, summarize })
    expect(again.row.samples_path === encoded.row.samples_path && again.samplesObject!.every((byte, index) => byte === object[index])).toBe(true)
  })

  it('theRowCarriesTheSummaryAndIntervalResults', async () => {
    const encoded = await RideSyncCodec.encode(record(120), { account, profile, summarize: summarizeRide })
    const json = JSON.parse(JSON.stringify(encoded.row)) as Record<string, any>
    expect(json['ending']).toBe('completed')
    expect(json['sample_count']).toBe(120)
    expect(json['calc_version']).toBe(RideSyncCodec.calculationVersion)
    expect(json['summary']['ftpWatts']).toBe(250)
    expect(json['summary']['averagePower']).toBeDefined()
    expect(json['step_results']['steps']).toHaveLength(1)
    expect(json['step_results']['spans'][0]['kind']).toBe('erg_released')
    expect(json['events']).toHaveLength(5)
  })

  it('aTamperedOrFutureObjectIsRefused', async () => {
    const ride = record()
    const encoded = await RideSyncCodec.encode(ride, { account, profile, summarize })
    const remote = pulled(encoded.row)
    const damaged = encoded.samplesObject!.slice()
    damaged[Math.floor(damaged.length / 2)] = damaged[Math.floor(damaged.length / 2)]! ^ 0x55
    await expect(RideSyncCodec.decode(remote, damaged)).rejects.toMatchObject({ kind: 'checksumMismatch' })
    await expect(RideSyncCodec.decode(remote, null)).rejects.toMatchObject({ kind: 'malformed' })
    const future = parseRemoteRide(
      JSON.parse(`{"id":"${ride.id}","started_at":"2026-09-21T14:13:20Z","ftp_watts":250,"events":[],"sample_count":0,"schema_version":99}`),
    )
    await expect(RideSyncCodec.decode(future, null)).rejects.toMatchObject({ kind: 'unsupportedVersion' })
  })

  // MARK: What the server sends

  // Needs the sync client's server page (PullPage, SyncCursor, FTP entries and decisions, workouts).
  it.todo('aServerPageDecodesAndSeparatesUnknownKindsFromUnreadableRows')
  it.todo('theEmptyServerReplyHasNoCursor')
})

describe('SyncLocalAdoptionTests', () => {
  it('importedRidesAreOrdinaryFinishedRidesAndNeverOverwrite', async () => {
    const rides = new MemoryJournalStorage()
    const begin = 1_790_000_000
    const ride: StoredRide = {
      id: crypto.randomUUID(),
      startedAt: begin,
      ftpWatts: 250,
      context: { workoutId: 'w', workoutName: 'W', plannedSeconds: 60, source: 'trainer' },
      samples: [rideSample(begin, { power: 200, targetPower: 200, elapsed: 0 })],
      events: [rideEvent(begin, 'ended', { elapsed: 0 })],
      outcome: 'finalized',
    }
    await RideJournal.importFinalized(rides, ride)
    expect((await RideJournal.saved(rides)).rides).toEqual([ride])
    expect((await RideJournal.unfinished(rides)).rides).toEqual([])
    expect(await rides.list()).toEqual([`${ride.id}.ride`]) // no staging file left behind
    await expect(RideJournal.importFinalized(rides, ride)).rejects.toMatchObject({ code: 'EEXIST' })
    expect(await RideJournal.load(rides, `${ride.id}.ride`)).toEqual(ride)
  })

  it('anUnfinishedOrInvalidRideIsNotImported', async () => {
    const rides = new MemoryJournalStorage()
    const begin = Date.now() / 1000
    const open: StoredRide = { id: crypto.randomUUID(), startedAt: begin, ftpWatts: 250, context: null, samples: [], events: [], outcome: null }
    await expect(RideJournal.importFinalized(rides, open)).rejects.toMatchObject({ kind: 'corruptRecord' })
    const noFtp: StoredRide = { id: crypto.randomUUID(), startedAt: begin, ftpWatts: 0, context: null, samples: [], events: [], outcome: 'finalized' }
    await expect(RideJournal.importFinalized(rides, noFtp)).rejects.toMatchObject({ kind: 'invalidFTP' })
    expect(await rides.list()).toEqual([])
  })

  // The Swift case also reopens the store from its file; the entries live on the server here, so the
  // history is read back from the profile itself.
  it('adoptingFTPEntriesKeepsIdsIsIdempotentAndNeverRemoves', () => {
    const profile = new FtpProfile()
    const local = profile.addManual(240, new Date(1_780_000_000_000))
    const remote = { id: crypto.randomUUID(), date: timestampOf(new Date(1_785_000_000_000)), watts: 260 }
    expect(profile.adopt([remote, remote, local])).toBe(1)
    expect(profile.adopt([remote])).toBe(0)
    expect(profile.history().map((entry) => entry.id)).toEqual([remote.id, local.id]) // newest first
    expect(profile.currentFtp(new Date(1_790_000_000_000))?.watts).toBe(260)
    expect(profile.history()).toHaveLength(2)
  })

  it('adoptingDecisionsKeepsTheLocalAnswerAndOnlyFillsAMissingEntry', async () => {
    const profile = new FtpProfile()
    const store = await FtpSuggestionStore.open(new MemoryFtpDecisionStorage(), { addManual: (watts, date) => Promise.resolve(profile.addManual(watts, date)) })
    const ride = crypto.randomUUID()
    const other = crypto.randomUUID()
    const when = new Date(1_790_000_000_000)
    await store.dismiss({ test: FtpTest.ramp, watts: 200, measuredWatts: 300, windowStart: 0, coverage: 1 }, ride, when)
    const incoming = [
      { rideId: ride, choice: 'accepted' as const, watts: 999, date: when, entryId: crypto.randomUUID() },
      { rideId: other, choice: 'accepted' as const, watts: 250, date: when, entryId: null },
    ]
    expect(await store.adopt(incoming)).toBe(1) // only the ride the rider had not answered
    expect(store.decision(ride)?.choice).toBe('dismissed')
    expect(store.decision(other)?.watts).toBe(250)
    // The entry id of an acceptance arrives later and is filled in.
    const entry = crypto.randomUUID()
    expect(await store.adopt([{ rideId: other, choice: 'accepted' as const, watts: 250, date: when, entryId: entry }])).toBe(1)
    expect(store.decision(other)?.entryId).toBe(entry)
    expect(await store.adopt(incoming)).toBe(0)
    expect(store.all()).toHaveLength(2)
    expect(profile.history()).toEqual([]) // adopting never touches the FTP profile
  })
})

describe('the rides the Swift encoder wrote', () => {
  const withSamples = ['structured-intervals', 'ended-early', 'ramp-without-ftp'] as const

  it.each(withSamples)('%s: the samples object inflates, and its JSON is the text this encoder writes for it', async (name) => {
    const fixture = loadFixture(name)
    const text = new TextDecoder().decode(await Gzip.decompress(fixture.samplesObject!))
    expect(sortedJson(JSON.parse(text))).toBe(text) // key order and number spelling
    expect(new Uint8Array(gunzipSync(fixture.samplesObject!))).toEqual(new TextEncoder().encode(text))
  })

  it.each(withSamples)('%s: decoded and encoded again, the object holds the same columns and the same instants', async (name) => {
    const fixture = loadFixture(name)
    const ride = await RideSyncCodec.decode(parseRemoteRide(fixture.row), fixture.samplesObject)
    const encoded = await RideSyncCodec.encode(ride, { account, profile, summarize })
    const written = JSON.parse(new TextDecoder().decode(await Gzip.decompress(encoded.samplesObject!))) as Record<string, number[]>
    const frozen = JSON.parse(new TextDecoder().decode(await Gzip.decompress(fixture.samplesObject!))) as Record<string, number[]>
    expect(Object.keys(written)).toEqual(Object.keys(sortedJsonKeys(frozen)))
    const { t: writtenTimes, ...writtenColumns } = written
    const { t: frozenTimes, ...frozenColumns } = frozen
    expect(writtenColumns).toEqual(frozenColumns)
    // A time read as Unix seconds and written back can differ from Swift's reference-date double by one bit.
    expect(writtenTimes!.every((time, index) => Math.abs(time - frozenTimes![index]!) < 1e-6)).toBe(true)
  })

  it.each(['structured-intervals', 'ended-early', 'ramp-without-ftp', 'no-samples'] as const)('%s: the row written again is the row Swift wrote', async (name) => {
    const fixture = loadFixture(name)
    const detail = parseRideDetail(fixture.row)
    const ride = await RideSyncCodec.decode(parseRemoteRide(fixture.row), fixture.samplesObject)
    const encoded = await RideSyncCodec.encode(ride, {
      account: String(fixture.row['samples_path'] ?? '0a0a0a0a-0000-4000-8000-00000000a001/x').split('/')[0]!,
      profile: String(fixture.row['profile_id']),
      summarize: () => ({ summary: detail.summary, stepResults: detail.intervals }),
    })
    const { events: writtenEvents, samples_path, samples_sha256, samples_bytes, ...written } = JSON.parse(JSON.stringify(encoded.row)) as Record<string, any>
    const { events: frozenEvents, samples_path: frozenPath, samples_sha256: frozenSha, samples_bytes: frozenBytes, ...frozen } = fixture.row as Record<string, any>
    // Swift writes ids in capitals; the journal and this codec use lowercase.
    for (const key of ['id', 'profile_id']) frozen[key] = String(frozen[key]).toLowerCase()
    expect(written).toEqual(frozen)
    // The deflate data is the browser's, so the object's name and size are this encoder's own.
    expect(samples_path === undefined).toBe(frozenPath === undefined)
    expect(samples_sha256 === undefined && samples_bytes === undefined).toBe(frozenSha === undefined && frozenBytes === undefined)
    expect(writtenEvents).toHaveLength(frozenEvents.length)
    writtenEvents.forEach((event: Record<string, number | string>, index: number) => {
      const { t, ...rest } = event
      const { t: frozenTime, ...frozenRest } = frozenEvents[index]
      expect(rest).toEqual(frozenRest)
      expect(Math.abs(Number(t) - frozenTime)).toBeLessThan(1e-6)
    })
  })

  it('samplesDocument leaves out a column no sample filled', () => {
    expect(Object.keys(samplesDocument([rideSample(10, { power: 100 }), rideSample(11, { power: 110, elapsed: 1 })]))).toEqual(['version', 'count', 't', 'power', 'elapsed'])
  })

  it('gzip reads a gzip object another tool wrote in the same layout (no optional header fields)', async () => {
    const standard = new Uint8Array(gzipSync('{"version":1,"count":0,"t":[]}', { level: 9 }))
    // Node writes a different operating system byte and extra flags than the app; the body and trailer are the same layout.
    expect(new TextDecoder().decode(await Gzip.decompress(standard))).toBe('{"version":1,"count":0,"t":[]}')
  })
})

/** The key order Swift's sorted keys give: the object with its keys sorted, for a comparison of order. */
function sortedJsonKeys(value: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(sortedJson(value)) as Record<string, unknown>
}
