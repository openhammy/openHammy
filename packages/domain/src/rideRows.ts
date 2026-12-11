// A `rides` row as the Data API returns it, read the way the app reads one it pulls
// (RemoteRide in Sources/WorkoutDomain/RideSyncCodec.swift): the figures the phone stored with the
// ride are shown as they are. The web never recomputes a ride's summary.

/** The newest row format this reader knows (`RideSyncCodec.schemaVersion`). 2 is a ride without an FTP. */
export const rideSchemaVersion = 2

export type RideEnding = 'completed' | 'ended_early' | 'interrupted'
export type RideSource = 'trainer' | 'simulated'

/** The figures the phone computed for a ride (`RideSyncSummary`). A figure it could not calculate is absent, never 0. */
export interface RideSummary {
  readonly duration: number
  readonly powerCoverage: number | null
  readonly ftpWatts: number | null
  readonly averagePower: number | null
  readonly normalizedPower: number | null
  readonly intensityFactor: number | null
  readonly trainingStressScore: number | null
  readonly workKilojoules: number | null
  readonly averageHeartRate: number | null
  readonly maximumHeartRate: number | null
  readonly averageCadence: number | null
  readonly maximumCadence: number | null
}

export type StepStatus = 'completed' | 'skipped' | 'partial'

export interface StepResult {
  readonly index: number
  readonly status: StepStatus
  readonly startSeconds: number
  readonly endSeconds: number
  readonly extendedSeconds: number
  readonly targetStartWatts: number | null
  readonly targetEndWatts: number | null
  readonly recordedPowerSeconds: number
  readonly averagePower: number | null
  readonly normalizedPower: number | null
  readonly timeInBand: number | null
  readonly releasedSeconds: number | null
}

export type SpanKind = 'erg_released' | 'sensor_dropout'

export interface SpanResult {
  readonly kind: SpanKind
  readonly startSeconds: number
  readonly endSeconds: number
  readonly isOpen: boolean
}

export interface IntervalResults {
  readonly tolerance: number
  readonly controlledResistance: boolean
  readonly steps: readonly StepResult[]
  readonly spans: readonly SpanResult[]
}

/** A ride event: `t` is Unix seconds, `elapsed` workout seconds. Only the fields the page reads. */
export interface RideEvent {
  readonly kind: string
  readonly elapsed: number | null
}

/** What History lists: enough of the row to show it and to place it in a week. */
export interface RideListItem {
  readonly id: string
  readonly startedAt: Date
  /** Null for a ride recorded without a context; the app calls it "Ride". */
  readonly workoutName: string | null
  readonly workoutId: string | null
  readonly source: RideSource | null
  readonly ending: RideEnding
  readonly durationSeconds: number
  readonly ftpWatts: number | null
  readonly summary: RideSummary
}

/** A whole ride: the list item plus the interval results, events and the samples object's name. */
export interface RideDetail extends RideListItem {
  readonly plannedSeconds: number | null
  readonly sampleCount: number
  readonly samplesPath: string | null
  readonly samplesSha256: string | null
  readonly intervals: IntervalResults
  readonly events: readonly RideEvent[]
}

/** The columns History lists, and the columns a ride page needs on top. */
export const listColumns =
  'id,started_at,workout_id,workout_name,source,ending,duration_seconds,ftp_watts,summary,schema_version'
export const detailColumns = `${listColumns},planned_seconds,sample_count,samples_path,samples_sha256,step_results,events`

type Row = Record<string, unknown>

function isRow(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function required(value: unknown): number {
  const number = finite(value)
  if (number === null) throw new RowError()
  return number
}

/** A row this reader cannot show: written by a newer app, or not a ride at all. History counts and skips it, as the app does. */
export class RowError extends Error {
  constructor() {
    super('unreadable ride')
    this.name = 'RowError'
  }
}

function summaryOf(value: unknown): RideSummary {
  if (!isRow(value)) throw new RowError()
  return {
    duration: required(value['duration']),
    powerCoverage: finite(value['powerCoverage']),
    ftpWatts: finite(value['ftpWatts']),
    averagePower: finite(value['averagePower']),
    normalizedPower: finite(value['normalizedPower']),
    intensityFactor: finite(value['intensityFactor']),
    trainingStressScore: finite(value['trainingStressScore']),
    workKilojoules: finite(value['workKilojoules']),
    averageHeartRate: finite(value['averageHeartRate']),
    maximumHeartRate: finite(value['maximumHeartRate']),
    averageCadence: finite(value['averageCadence']),
    maximumCadence: finite(value['maximumCadence']),
  }
}

/** Postgres prints `2026-10-14T17:30:00.123+00:00`; the app writes `…Z`. Both parse. */
function dateOf(value: unknown): Date {
  if (typeof value !== 'string') throw new RowError()
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new RowError()
  return date
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

/** The common part of a list item and a detail; throws `RowError` for a row the app would skip. */
export function parseRideListItem(row: unknown): RideListItem {
  if (!isRow(row)) throw new RowError()
  const schemaVersion = finite(row['schema_version'])
  if (schemaVersion === null || schemaVersion > rideSchemaVersion) throw new RowError()
  const ftpWatts = finite(row['ftp_watts'])
  // Only a schema 2 row may have no FTP (the Ramp Test or a free ride ridden before one was entered).
  if (ftpWatts === null && schemaVersion < 2) throw new RowError()
  const ending = row['ending']
  if (ending !== 'completed' && ending !== 'ended_early' && ending !== 'interrupted') throw new RowError()
  const source = row['source']
  if (source !== null && source !== undefined && source !== 'trainer' && source !== 'simulated') throw new RowError()
  const id = row['id']
  if (typeof id !== 'string') throw new RowError()
  return {
    id,
    startedAt: dateOf(row['started_at']),
    workoutName: stringOrNull(row['workout_name']),
    workoutId: stringOrNull(row['workout_id']),
    source: source ?? null,
    ending,
    durationSeconds: required(row['duration_seconds']),
    ftpWatts,
    summary: summaryOf(row['summary']),
  }
}

function stepsOf(value: unknown): StepResult[] {
  if (!Array.isArray(value)) throw new RowError()
  return value.map((step: unknown) => {
    if (!isRow(step)) throw new RowError()
    const status = step['status']
    if (status !== 'completed' && status !== 'skipped' && status !== 'partial') throw new RowError()
    return {
      index: required(step['index']),
      status,
      startSeconds: required(step['startSeconds']),
      endSeconds: required(step['endSeconds']),
      extendedSeconds: required(step['extendedSeconds']),
      targetStartWatts: finite(step['targetStartWatts']),
      targetEndWatts: finite(step['targetEndWatts']),
      recordedPowerSeconds: required(step['recordedPowerSeconds']),
      averagePower: finite(step['averagePower']),
      normalizedPower: finite(step['normalizedPower']),
      timeInBand: finite(step['timeInBand']),
      releasedSeconds: finite(step['releasedSeconds']),
    }
  })
}

function spansOf(value: unknown): SpanResult[] {
  if (!Array.isArray(value)) throw new RowError()
  return value.map((span: unknown) => {
    if (!isRow(span)) throw new RowError()
    const kind = span['kind']
    if (kind !== 'erg_released' && kind !== 'sensor_dropout') throw new RowError()
    return {
      kind,
      startSeconds: required(span['startSeconds']),
      endSeconds: required(span['endSeconds']),
      isOpen: span['isOpen'] === true,
    }
  })
}

function intervalsOf(value: unknown): IntervalResults {
  if (!isRow(value)) throw new RowError()
  return {
    tolerance: required(value['tolerance']),
    controlledResistance: value['controlledResistance'] === true,
    steps: stepsOf(value['steps']),
    spans: spansOf(value['spans']),
  }
}

function eventsOf(value: unknown): RideEvent[] {
  if (!Array.isArray(value)) throw new RowError()
  return value.map((event: unknown) => {
    if (!isRow(event) || typeof event['kind'] !== 'string') throw new RowError()
    // A kind newer than this reader travels as its nearest older kind with the exact one in `detail`.
    const detail = event['detail']
    return { kind: typeof detail === 'string' ? detail : event['kind'], elapsed: finite(event['elapsed']) }
  })
}

export function parseRideDetail(row: unknown): RideDetail {
  const item = parseRideListItem(row)
  const record = row as Row
  const sampleCount = required(record['sample_count'])
  const path = stringOrNull(record['samples_path'])
  const sha = stringOrNull(record['samples_sha256'])
  // A ride with samples names its object; a ride without any names none (rides_samples_all_or_none).
  if ((sampleCount > 0) !== (path !== null && sha !== null)) throw new RowError()
  return {
    ...item,
    plannedSeconds: finite(record['planned_seconds']),
    sampleCount,
    samplesPath: path,
    samplesSha256: sha,
    intervals: intervalsOf(record['step_results']),
    events: eventsOf(record['events']),
  }
}
