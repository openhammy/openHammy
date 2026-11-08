// Plays a frozen scenario (`fixtures/ride-engine`) through the TypeScript `RideEngine` and writes
// down what it did in the same shape the Swift export used, so the two can be compared field by
// field. The rig is the Swift one: a scripted trainer that answers at once unless the script says
// otherwise and writes down every command, a ticker the script fires by hand, a scripted monotonic
// clock that starts at the scenario's `clockOrigin`, and the engine's deferred work run when the
// script settles. The ride is journalled through the real `RideJournal` over `MemoryJournalStorage`,
// so what is compared is what the journal's frames hold when they are read back. Test support only:
// nothing in the app imports it.
import catalogFile from '@openhammy/catalog/catalog.json'
import { parseCatalog } from '@openhammy/domain/catalog'
import { type LibraryWorkout, durationOf } from '@openhammy/domain/libraryWorkout'
import { parseWorkout } from '@openhammy/domain/workout'
import type {
  EngineState,
  ErgRequestRecord,
  EventRecord,
  ReleaseRecord,
  RideEngineScenario,
  ScriptStep,
  TraceEntry,
} from './fixtures/rideEngine'
import { type RideTrainer, RideEngine, Signal } from './engine'
import { type Capabilities, type FreeRideRelease, parseFeatures, parsePowerRange, parseResistanceRange } from './ftms'
import { createHash } from 'node:crypto'
import { encodeFitActivity, fitBlocker } from './fit'
import { RideJournal, type StoredRide, rideEventRawValue, rideRecord } from './journal'
import { StorageJournalStore } from './journalRecording'
import { MemoryJournalStorage } from './journalStorage'
import type { RideEventKind } from './recorder'
import { type SensorReadings, sensorReadings } from './sensors'
import { type RideRecord, RideSummaryMetrics, endingOf, recordedSecondsOf, rideBlocks } from './summary'

/** Swift rounds every number it writes to a microsecond (half away from zero); so does the replay. */
export function round6(value: number): number {
  return (Math.sign(value) * Math.round(Math.abs(value) * 1e6)) / 1e6
}

export const roundOrNull = (value: number | undefined | null): number | null => (value === undefined || value === null ? null : round6(value))

const catalog = parseCatalog(catalogFile).library

/** The workout a scenario rides: a built-in FTP test from the catalog, or the document it carries. */
export function scenarioWorkout(setup: RideEngineScenario['setup']): LibraryWorkout {
  const { builtInTest, document, id, name } = setup.workout
  if (builtInTest !== undefined) {
    const found = catalog.find((workout) => workout.test === builtInTest)
    if (found === undefined) throw new Error(`The catalog has no ${builtInTest} test`)
    return found
  }
  return {
    id,
    name,
    focus: 'Custom',
    detail: 'A scripted ride for the engine fixtures.',
    document: parseWorkout(document),
    test: null,
    openEnded: false,
    curated: false,
  }
}

/** What the trainer reports it can do, from the scenario's setup (the Swift `capabilities(_:)`). */
export function scenarioCapabilities(trainer: RideEngineScenario['setup']['trainer']): Capabilities {
  if (!trainer.controllable) return {}
  const release = trainer.freeRideRelease
  const simulation = release === 'simulation' ? 0x20 : 0
  const resistance = release !== null && release !== 'simulation' ? 4 : 0
  const maximum = trainer.powerRange?.maximum ?? 600
  const capabilities: Capabilities = {
    features: parseFeatures([0, 0, 0, 0, 8 | resistance, simulation, 0, 0]),
    range: parsePowerRange([30, 0, maximum & 255, maximum >> 8, 1, 0]),
  }
  if (resistance !== 0) capabilities.resistance = parseResistanceRange([0, 0, 0xe8, 3, 10, 0])
  return capabilities
}

type TargetAnswer = 'ack' | 'refuse' | 'silent'

/** The trainer double: the engine's only link to a trainer. It answers as the script says and writes down every command. */
class ScriptedTrainer implements RideTrainer {
  trainerConnected = true
  capabilities: Capabilities
  controlGranted: boolean
  controlBlocked = false
  readonly notificationTicks = new Signal<void>()
  readonly trainerPowerObservations = new Signal<number>()
  readonly controlEvents = new Signal<RideEventKind>()
  readonly stateChanges = new Signal<void>()
  readings: SensorReadings = {}
  targetAnswer: TargetAnswer = 'ack'
  releaseAnswer: boolean | null = true
  readonly requests: { t: number; id: number | null; watts: number; ack: boolean | null; answeredAt: number | null }[] = []
  readonly releases: { t: number; kind: string; answer: boolean | null }[] = []
  disconnects = 0
  holdsForRide = false
  private unanswered: { index: number; completion: (success: boolean) => void }[] = []

  constructor(
    capabilities: Capabilities,
    controlGranted: boolean,
    private readonly now: () => number,
    private readonly currentRequestID: () => number | null,
  ) {
    this.capabilities = capabilities
    this.controlGranted = controlGranted
  }

  refresh(): void {}
  consumeReadings(): SensorReadings {
    return { ...this.readings }
  }
  disconnectAll(): void {
    this.disconnects += 1
  }
  beginRide(): void {
    this.holdsForRide = true
  }
  endRide(): void {
    this.holdsForRide = false
  }

  setTarget(watts: number, completion: (success: boolean) => void): void {
    const index = this.requests.length
    this.requests.push({ t: this.now(), id: this.currentRequestID(), watts, ack: null, answeredAt: null })
    switch (this.targetAnswer) {
      case 'ack':
        this.requests[index] = { ...(this.requests[index] as (typeof this.requests)[number]), ack: true }
        completion(true)
        break
      case 'refuse':
        this.requests[index] = { ...(this.requests[index] as (typeof this.requests)[number]), ack: false }
        completion(false)
        break
      case 'silent':
        this.unanswered.push({ index, completion })
        break
    }
  }

  answerPending(success: boolean): void {
    const pending = this.unanswered
    this.unanswered = []
    for (const item of pending) {
      this.requests[item.index] = { ...(this.requests[item.index] as (typeof this.requests)[number]), ack: success, answeredAt: this.now() }
      item.completion(success)
    }
  }

  release(release: FreeRideRelease, completion: (success: boolean | null) => void): void {
    this.releases.push({ t: this.now(), kind: release.kind === 'simulation' ? 'simulation' : `resistance:${release.level}`, answer: this.releaseAnswer })
    if (this.releaseAnswer !== null) completion(this.releaseAnswer)
  }

  dropOut(): void {
    this.trainerConnected = false
    if (this.controlGranted) this.controlEvents.send('controlLost')
    this.controlGranted = false
    delete this.readings.power
    this.stateChanges.send()
  }

  reconnect(): void {
    this.trainerConnected = true
    this.stateChanges.send()
  }

  grantControl(): void {
    this.controlGranted = true
    this.controlEvents.send('controlGranted')
    this.stateChanges.send()
  }
}

/** The parts of a frozen summary the engine and the journal's ride produce; the ride's figures and blocks are `summaryFigures`'. */
export type ReplaySummary =
  | { readonly saved: false; readonly engine: EngineState }
  | {
      readonly saved: true
      readonly ending: 'completed' | 'endedEarly' | 'interrupted'
      readonly startedAt: number
      readonly ftpWatts: number | null
      readonly recordedSeconds: number | null
      readonly engine: EngineState
    }

/** What the replay of one scenario did, in the shape of the frozen file. */
export interface Replay {
  readonly ergRequests: ErgRequestRecord[]
  readonly releases: ReleaseRecord[]
  readonly trace: TraceEntry[]
  readonly events: EventRecord[]
  readonly samples: (number | null)[][]
  /** The parts of the summary the engine and the journal's ride produce; the figures and blocks are `summaryFigures` of the `ride`. */
  readonly summary: ReplaySummary
  /** The ride the journal saved, read back from its file. */
  readonly savedRide: StoredRide | undefined
  /** The saved ride as the Swift export dated it, for the modules that read it (summary, FIT): the scripted times on a fixed date, under the id the frozen file names. */
  readonly ride: RideRecord | undefined
  /** The ride in the journal's storage, saved or not, read back from its frames. */
  readonly stored: StoredRide | undefined
}

/** The date the scripted clock's zero is mapped to in the frozen FIT files: 2026-10-14 17:30:00 UTC. */
const wallClockOrigin = 1_792_000_200

/** The wall-clock date of a time on the scripted clock. */
const wall = (time: number): Date => new Date(Math.round((wallClockOrigin + round6(time)) * 1000))

/** A ride's summary figures and blocks in the shape of a frozen summary (what the Swift export wrote). */
export function summaryFigures(ride: RideRecord): { metrics: Extract<RideEngineScenario['summary'], { saved: true }>['metrics']; blocks: Extract<RideEngineScenario['summary'], { saved: true }>['blocks'] } {
  const metrics = new RideSummaryMetrics(ride)
  const figure = (value: RideSummaryMetrics['normalizedPower']): { value: number } | { unavailable: string } => ('value' in value ? { value: round6(value.value) } : value)
  return {
    metrics: {
      durationSeconds: round6(metrics.duration),
      powerCoverage: roundOrNull(metrics.powerCoverage),
      averagePower: roundOrNull(metrics.averagePower),
      normalizedPower: figure(metrics.normalizedPower),
      intensityFactor: figure(metrics.intensityFactor),
      trainingStressScore: figure(metrics.trainingStressScore),
      workKilojoules: figure(metrics.workKilojoules),
      kilocalories: roundOrNull(metrics.kilocalories),
      averageHeartRate: roundOrNull(metrics.averageHeartRate),
      maximumHeartRate: roundOrNull(metrics.maximumHeartRate),
      averageCadence: roundOrNull(metrics.averageCadence),
      maximumCadence: roundOrNull(metrics.maximumCadence),
    },
    blocks: rideBlocks(ride).map((block) => ({ index: block.index, elapsedSeconds: round6(block.elapsedSeconds), status: block.status })),
  }
}

/** The FIT file of the ride, with the Swift export's product name and UTC offset, or undefined when the ride has none to export. */
export function fitFile(ride: RideRecord, utcOffsetSeconds: number): Uint8Array | undefined {
  return fitBlocker(ride) === undefined ? encodeFitActivity(ride, { productName: 'Hammy', utcOffsetSeconds }) : undefined
}

/** The size and SHA-256 of a FIT file, as a frozen scenario records them. */
export const fitDigest = (bytes: Uint8Array): { readonly bytes: number; readonly sha256: string } => ({ bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })

/** Plays the scenario's script on the engine and returns what the engine did. */
export async function replay(scenario: RideEngineScenario): Promise<Replay> {
  const { setup } = scenario
  const origin = setup.clockOrigin
  let clock = origin
  const time = (): number => round6(clock - origin)

  const storage = new MemoryJournalStorage()
  const journal = new StorageJournalStore(storage)
  const deferred: (() => void)[] = []
  let ticker: (() => void) | undefined
  let engine: RideEngine | undefined
  const trainer = new ScriptedTrainer(
    scenarioCapabilities(setup.trainer),
    setup.trainer.controlGranted,
    time,
    () => engine?.erg?.planner.request.id ?? null,
  )
  const workout = scenarioWorkout(setup)
  engine = new RideEngine({
    workout,
    ftp: setup.ftpWatts === null ? null : { watts: setup.ftpWatts },
    source: setup.source,
    sensors: trainer,
    journal,
    savesHeartRate: () => setup.savesHeartRate,
    clock: { now: () => clock },
    ticker: {
      restart: (handler) => {
        ticker = handler
      },
      stop: () => {
        ticker = undefined
      },
    },
    nextTurn: (action) => deferred.push(action),
  })
  const rideEngine = engine

  const trace: TraceEntry[] = []
  const samples: (number | null)[][] = []
  const events: EventRecord[] = []
  const sampleTimes: number[] = []
  const eventTimes: number[] = []
  let rideStartedAt: number | undefined

  /** Lets the engine take the transport changes it defers to the next turn. */
  const settle = (): void => {
    while (deferred.length > 0) (deferred.shift() as () => void)()
  }

  const appearance = (): Omit<TraceEntry, 't'> => {
    const state = rideEngine.snapshot?.workout
    const recorder = rideEngine.recorder
    const recording =
      recorder === null ? 'none' : recorder.failure !== null ? 'failed' : recorder.isSaved ? 'saved' : recorder.isRecording ? 'recording' : 'closed'
    return {
      erg: rideEngine.erg?.planner.state ?? null,
      step: state?.stepIndex ?? null,
      paused: state?.paused ?? false,
      completed: state?.completed ?? false,
      waiting: rideEngine.waitingForPedalling,
      connected: trainer.trainerConnected,
      control: trainer.controlGranted,
      freeEffort: rideEngine.inFreeEffort,
      freeEffortRelease: rideEngine.freeEffortRelease.state,
      recording,
    }
  }

  /** After every action: the engine's visible state if it changed, and what the journal gained, stamped with the time it appeared. */
  const capture = (): void => {
    const now = time()
    const current = appearance()
    const last = trace[trace.length - 1]
    if (last === undefined || (Object.keys(current) as (keyof typeof current)[]).some((key) => last[key] !== current[key])) trace.push({ t: now, ...current })
    const recorder = rideEngine.recorder
    if (recorder === null) return
    rideStartedAt ??= now
    const record = recorder.soFar() as StoredRide | undefined
    if (record === undefined) return
    for (const sample of record.samples.slice(samples.length)) {
      sampleTimes.push(now)
      samples.push([now, roundOrNull(sample.elapsed), roundOrNull(sample.power), roundOrNull(sample.targetPower), roundOrNull(sample.cadence), roundOrNull(sample.heartRate)])
    }
    for (const event of record.events.slice(events.length)) {
      eventTimes.push(now)
      events.push({ t: now, elapsed: roundOrNull(event.elapsed), kind: rideEventRawValue(event.kind), value: roundOrNull(event.value) })
    }
  }

  const perform = (action: Parameters<RideEngine['perform']>[0]): void => {
    rideEngine.perform(action)
    capture()
  }

  const play = (step: ScriptStep): void => {
    if (round6(step.t) !== time()) throw new Error(`${scenario.name}: ${step.op} is scripted at ${step.t} s but the replay is at ${time()} s`)
    switch (step.op) {
      case 'start':
        rideEngine.start()
        capture()
        break
      case 'pedal':
        trainer.readings.power = step.power
        trainer.trainerPowerObservations.send(step.power)
        capture()
        break
      case 'ride':
        for (let second = 0; second < step.seconds; second += 1) {
          clock += 1
          trainer.readings = sensorReadings({ power: step.power ?? undefined, cadence: step.cadence ?? undefined, heartRate: step.heartRate ?? undefined })
          ticker?.()
          capture()
        }
        break
      case 'notifications':
        for (let count = 0; count < step.count; count += 1) {
          clock += step.every
          trainer.readings = sensorReadings({ power: step.power ?? undefined, heartRate: step.heartRate ?? undefined })
          trainer.notificationTicks.send()
          capture()
        }
        break
      case 'away':
        clock += step.seconds
        trainer.readings = sensorReadings({ power: step.power ?? undefined })
        rideEngine.refresh()
        capture()
        break
      case 'pause':
        perform((driver) => driver.pause())
        break
      case 'resume':
        perform((driver) => driver.resumeWorkout())
        break
      case 'skip':
        perform((driver) => driver.skip())
        break
      case 'skipTo':
        perform((driver) => driver.skipTo(step.step))
        break
      case 'extend':
        perform((driver) => driver.extend(step.seconds))
        break
      case 'intensity':
        perform((driver) => driver.setIntensityBias(step.bias))
        break
      case 'startCoolDown':
        rideEngine.startCoolDown()
        capture()
        break
      case 'savePartialRide':
        rideEngine.savePartialRide()
        capture()
        break
      case 'discardRide':
        rideEngine.discardRide()
        capture()
        break
      case 'end':
        rideEngine.end()
        capture()
        break
      case 'trainerDropsOut':
        trainer.dropOut()
        settle()
        capture()
        break
      case 'trainerReconnects':
        trainer.reconnect()
        settle()
        capture()
        break
      case 'trainerGrantsControl':
        trainer.grantControl()
        settle()
        capture()
        break
      case 'trainerReportsCommandFailed':
        trainer.controlEvents.send('commandFailed')
        capture()
        break
      case 'trainerAnswersTargets':
        trainer.targetAnswer = step.answer
        break
      case 'trainerAnswersRelease':
        trainer.releaseAnswer = step.answer
        break
      case 'trainerAnswersPendingTargets':
        trainer.answerPending(step.success)
        capture()
        break
    }
  }

  // The workout the replay built is the one the Swift run rode.
  const planned = setup.workout.durationSeconds
  if (planned !== null && durationOf(workout) !== planned) throw new Error(`${scenario.name}: the workout lasts ${durationOf(workout)} s, the fixture says ${planned} s`)

  for (const step of scenario.script) play(step)

  rideEngine.stop()
  const state = rideEngine.snapshot?.workout
  const engineState: EngineState = {
    elapsedSeconds: roundOrNull(state?.elapsedSeconds),
    stepIndex: state?.stepIndex ?? null,
    completed: state?.completed ?? false,
    paused: state?.paused ?? false,
    kilocalories: roundOrNull(rideEngine.energy.kilocalories),
    trainerDisconnects: trainer.disconnects,
    holdsForRide: trainer.holdsForRide,
    error: rideEngine.error,
  }
  // Everything the engine handed the journal is in storage before it is read back.
  await journal.flush()
  const savedRide = (await RideJournal.saved(storage)).rides[0]
  const storedName = (await storage.list()).find((name) => name.endsWith('.ride') || name.endsWith('.ridejournal'))
  const stored = storedName === undefined ? undefined : await RideJournal.load(storage, storedName)
  const saved = savedRide === undefined ? undefined : rideRecord(savedRide)
  const summary: ReplaySummary =
    saved === undefined
      ? { saved: false, engine: engineState }
      : {
          saved: true,
          ending: endingOf(saved),
          startedAt: rideStartedAt ?? 0,
          ftpWatts: saved.ftpWatts,
          recordedSeconds: roundOrNull(recordedSecondsOf(saved)),
          engine: engineState,
        }
  const ride: RideRecord | undefined =
    saved === undefined || scenario.summary.saved === false
      ? undefined
      : {
          ...saved,
          id: scenario.summary.rideId,
          startedAt: wall(rideStartedAt ?? 0),
          samples: saved.samples.map((sample, index) => ({ ...sample, t: wall(sampleTimes[index] as number) })),
          events: saved.events.map((event, index) => ({ ...event, t: wall(eventTimes[index] as number) })),
        }
  return {
    ergRequests: trainer.requests.map((request) => ({
      t: request.t,
      id: request.id,
      watts: round6(request.watts),
      ack: request.ack,
      answeredAt: roundOrNull(request.answeredAt),
    })),
    releases: trainer.releases,
    trace,
    events,
    samples,
    summary,
    savedRide,
    ride,
    stored,
  }
}
