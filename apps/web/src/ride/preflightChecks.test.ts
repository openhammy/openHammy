// Ported one to one from the Swift suite PreflightChecksTests (25 cases): Preflight's checks and
// verdict. Only a missing trainer, a missing FTP (except for the Ramp Test) and a trainer that can't
// release the 20-minute effort block the start. Each case keeps its Swift name and its figures.
//
// Mapping from Swift: `FTPTest.<kind>` workouts are the catalog's tests (the Swift ones are exported
// into it), `FTPTest.<kind>.workoutID` is `ftpTestWorkoutId(kind)`, and a Swift nil is a null.
import catalogFile from '@openhammy/catalog/catalog.json'
import { type FtpTestKind, type Workout, makeWorkout, parseCatalog, ramp, repeat, steady } from '@openhammy/domain'
import { describe, expect, it } from 'vitest'
import {
  type Check,
  type Conditions,
  type PreflightChecks,
  checkAction,
  checkStatus,
  ftpTestOfPlannedId,
  ftpTestWorkoutId,
  ftpTestWorkoutIdInSlot,
  noConditions,
  preflightChecks,
} from './preflightChecks'

const library = parseCatalog(catalogFile).library
const setOn = new Date(1_790_000_000 * 1000)

/** 6×30 s at 240% FTP: at 262 W each sprint is 629 W. */
const sprints = makeWorkout([ramp(600, 0.5, 0.75), repeat(6, [steady(30, 2.4), steady(270, 0.5)]), steady(300, 0.45)])
const endurance = makeWorkout([steady(3_600, 0.68)])

function test(kind: FtpTestKind): Workout {
  const found = library.find((workout) => workout.test === kind)
  if (found === undefined) throw new Error(`The catalog has no ${kind} test`)
  return found.document
}

/** A rider who is ready: FTP entered, a controllable trainer that reports cadence, a strap. */
function ready(ftpWatts = 262): Conditions {
  return {
    ...noConditions,
    trainer: { kind: 'connected', name: 'D100' },
    trainerControllable: true,
    trainerMaximumWatts: 2_000,
    cadenceReported: true,
    heartRate: { kind: 'connected', name: 'Polar H10' },
    heartRateBpm: 72,
    ftp: { watts: ftpWatts, setOn },
  }
}

const checks = (workout: Workout, conditions: Conditions, id = 'custom'): PreflightChecks => preflightChecks(workout, id, conditions)
const isAboveMax = (check: Check): boolean => check.kind === 'targetsAboveTrainerMax'
const kind = (check: Check): string => (check.kind === 'targetsAboveTrainerMax' ? 'aboveMax' : check.kind === 'noCadenceSource' ? 'cadence' : check.kind)

describe('PreflightChecksTests', () => {
  // MARK: Verdicts

  it('everythingInPlaceIsReady', () => {
    const result = checks(endurance, ready())
    expect(result.verdict).toEqual({ kind: 'ready' })
    expect(result.canStart).toBe(true)
    expect(result.checks).toEqual([
      { kind: 'trainer', trainer: { kind: 'ready', name: 'D100' } },
      { kind: 'ftp', ftp: { kind: 'ready', ftp: { watts: 262, setOn } } },
      { kind: 'heartRate', heartRate: { kind: 'ready', name: 'Polar H10', bpm: 72 } },
    ])
  })

  it('targetsAboveTheTrainerMaximumAndNoCadenceAreNotes', () => {
    const conditions = { ...ready(), trainerMaximumWatts: 600, cadenceReported: false }
    const result = checks(sprints, conditions)
    expect(result.verdict).toEqual({ kind: 'readyWithNotes', notes: 2 })
    expect(result.canStart).toBe(true)
    expect(result.checks).toContainEqual({ kind: 'targetsAboveTrainerMax', count: 6, maximumWatts: 600 })
    expect(result.checks.at(-1)).toEqual({ kind: 'noCadenceSource', canAdd: false })
  })

  it('missingTrainerBlocksAndOffersPair', () => {
    const result = checks(endurance, { ...ready(), trainer: { kind: 'notPaired' } })
    expect(result.verdict).toEqual({ kind: 'cantStart', issues: 1 })
    expect(result.canStart).toBe(false)
    expect(result.checks[0]).toEqual({ kind: 'trainer', trainer: { kind: 'notPaired' } })
    expect(checkAction(result.checks[0]!)).toBe('pair')
  })

  it('pairedTrainerThatIsNotConnectedBlocksAndOffersConnect', () => {
    const result = checks(endurance, { ...ready(), trainer: { kind: 'paired', name: 'D100' } })
    expect(result.verdict).toEqual({ kind: 'cantStart', issues: 1 })
    expect(result.checks[0]).toEqual({ kind: 'trainer', trainer: { kind: 'notConnected', name: 'D100' } })
    expect(checkAction(result.checks[0]!)).toBe('connect')
  })

  it('readOnlyTrainerIsANoteNotABlock', () => {
    const result = checks(endurance, { ...ready(), trainerControllable: false })
    expect(result.checks[0]).toEqual({ kind: 'trainer', trainer: { kind: 'readOnly', name: 'D100' } })
    expect(result.verdict).toEqual({ kind: 'readyWithNotes', notes: 1 })
    expect(result.canStart).toBe(true)
  })

  it('missingFTPBlocksAndOffersEnter', () => {
    const result = checks(endurance, { ...ready(), ftp: null })
    const missing: Check = { kind: 'ftp', ftp: { kind: 'missing' } }
    expect(result.verdict).toEqual({ kind: 'cantStart', issues: 1 })
    expect(result.checks).toContainEqual(missing)
    expect(checkAction(missing)).toBe('enter')
    expect(result.hasFtpForRide).toBe(false)
  })

  it('theRampTestRidesWithoutAnFTP', () => {
    const result = checks(test('ramp'), { ...ready(), ftp: null }, ftpTestWorkoutId('ramp'))
    expect(result.checks).toContainEqual({ kind: 'ftp', ftp: { kind: 'notNeeded' } })
    expect(result.verdict).toEqual({ kind: 'ready' })
    expect(result.hasFtpForRide).toBe(true)
  })

  it('aRampTestAddedFromACollectionSlotRidesUnderTheTestsOwnID', () => {
    const slot = ftpTestWorkoutIdInSlot('ramp', 'ftp-builder-8.start')
    const conditions = { ...ready(), ftp: null }
    const planned = ftpTestOfPlannedId(slot)
    expect(planned).toBe('ramp')
    const rideId = ftpTestWorkoutId(planned!)
    expect(rideId).toBe(ftpTestWorkoutId('ramp'))
    const result = checks(test('ramp'), conditions, rideId)
    expect(result.checks).toContainEqual({ kind: 'ftp', ftp: { kind: 'notNeeded' } })
    expect(result.canStart).toBe(true)
    // The slot id is the Plan entry's only: the gate, like the server, never reads it as the test.
    expect(checks(test('ramp'), conditions, slot).canStart).toBe(false)
  })

  it('theRampTestWithAnFTPShowsIt', () => {
    const result = checks(test('ramp'), ready(), ftpTestWorkoutId('ramp'))
    expect(result.checks).toContainEqual({ kind: 'ftp', ftp: { kind: 'ready', ftp: { watts: 262, setOn } } })
  })

  it('theTwentyMinuteTestStillNeedsAnFTP', () => {
    const result = checks(test('twentyMinute'), { ...ready(), ftp: null }, ftpTestWorkoutId('twentyMinute'))
    expect(result.checks).toContainEqual({ kind: 'ftp', ftp: { kind: 'missing' } })
    expect(result.canStart).toBe(false)
  })

  it('aTrainerThatCannotReleaseTheFreeEffortBlocksTheTwentyMinuteTest', () => {
    const conditions = { ...ready(), trainerReleasesFreeEffort: false }
    const twenty = checks(test('twentyMinute'), conditions, ftpTestWorkoutId('twentyMinute'))
    expect(twenty.checks).toContainEqual({ kind: 'freeEffortRelease' })
    expect(twenty.verdict).toEqual({ kind: 'cantStart', issues: 1 })
    expect(checkAction({ kind: 'freeEffortRelease' }), 'Nothing on this sheet fixes it').toBeNull()
    // The Ramp Test has no free effort, so the same trainer can ride it.
    const rampTest = checks(test('ramp'), conditions, ftpTestWorkoutId('ramp'))
    expect(rampTest.checks).not.toContainEqual({ kind: 'freeEffortRelease' })
    expect(rampTest.canStart).toBe(true)
  })

  it('issuesAreCountedTogether', () => {
    const result = checks(test('twentyMinute'), { ...noConditions, trainerReleasesFreeEffort: false }, ftpTestWorkoutId('twentyMinute'))
    expect(result.verdict, 'trainer, free effort and FTP').toEqual({ kind: 'cantStart', issues: 3 })
  })

  it('blockingWinsOverNotes', () => {
    const conditions = { ...ready(), trainer: { kind: 'notPaired' } as const, trainerMaximumWatts: 600, cadenceReported: false }
    expect(checks(sprints, conditions).verdict).toEqual({ kind: 'cantStart', issues: 1 })
  })

  // MARK: Optional and note rows

  it('heartRateIsOptionalAndNeverBlocks', () => {
    let conditions: Conditions = { ...ready(), heartRate: { kind: 'notPaired' } }
    let result = checks(endurance, conditions)
    const notPaired: Check = { kind: 'heartRate', heartRate: { kind: 'notPaired' } }
    expect(result.checks).toContainEqual(notPaired)
    expect(checkStatus(notPaired)).toBe('optional')
    expect(checkAction(notPaired)).toBe('pair')
    expect(result.verdict, 'A missing strap is not a note').toEqual({ kind: 'ready' })

    conditions = { ...conditions, heartRate: { kind: 'paired', name: 'Polar H10' } }
    result = checks(endurance, conditions)
    const notConnected: Check = { kind: 'heartRate', heartRate: { kind: 'notConnected', name: 'Polar H10' } }
    expect(result.checks).toContainEqual(notConnected)
    expect(checkAction(notConnected)).toBe('connect')
    expect(result.verdict).toEqual({ kind: 'ready' })
  })

  it('cadenceOffersAddOnlyWhenASensorCanBePaired', () => {
    let conditions = { ...ready(), cadenceReported: false }
    expect(checkAction(checks(endurance, conditions).checks.at(-1)!)).toBeNull()
    conditions = { ...conditions, canPairCadenceSensor: true }
    const result = checks(endurance, conditions)
    expect(result.checks.at(-1)).toEqual({ kind: 'noCadenceSource', canAdd: true })
    expect(checkAction(result.checks.at(-1)!)).toBe('add')
    expect(result.verdict).toEqual({ kind: 'readyWithNotes', notes: 1 })
  })

  it('targetsAboveTheMaximumFollowTheRidersFTP', () => {
    let conditions = { ...ready(198), trainerMaximumWatts: 600 }
    // At 198 W each sprint is 475 W: within the trainer's range.
    expect(checks(sprints, conditions).checks.some(isAboveMax)).toBe(false)
    conditions = { ...conditions, ftp: { watts: 262, setOn } }
    expect(checks(sprints, conditions).checks.some(isAboveMax)).toBe(true)
  })

  it('targetsAboveTheMaximumNeedWattsToCompare', () => {
    let conditions: Conditions = { ...ready(), trainerMaximumWatts: 600, ftp: null }
    // A relative workout without an FTP has no watts yet.
    expect(checks(sprints, conditions).checks.some(isAboveMax)).toBe(false)
    // Without a reported maximum there is nothing to compare against.
    conditions = { ...ready(), trainerMaximumWatts: null }
    expect(checks(sprints, conditions).checks.some(isAboveMax)).toBe(false)
    // The classic Ramp Test is in watts: it tops out at 500 W, above a 400 W trainer even without FTP.
    conditions = { ...conditions, ftp: null, trainerMaximumWatts: 400 }
    const rampTest = checks(test('ramp'), conditions, ftpTestWorkoutId('ramp'))
    expect(rampTest.checks.some(isAboveMax)).toBe(true)
    // The FTP-based ramp has no top, so its listed steps (up to 400% of FTP) are not counted against the trainer's maximum.
    conditions = { ...conditions, ftp: { watts: 262, setOn } }
    const open = checks(test('ftpRamp'), conditions, ftpTestWorkoutId('ftpRamp'))
    expect(open.checks.some(isAboveMax)).toBe(false)
  })

  it('theFTPBasedRampNeedsAnFTPUnlikeTheClassicRamp', () => {
    let conditions: Conditions = { ...ready(), ftp: null }
    const open = checks(test('ftpRamp'), conditions, ftpTestWorkoutId('ftpRamp'))
    expect(open.checks).toContainEqual({ kind: 'ftp', ftp: { kind: 'missing' } })
    expect(!open.canStart && !open.hasFtpForRide).toBe(true)
    const classic = checks(test('ramp'), conditions, ftpTestWorkoutId('ramp'))
    expect(classic.canStart).toBe(true)
    conditions = { ...conditions, ftp: { watts: 262, setOn } }
    expect(checks(test('ftpRamp'), conditions, ftpTestWorkoutId('ftpRamp')).canStart).toBe(true)
  })

  it('checksKeepTheirOrder', () => {
    const conditions: Conditions = { ...noConditions, trainerMaximumWatts: 600, ftp: { watts: 262, setOn } }
    expect(checks(sprints, conditions).checks.map(kind)).toEqual(['trainer', 'ftp', 'heartRate', 'aboveMax', 'cadence'])
  })
})
