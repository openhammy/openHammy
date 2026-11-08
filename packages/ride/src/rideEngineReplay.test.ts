// Not a Swift port: the 36 rides in `fixtures/ride-engine` were played through the Swift `RideEngine`
// once and frozen (see the README there). Each is replayed here through the TypeScript engine on the
// same scripted trainer, ticker and clock, and what the engine did is compared with what Swift did,
// exactly: every request for a target power, every release from ERG, how the engine's visible state
// moved, and the events and samples it handed the journal, plus the end state of the ride.
//
// The engine journals the ride through the real `RideJournal` (over `MemoryJournalStorage`), and
// the saved ride is read back from the journal's frames: the events and samples are compared as the
// engine handed them over and again as the file holds them. The ride's summary figures and blocks
// (the ride summary module) and its FIT file (the FIT encoder) are compared on that saved ride,
// dated as the Swift export dated it: the FIT bytes are the Swift bytes exactly.
import { describe, expect, it } from 'vitest'
import {
  type RideEngineScenario,
  frozenFit,
  frozenFitBytes,
  loadRideEngineScenario,
  rideEngineIndex,
} from './fixtures/rideEngine'
import { type Replay, type ReplaySummary, fitDigest, fitFile, replay, round6, roundOrNull, summaryFigures } from './rideEngineReplay'
import { rideEventRawValue } from './journal'

const index = rideEngineIndex()

describe('the frozen rides are the files Swift wrote', () => {
  it('lists 36 scenarios, each with its files', () => {
    expect(index.schemaVersion).toBe(1)
    expect(index.scenarios).toHaveLength(36)
    expect(new Set(index.scenarios.map((scenario) => scenario.name)).size).toBe(36)
  })

  it.each(index.scenarios.map((scenario) => [scenario.name, scenario] as const))('%s: its files and sample count are as indexed', (name, entry) => {
    const scenario = loadRideEngineScenario(name)
    expect(scenario.schemaVersion).toBe(1)
    expect(scenario.name).toBe(name)
    expect(entry.files[0]).toBe(`${name}.json`)
    expect(scenario.samples.rows).toHaveLength(entry.samples)
    // The FIT file is committed exactly when the ride saved one, and is the bytes Swift hashed.
    if (scenario.fit === null) {
      expect(entry.files).toHaveLength(1)
    } else {
      expect(entry.files).toEqual([`${name}.json`, scenario.fit.file])
      expect(frozenFit(scenario.fit.file)).toEqual({ bytes: scenario.fit.bytes, sha256: scenario.fit.sha256 })
    }
  })
})

/** The part of a frozen summary the replay produces: everything but the ride's id, figures and blocks. */
function expectedSummary(scenario: RideEngineScenario): ReplaySummary {
  const { summary } = scenario
  if (!summary.saved) return summary
  const { ending, startedAt, ftpWatts, recordedSeconds, engine } = summary
  return { saved: true, ending, startedAt, ftpWatts, recordedSeconds, engine }
}

describe.each(index.scenarios.map((scenario) => [scenario.name, loadRideEngineScenario(scenario.name)] as const))('%s', (_name, scenario) => {
  // Played on first use, so a script the replay cannot follow fails its own scenario's tests.
  let played: Promise<Replay> | undefined
  const replayed = (): Promise<Replay> => (played ??= replay(scenario))

  it('asks the trainer for the same target powers, with the same ids, times and answers', async () => {
    expect((await replayed()).ergRequests).toEqual(scenario.ergRequests.map((request) => ({ ...request, watts: round6(request.watts) })))
  })

  it('releases the trainer from ERG for a free effort when Swift did', async () => {
    expect((await replayed()).releases).toEqual(scenario.releases)
  })

  it('moves through the same visible states (the trace)', async () => {
    expect((await replayed()).trace).toEqual(scenario.trace)
  })

  it('writes the same events to the journal', async () => {
    expect((await replayed()).events).toEqual(scenario.events)
  })

  it('writes the same 1 Hz samples to the journal', async () => {
    expect((await replayed()).samples).toEqual(scenario.samples.rows)
  })

  it('has them in the journal file too: the frames read back hold the same events and samples', async () => {
    // A ride ended before the first stroke never opens a journal: nothing is stored, and nothing was expected.
    const { stored } = await replayed()
    expect((stored?.events ?? []).map((event) => ({ elapsed: roundOrNull(event.elapsed), kind: rideEventRawValue(event.kind), value: roundOrNull(event.value) }))).toEqual(
      scenario.events.map(({ elapsed, kind, value }) => ({ elapsed, kind, value })),
    )
    // Rows are [t, elapsed, power, targetPower, cadence, heartRate]; the journal's t is wall-clock time, which the frozen rows replace with the script's.
    expect(
      (stored?.samples ?? []).map((sample) => [roundOrNull(sample.elapsed), roundOrNull(sample.power), roundOrNull(sample.targetPower), roundOrNull(sample.cadence), roundOrNull(sample.heartRate)]),
    ).toEqual(scenario.samples.rows.map((row) => row.slice(1)))
  })

  it('ends in the same state: saved or not, how it ended, and the engine', async () => {
    expect((await replayed()).summary).toEqual(expectedSummary(scenario))
  })

  it('saves what the engine says it saved: the journal holds a finalized ride exactly when the summary says saved', async () => {
    const { savedRide } = await replayed()
    expect(savedRide !== undefined).toBe(scenario.summary.saved)
  })

  it('computes the same summary metrics', async () => {
    const { ride } = await replayed()
    expect(ride === undefined ? undefined : summaryFigures(ride).metrics).toEqual(scenario.summary.saved ? scenario.summary.metrics : undefined)
  })

  it('splits the ride into the same blocks', async () => {
    const { ride } = await replayed()
    expect(ride === undefined ? undefined : summaryFigures(ride).blocks).toEqual(scenario.summary.saved ? scenario.summary.blocks : undefined)
  })

  it('encodes the same FIT file, byte for byte', async () => {
    const { ride } = await replayed()
    const encoded = ride === undefined ? undefined : fitFile(ride, scenario.fit?.utcOffsetSeconds ?? 0)
    expect(encoded === undefined ? undefined : fitDigest(encoded)).toEqual(scenario.fit === null ? undefined : { bytes: scenario.fit.bytes, sha256: scenario.fit.sha256 })
    if (scenario.fit !== null) expect(Buffer.from(encoded as Uint8Array).equals(frozenFitBytes(scenario.fit.file))).toBe(true)
  })
})
