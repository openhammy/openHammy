// The checks a ride depends on before it starts, worked out from what the app knows right now, and
// the verdict they add up to. Ported from the Swift PreflightChecks. They are recomputed whenever a
// device, the FTP or the rider changes, so the rider never has to refresh them.
//
// Only a missing trainer, a missing FTP (except for the Ramp Test and a free ride, which ride without one) and a trainer that
// can't release a free effort block the start. Everything else is a note or optional.

import { type FtpTestKind, type Workout, flatten, freeRideId, plannedMetricsOf, roundHalfAway } from '@openhammy/domain'

/** A device as pairing knows it. */
export type Device =
  | { readonly kind: 'notPaired' }
  /** Paired with this device but not connected right now. */
  | { readonly kind: 'paired'; readonly name: string }
  | { readonly kind: 'connected'; readonly name: string }

/** The rider's current FTP and the day it was set. */
export interface FtpCondition {
  readonly watts: number
  readonly setOn: Date
}

/** What the app knows about the devices and the rider at this moment. */
export interface Conditions {
  readonly trainer: Device
  /** The connected trainer accepts target power (ERG). A read-only trainer can still be ridden. */
  readonly trainerControllable: boolean
  /** The trainer can hand a free effort to the rider: it is read-only, or it can release ERG to a flat road or its lowest resistance level. */
  readonly trainerReleasesFreeEffort: boolean
  /** The highest target power the trainer accepts, when it has reported one. */
  readonly trainerMaximumWatts: number | null
  /** The trainer, or a sensor, has reported cadence on this connection. */
  readonly cadenceReported: boolean
  /** A cadence sensor could be paired from the pairing sheet. */
  readonly canPairCadenceSensor: boolean
  readonly heartRate: Device
  /** The strap's latest reading, when it has one. */
  readonly heartRateBpm: number | null
  /** A Zwift Click, Play or Ride that shifts the virtual gear. */
  readonly shifter: Device
  /** What the paired shifter's firmware means for the rider, such as that it needs the Zwift app; null when nothing. */
  readonly shifterNote: string | null
  /** Null when none was entered. */
  readonly ftp: FtpCondition | null
}

/** Nothing paired, nothing known: the Swift initialiser's defaults. */
export const noConditions: Conditions = {
  trainer: { kind: 'notPaired' },
  trainerControllable: false,
  trainerReleasesFreeEffort: true,
  trainerMaximumWatts: null,
  cadenceReported: false,
  canPairCadenceSensor: false,
  heartRate: { kind: 'notPaired' },
  heartRateBpm: null,
  shifter: { kind: 'notPaired' },
  shifterNote: null,
  ftp: null,
}

/** How a check bears on starting the ride. */
export type CheckStatus =
  | 'ready'
  /** Worth knowing, never blocking. */
  | 'note'
  /** Missing but optional: neither a note nor an issue. */
  | 'optional'
  /** The ride can't start until it is fixed. */
  | 'blocking'

/** The one thing the rider can do about a check. */
export type CheckAction =
  /** Open the pairing sheet. */
  | 'pair'
  /** Retry the connection to the paired device. */
  | 'connect'
  /** Open FTP entry. */
  | 'enter'
  /** Pair a cadence sensor. */
  | 'add'

export type TrainerCheck =
  | { readonly kind: 'notPaired' }
  | { readonly kind: 'notConnected'; readonly name: string }
  /** Connected and accepting target power. */
  | { readonly kind: 'ready'; readonly name: string }
  /** Connected but read-only: it shows power while the rider sets the resistance. */
  | { readonly kind: 'readOnly'; readonly name: string }

export type FtpCheck =
  | { readonly kind: 'ready'; readonly ftp: FtpCondition }
  /** None entered, and this workout needs one. */
  | { readonly kind: 'missing' }
  /** None entered, and this workout rides without one (the Ramp Test or a free ride). */
  | { readonly kind: 'notNeeded' }

export type HeartRateCheck =
  | { readonly kind: 'notPaired' }
  | { readonly kind: 'notConnected'; readonly name: string }
  | { readonly kind: 'ready'; readonly name: string; readonly bpm: number | null }

export type ShifterCheck =
  | { readonly kind: 'notPaired' }
  | { readonly kind: 'notConnected'; readonly name: string; readonly note: string | null }
  | { readonly kind: 'ready'; readonly name: string; readonly note: string | null }

export type Check =
  | { readonly kind: 'trainer'; readonly trainer: TrainerCheck }
  | { readonly kind: 'ftp'; readonly ftp: FtpCheck }
  | { readonly kind: 'heartRate'; readonly heartRate: HeartRateCheck }
  /** A free ride's gears can also be shifted from a Zwift controller. */
  | { readonly kind: 'shifter'; readonly shifter: ShifterCheck }
  /** The trainer holds ERG but can't release it for the workout's free effort. */
  | { readonly kind: 'freeEffortRelease' }
  /** Targets the trainer will hold at its maximum. The workout itself is not changed. */
  | { readonly kind: 'targetsAboveTrainerMax'; readonly count: number; readonly maximumWatts: number }
  /** Neither the trainer nor a sensor reports cadence, so bail-out judges on power alone. */
  | { readonly kind: 'noCadenceSource'; readonly canAdd: boolean }

export function checkStatus(check: Check): CheckStatus {
  switch (check.kind) {
    case 'trainer':
      return check.trainer.kind === 'ready' ? 'ready' : check.trainer.kind === 'readOnly' ? 'note' : 'blocking'
    case 'ftp':
      return check.ftp.kind === 'missing' ? 'blocking' : 'ready'
    case 'heartRate':
      return check.heartRate.kind === 'ready' ? 'ready' : 'optional'
    case 'shifter':
      return check.shifter.kind === 'ready' ? 'ready' : 'optional'
    case 'freeEffortRelease':
      return 'blocking'
    case 'targetsAboveTrainerMax':
    case 'noCadenceSource':
      return 'note'
  }
}

export function checkAction(check: Check): CheckAction | null {
  switch (check.kind) {
    case 'trainer':
      return check.trainer.kind === 'notPaired' ? 'pair' : check.trainer.kind === 'notConnected' ? 'connect' : null
    case 'heartRate':
      return check.heartRate.kind === 'notPaired' ? 'pair' : check.heartRate.kind === 'notConnected' ? 'connect' : null
    case 'shifter':
      return check.shifter.kind === 'notPaired' ? 'pair' : check.shifter.kind === 'notConnected' ? 'connect' : null
    case 'ftp':
      return check.ftp.kind === 'missing' ? 'enter' : null
    case 'noCadenceSource':
      return check.canAdd ? 'add' : null
    case 'freeEffortRelease':
    case 'targetsAboveTrainerMax':
      return null
  }
}

export type Verdict =
  /** Nothing is blocking and there is nothing to note. */
  | { readonly kind: 'ready' }
  /** Nothing is blocking; `notes` checks are worth knowing. */
  | { readonly kind: 'readyWithNotes'; readonly notes: number }
  /** `issues` checks block the start. */
  | { readonly kind: 'cantStart'; readonly issues: number }

export function verdictOf(checks: readonly Check[]): Verdict {
  const issues = checks.filter((check) => checkStatus(check) === 'blocking').length
  if (issues > 0) return { kind: 'cantStart', issues }
  const notes = checks.filter((check) => checkStatus(check) === 'note').length
  return notes > 0 ? { kind: 'readyWithNotes', notes } : { kind: 'ready' }
}

export interface PreflightChecks {
  /** The checks in the order they are shown. */
  readonly checks: readonly Check[]
  readonly verdict: Verdict
  /** Start workout is enabled only when nothing blocks. */
  readonly canStart: boolean
  /** The FTP the ride needs is there (or the workout needs none). A simulated ride needs only this, since it has no trainer. */
  readonly hasFtpForRide: boolean
}

// MARK: The built-in FTP tests, by id

// Ported from the Swift FTPTest, which names its tests by workout id. A Plan entry that a collection
// slot added carries the slot after an "@"; it is ridden and recorded under the test's own id.
const testIds: Readonly<Record<FtpTestKind, string>> = { ramp: 'ftp-test-ramp', ftpRamp: 'ftp-test-ramp-ftp', twentyMinute: 'ftp-test-20min' }
const slotSeparator = '@'

/** The id a test is ridden and recorded under (`FTPTest.workoutID`). */
export const ftpTestWorkoutId = (kind: FtpTestKind): string => testIds[kind]

/** The id of a Plan entry for the test that a collection added from one of its slots (`FTPTest.workoutID(inSlot:)`). */
export const ftpTestWorkoutIdInSlot = (kind: FtpTestKind, slot: string): string => `${testIds[kind]}${slotSeparator}${slot}`

/** The test a workout id names: exactly its own id, as a ride records it (`FTPTest(workoutID:)`). */
export function ftpTestOfWorkoutId(workoutId: string): FtpTestKind | null {
  return (Object.keys(testIds) as FtpTestKind[]).find((kind) => testIds[kind] === workoutId) ?? null
}

/** The test a Plan entry's id names: its own id, or one a collection slot added it under (`FTPTest(plannedID:)`). */
export function ftpTestOfPlannedId(plannedId: string): FtpTestKind | null {
  return ftpTestOfWorkoutId(plannedId.split(slotSeparator)[0] ?? plannedId)
}

// The Swift FTPTest answers these three from the test alone. Here they are the smallest faithful
// version: the Ramp Test is the one test that rides without an FTP, the FTP-based ramp is the one
// with no top, and the 20-minute test's effort is its top-level step 3 (`FTPTest.freeEffortPath`).
const ridesWithoutFtp = (test: FtpTestKind | null): boolean => test === 'ramp'
const isOpenEnded = (test: FtpTestKind | null): boolean => test === 'ftpRamp'

function hasFreeEffort(test: FtpTestKind | null, workout: Workout): boolean {
  if (test !== 'twentyMinute') return false
  try {
    return flatten(workout).steps.some((step) => step.sourcePath.length === 1 && step.sourcePath[0] === 3)
  } catch {
    return false
  }
}

/**
 * The number of flattened steps whose top target exceeds `maximumWatts` (`WorkoutPlannedMetrics.targets(above:)`), or null
 * when they can't be compared: the workout can't be ridden, the maximum isn't a usable range, or a relative workout has no FTP.
 * A target counts once its whole-watt value exceeds the maximum, the resolution a trainer is commanded at; a ramp counts when its top does.
 */
function targetsAbove(workout: Workout, ftpWatts: number | null, maximumWatts: number): number | null {
  if (!Number.isFinite(maximumWatts) || maximumWatts < 0) return null
  try {
    const flat = flatten(workout)
    plannedMetricsOf(flat, ftpWatts) // refuses what the Swift WorkoutPlannedMetrics initialiser refuses
    const scale = flat.mode === 'relative' ? ftpWatts : 1
    if (scale === null) return null
    return flat.steps.filter((step) => {
      const top = step.target.kind === 'steady' ? step.target.value : Math.max(step.target.from, step.target.to)
      return roundHalfAway(top * scale) > maximumWatts
    }).length
  } catch {
    return null
  }
}

// MARK: The checks

/**
 * `workoutId` names a built-in FTP test, whose own rules apply (the Ramp Test rides without an FTP; the
 * 20-minute test needs its free effort released).
 */
export function preflightChecks(workout: Workout, workoutId: string, conditions: Conditions): PreflightChecks {
  const test = ftpTestOfWorkoutId(workoutId)
  // A free ride has no targets: it needs no FTP, and its effort is one free effort the trainer must release.
  const freeRide = workoutId === freeRideId
  const checks: Check[] = []

  const trainer = conditions.trainer
  switch (trainer.kind) {
    case 'notPaired':
      checks.push({ kind: 'trainer', trainer: { kind: 'notPaired' } })
      break
    case 'paired':
      checks.push({ kind: 'trainer', trainer: { kind: 'notConnected', name: trainer.name } })
      break
    case 'connected':
      checks.push({ kind: 'trainer', trainer: { kind: conditions.trainerControllable ? 'ready' : 'readOnly', name: trainer.name } })
      break
  }
  // Same rule as the ride itself: known from the trainer's reported capabilities.
  if ((freeRide || hasFreeEffort(test, workout)) && !conditions.trainerReleasesFreeEffort) checks.push({ kind: 'freeEffortRelease' })

  if (conditions.ftp !== null) checks.push({ kind: 'ftp', ftp: { kind: 'ready', ftp: conditions.ftp } })
  else checks.push({ kind: 'ftp', ftp: { kind: freeRide || ridesWithoutFtp(test) ? 'notNeeded' : 'missing' } })

  const strap = conditions.heartRate
  switch (strap.kind) {
    case 'notPaired':
      checks.push({ kind: 'heartRate', heartRate: { kind: 'notPaired' } })
      break
    case 'paired':
      checks.push({ kind: 'heartRate', heartRate: { kind: 'notConnected', name: strap.name } })
      break
    case 'connected':
      checks.push({ kind: 'heartRate', heartRate: { kind: 'ready', name: strap.name, bpm: conditions.heartRateBpm } })
      break
  }

  // Gears are the free ride's whole way of setting the resistance, so its shifter is offered here only.
  const shifter = conditions.shifter
  if (freeRide) {
    const note = conditions.shifterNote
    switch (shifter.kind) {
      case 'notPaired':
        checks.push({ kind: 'shifter', shifter: { kind: 'notPaired' } })
        break
      case 'paired':
        checks.push({ kind: 'shifter', shifter: { kind: 'notConnected', name: shifter.name, note } })
        break
      case 'connected':
        checks.push({ kind: 'shifter', shifter: { kind: 'ready', name: shifter.name, note } })
        break
    }
  }

  // An open-ended test lists targets up to its ceiling, far above any trainer: counting those above the
  // trainer's maximum would flag every trainer for steps no rider reaches.
  if (!freeRide && !isOpenEnded(test) && conditions.trainerMaximumWatts !== null) {
    const count = targetsAbove(workout, conditions.ftp?.watts ?? null, conditions.trainerMaximumWatts)
    if (count !== null && count > 0) checks.push({ kind: 'targetsAboveTrainerMax', count, maximumWatts: conditions.trainerMaximumWatts })
  }

  if (!conditions.cadenceReported) checks.push({ kind: 'noCadenceSource', canAdd: conditions.canPairCadenceSensor })

  return {
    checks,
    verdict: verdictOf(checks),
    canStart: !checks.some((check) => checkStatus(check) === 'blocking'),
    hasFtpForRide: !checks.some((check) => check.kind === 'ftp' && check.ftp.kind === 'missing'),
  }
}
