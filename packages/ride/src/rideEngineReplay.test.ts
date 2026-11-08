// Not a Swift port: the 36 rides in `fixtures/ride-engine` were played through the Swift `RideEngine`
// once and frozen (see the README there). Each is replayed here through the TypeScript engine on the
// same scripted trainer, ticker and clock, and what the engine did is compared with what Swift did,
// exactly: every request for a target power, every release from ERG, how the engine's visible state
// moved, and the events and samples it handed the journal, plus the end state of the ride.
//
// What the port does not produce yet is a skipped test per scenario that names the missing module,
// with the expectation already in place: the ride's summary figures and blocks (the summary module),
// and the FIT file (the FIT encoder). A later slice replaces the stub it names with the real module
// and removes the `.skip`. The journal's file format is the same kind of gap; until it lands the
// engine writes to `MemoryJournalStore`, and the events and samples are compared as they reach it.
import { describe, expect, it } from 'vitest'
import {
  type RideEngineScenario,
  frozenFit,
  loadRideEngineScenario,
  rideEngineIndex,
} from './fixtures/rideEngine'
import { type Replay, type ReplaySummary, replay, round6 } from './rideEngineReplay'
import type { MemoryRide } from './testing'

/** A module that is not ported yet: a call says which, so a skipped test names its gap. */
const notPorted =
  <Result>(module: string) =>
  (_ride: MemoryRide): Result => {
    throw new Error(`${module} is not ported yet`)
  }
const rideSummaryMetrics = notPorted<unknown>('RideSummaryMetrics (the ride summary)')
const rideBlocks = notPorted<unknown>('RideBlocks (the ride summary)')
const fitActivityEncoder = notPorted<{ readonly bytes: number; readonly sha256: string }>('FITActivityEncoder (the FIT encoder)')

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
  let played: Replay | undefined
  const replayed = (): Replay => (played ??= replay(scenario))

  it('asks the trainer for the same target powers, with the same ids, times and answers', () => {
    expect(replayed().ergRequests).toEqual(scenario.ergRequests.map((request) => ({ ...request, watts: round6(request.watts) })))
  })

  it('releases the trainer from ERG for a free effort when Swift did', () => {
    expect(replayed().releases).toEqual(scenario.releases)
  })

  it('moves through the same visible states (the trace)', () => {
    expect(replayed().trace).toEqual(scenario.trace)
  })

  it('writes the same events to the journal', () => {
    expect(replayed().events).toEqual(scenario.events)
  })

  it('writes the same 1 Hz samples to the journal', () => {
    expect(replayed().samples).toEqual(scenario.samples.rows)
  })

  it('ends in the same state: saved or not, how it ended, and the engine', () => {
    expect(replayed().summary).toEqual(expectedSummary(scenario))
  })

  it.skip('computes the same summary metrics (needs the ride summary module)', () => {
    expect(rideSummaryMetrics(replayed().savedRide as MemoryRide)).toEqual(scenario.summary.saved ? scenario.summary.metrics : undefined)
  })

  it.skip('splits the ride into the same blocks (needs the ride summary module)', () => {
    expect(rideBlocks(replayed().savedRide as MemoryRide)).toEqual(scenario.summary.saved ? scenario.summary.blocks : undefined)
  })

  it.skip('encodes the same FIT file (needs the FIT encoder)', () => {
    expect(fitActivityEncoder(replayed().savedRide as MemoryRide)).toEqual(scenario.fit === null ? undefined : { bytes: scenario.fit.bytes, sha256: scenario.fit.sha256 })
  })
})
