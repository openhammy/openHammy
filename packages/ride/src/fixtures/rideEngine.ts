// The scripted rides Hammy's Swift `RideEngine` played, frozen here as openHammy's own baseline (see
// `ride-engine/README.md`). Nothing regenerates them. Test support only: nothing in the app imports it.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const directory = join(dirname(fileURLToPath(import.meta.url)), 'ride-engine')

/** A number that is `null` when the script gave no reading. */
type Reading = number | null

interface At {
  readonly t: number
}

/** One operation of a script, with its time `t` on the scripted clock. */
export type ScriptStep = At &
  (
    | { readonly op: 'start' }
    | { readonly op: 'pedal'; readonly power: number }
    | { readonly op: 'ride'; readonly seconds: number; readonly power: Reading; readonly cadence: Reading; readonly heartRate: Reading }
    | { readonly op: 'notifications'; readonly count: number; readonly every: number; readonly power: Reading; readonly heartRate: Reading }
    | { readonly op: 'away'; readonly seconds: number; readonly power: Reading }
    | { readonly op: 'pause' | 'resume' | 'skip' | 'startCoolDown' | 'savePartialRide' | 'discardRide' | 'end' }
    | { readonly op: 'skipTo'; readonly step: number }
    | { readonly op: 'extend'; readonly seconds: number }
    | { readonly op: 'intensity'; readonly bias: number }
    | { readonly op: 'trainerDropsOut' | 'trainerReconnects' | 'trainerGrantsControl' | 'trainerReportsCommandFailed' }
    | { readonly op: 'trainerAnswersTargets'; readonly answer: 'ack' | 'refuse' | 'silent' }
    | { readonly op: 'trainerAnswersRelease'; readonly answer: boolean | null }
    | { readonly op: 'trainerAnswersPendingTargets'; readonly success: boolean }
  )

export interface ErgRequestRecord extends At {
  readonly id: number | null
  readonly watts: number
  readonly ack: boolean | null
  readonly answeredAt: number | null
}

export interface ReleaseRecord extends At {
  readonly kind: string
  readonly answer: boolean | null
}

/** What was visible of the engine at an instant; the trace keeps the instants it changed. */
export interface TraceEntry extends At {
  readonly erg: 'released' | 'heldOff' | 'spinningUp' | 'active' | null
  readonly step: number | null
  readonly paused: boolean
  readonly completed: boolean
  readonly waiting: boolean
  readonly connected: boolean
  readonly control: boolean
  readonly freeEffort: boolean
  readonly freeEffortRelease: string
  readonly recording: 'none' | 'recording' | 'saved' | 'closed' | 'failed'
}

/** A journal event, with the Swift raw value of its kind (`step_entered`). */
export interface EventRecord extends At {
  readonly elapsed: number | null
  readonly kind: string
  readonly value: number | null
}

/** A load figure: a value, or why there is none. */
export type Figure = { readonly value: number } | { readonly unavailable: string }

export interface EngineState {
  readonly elapsedSeconds: number | null
  readonly stepIndex: number | null
  readonly completed: boolean
  readonly paused: boolean
  readonly kilocalories: number | null
  readonly trainerDisconnects: number
  readonly holdsForRide: boolean
  readonly error: string | null
}

export type Summary =
  | { readonly saved: false; readonly engine: EngineState }
  | {
      readonly saved: true
      readonly ending: 'completed' | 'endedEarly' | 'interrupted'
      readonly rideId: string
      readonly startedAt: number
      readonly ftpWatts: number | null
      readonly recordedSeconds: number | null
      readonly metrics: {
        readonly durationSeconds: number
        readonly powerCoverage: number | null
        readonly averagePower: number | null
        readonly normalizedPower: Figure
        readonly intensityFactor: Figure
        readonly trainingStressScore: Figure
        readonly workKilojoules: Figure
        readonly kilocalories: number | null
        readonly averageHeartRate: number | null
        readonly maximumHeartRate: number | null
        readonly averageCadence: number | null
        readonly maximumCadence: number | null
      }
      readonly blocks: readonly { readonly index: number; readonly elapsedSeconds: number; readonly status: string }[]
      readonly engine: EngineState
    }

export interface RideEngineScenario {
  readonly schemaVersion: number
  readonly name: string
  readonly about: string
  readonly covers: readonly string[]
  readonly setup: {
    readonly workout: {
      readonly id: string
      readonly name: string
      /** Null for the open-ended test. */
      readonly durationSeconds: number | null
      /** The workout in the workout JSON format; absent for a built-in FTP test. */
      readonly document?: unknown
      readonly builtInTest?: 'ramp' | 'ftpRamp' | 'twentyMinute'
    }
    readonly ftpWatts: number | null
    readonly source: 'trainer' | 'simulated'
    readonly savesHeartRate: boolean
    readonly clockOrigin: number
    readonly trainer: {
      readonly controllable: boolean
      readonly freeRideRelease: string | null
      readonly powerRange: { readonly minimum: number; readonly maximum: number; readonly increment: number } | null
      readonly controlGranted: boolean
    }
  }
  readonly script: readonly ScriptStep[]
  readonly ergRequests: readonly ErgRequestRecord[]
  readonly releases: readonly ReleaseRecord[]
  readonly trace: readonly TraceEntry[]
  readonly events: readonly EventRecord[]
  readonly samples: {
    readonly columns: readonly ['t', 'elapsed', 'power', 'targetPower', 'cadence', 'heartRate']
    readonly rows: readonly (readonly (number | null)[])[]
  }
  readonly summary: Summary
  /** The FIT file's name, size and SHA-256, or null when the ride saved nothing. */
  readonly fit: { readonly file: string; readonly bytes: number; readonly sha256: string; readonly utcOffsetSeconds: number } | null
}

interface RideEngineIndex {
  readonly schemaVersion: number
  readonly scenarios: readonly { readonly name: string; readonly about: string; readonly covers: readonly string[]; readonly files: readonly string[]; readonly samples: number }[]
}

export const rideEngineIndex = (): RideEngineIndex => JSON.parse(readFileSync(join(directory, 'index.json'), 'utf8')) as RideEngineIndex

export const rideEngineScenarioNames = (): string[] => rideEngineIndex().scenarios.map((scenario) => scenario.name)

export const loadRideEngineScenario = (name: string): RideEngineScenario =>
  JSON.parse(readFileSync(join(directory, `${name}.json`), 'utf8')) as RideEngineScenario

/** The FIT file the Swift encoder wrote for the saved ride. */
export const frozenFitBytes = (file: string): Buffer => readFileSync(join(directory, file))

/** The FIT file the Swift encoder wrote for the saved ride: its bytes' size and SHA-256. */
export function frozenFit(file: string): { readonly bytes: number; readonly sha256: string } {
  const data = frozenFitBytes(file)
  return { bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') }
}
