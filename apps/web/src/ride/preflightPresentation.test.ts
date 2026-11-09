// Ported one to one from the Swift suite PreflightPresentationTests (11 of its 12 cases): "Ready to
// ride?" in words, each check's row and action, the verdict line, the rider line and which start
// buttons act. Each case keeps its Swift name and its figures.
//
// Not ported: ridesAreCountedByKindNeverByName. It tests the Swift app's ride-kind tally for its
// usage events (`rideKind(fromPlan:)`), which openHammy does not have: it records no usage.
//
// Mapping from Swift: `LibraryWorkout.samples` and the FTP tests are the catalog's Library, found by
// id; a Swift nil is a null, and an optional row is looked up in a Map.
import catalogFile from '@openhammy/catalog/catalog.json'
import { type LibraryWorkout, parseCatalog } from '@openhammy/domain'
import { parseFeatures, parsePowerRange } from '@openhammy/ride/ftms'
import { describe, expect, it } from 'vitest'
import { type Check, type Conditions, type Device, type PreflightChecks, checkStatus, noConditions, preflightChecks } from './preflightChecks'
import { type Devices, type Row, canStartOnTrainer, canStartSimulated, noDevices, ridingAsDetail, rowOf, setOnText, verdictLine } from './preflightPresentation'

const library = parseCatalog(catalogFile).library

function workout(id: string): LibraryWorkout {
  const found = library.find((candidate) => candidate.id === id)
  if (found === undefined) throw new Error(`The catalog has no workout ${id}`)
  return found
}

const today = new Date()

interface Options {
  readonly trainer?: Device
  readonly controllable?: boolean
  readonly releases?: boolean
  readonly maximum?: number | null
  readonly cadence?: boolean
  readonly heartRate?: Device
  readonly bpm?: number | null
  readonly ftp?: number | null
}

function checksFor(id: string, options: Options = {}): PreflightChecks {
  const found = workout(id)
  const conditions: Conditions = {
    ...noConditions,
    trainer: options.trainer ?? { kind: 'notPaired' },
    trainerControllable: options.controllable ?? false,
    trainerReleasesFreeEffort: options.releases ?? true,
    trainerMaximumWatts: options.maximum ?? null,
    cadenceReported: options.cadence ?? false,
    canPairCadenceSensor: true,
    heartRate: options.heartRate ?? { kind: 'notPaired' },
    heartRateBpm: options.bpm ?? null,
    ftp: options.ftp == null ? null : { watts: options.ftp, setOn: today },
  }
  return preflightChecks(found.document, found.id, conditions)
}

/** The rows by identifier; where two share one, the first. */
function rows(preflight: PreflightChecks, devices: Devices = noDevices): Map<string, Row> {
  const found = new Map<string, Row>()
  for (const check of preflight.checks) {
    const row = rowOf(check, devices, today)
    if (!found.has(row.identifier)) found.set(row.identifier, row)
  }
  return found
}

const row = (found: Map<string, Row>, identifier: string): Row => {
  const result = found.get(identifier)
  if (result === undefined) throw new Error(`No row ${identifier}`)
  return result
}

const connected = (name: string): Device => ({ kind: 'connected', name })

describe('PreflightPresentationTests', () => {
  // No trainer and no FTP: two issues, and each row offers the action that fixes it.
  it('withoutATrainerOrAnFTPTwoIssuesBlockTheStart', () => {
    const checks = checksFor('th')
    const line = verdictLine(checks.checks)
    expect(line.blocks).toBe(true)
    expect(line.title).toBe('Can’t start yet')
    expect(line.detail).toBe('2 issues need fixing first.')
    expect(checks.canStart).toBe(false)
    expect(canStartSimulated(checks, false)).toBe(false)
    const found = rows(checks)
    const trainer = row(found, 'preflight-trainer')
    expect(trainer.title).toBe('Trainer not connected')
    expect(trainer.action?.action).toBe('pair')
    expect(trainer.action?.accessibilityLabel).toBe('Pair trainer')
    const ftp = row(found, 'preflight-ftp')
    expect(ftp.title).toBe('FTP not entered')
    expect(ftp.action?.action).toBe('enter')
    expect(ftp.action?.title).toBe('Enter')
    const heart = row(found, 'preflight-heart-rate')
    expect(heart.detail).toBe('Not connected. Optional.')
    expect(checks.checks).toContainEqual({ kind: 'heartRate', heartRate: { kind: 'notPaired' } })
    expect(checkStatus({ kind: 'heartRate', heartRate: { kind: 'notPaired' } })).toBe('optional')
  })

  // Entering the FTP leaves one issue; pairing a trainer that takes targets and reports cadence
  // leaves nothing to note.
  it('fixingTheChecksClearsThemUntilItIsReady', () => {
    const withFtp = checksFor('th', { ftp: 250 })
    expect(verdictLine(withFtp.checks).detail).toBe('1 issue needs fixing first.')
    const ftp = row(rows(withFtp), 'preflight-ftp')
    expect(ftp.title).toBe('FTP 250 W')
    expect(ftp.detail).toBe('Set today · targets scale from this')
    expect(ftp.action).toBeNull()
    expect(canStartSimulated(withFtp, false)).toBe(true)
    expect(canStartSimulated(withFtp, true)).toBe(false)

    const ready = checksFor('th', { trainer: connected('Scripted trainer'), controllable: true, cadence: true, ftp: 250 })
    expect(ready.verdict).toEqual({ kind: 'ready' })
    const line = verdictLine(ready.checks)
    expect(line.title).toBe('Ready')
    expect(line.detail).toBe('Nothing is blocking. You can start.')
    expect(line.blocks).toBe(false)
    expect(ready.canStart).toBe(true)
    const found = rows(ready)
    expect(found.get('preflight-trainer')?.detail).toBe('Scripted trainer connected · ERG ready')
    expect(found.get('preflight-cadence')).toBeUndefined()
  })

  // Sprints at 240% of 262 W pass the trainer's 600 W, and nothing reports cadence: ready, with two notes.
  it('targetsAboveTheTrainerAndNoCadenceAreNotes', () => {
    const checks = checksFor('sprint', {
      trainer: connected('Scripted trainer'),
      controllable: true,
      maximum: 600,
      heartRate: connected('Scripted strap'),
      bpm: 140,
      ftp: 262,
    })
    expect(verdictLine(checks.checks).title).toBe('Ready, with 2 notes')
    expect(checks.canStart).toBe(true)
    const found = rows(checks)
    expect(found.get('preflight-above-max')?.title).toBe('6 targets above 600 W')
    expect(found.get('preflight-above-max')?.detail).toBe('Held at the trainer’s maximum. The workout itself doesn’t change.')
    const cadence = row(found, 'preflight-cadence')
    expect(cadence.title).toBe('No cadence source')
    expect(cadence.detail).toBe('Bail-out will use power thresholds instead.')
    expect(cadence.action?.action).toBe('add')
    expect(cadence.action?.accessibilityLabel).toBe('Add cadence sensor')
    expect(found.get('preflight-heart-rate')?.detail).toBe('Scripted strap · 140 bpm')
  })

  it('oneNoteAndOneTargetAreSingular', () => {
    const checks = checksFor('sprint', { trainer: connected('T'), controllable: true, maximum: 600, cadence: true, ftp: 262 })
    expect(verdictLine(checks.checks).title).toBe('Ready, with 1 note')
    const one = rowOf({ kind: 'targetsAboveTrainerMax', count: 1, maximumWatts: 600 })
    expect(one.title).toBe('1 target above 600 W')
  })

  // Another rider's FTP rescales the checks: 198 W × 240% = 475 W fits the trainer.
  it('anotherRidersFTPRescalesTheChecks', () => {
    const rider1 = checksFor('sprint', { trainer: connected('T'), controllable: true, maximum: 600, ftp: 262 })
    const anna = checksFor('sprint', { trainer: connected('T'), controllable: true, maximum: 600, ftp: 198 })
    expect(rows(rider1).get('preflight-above-max')).toBeDefined()
    expect(rows(anna).get('preflight-above-max')).toBeUndefined()
    expect(ridingAsDetail('Rider 1', 262)).toBe('FTP 262 W · this ride lands in Rider 1’s History')
    expect(ridingAsDetail('Anna', null)).toBe('No FTP yet · this ride lands in Anna’s History')
  })

  // A trainer that holds ERG but can't release it blocks the 20-minute test, not the Ramp Test.
  it('aTrainerThatCannotReleaseBlocksOnlyTheTwentyMinuteTest', () => {
    const twenty = checksFor('ftp-test-20min', { trainer: connected('T'), controllable: true, releases: false, cadence: true, ftp: 250 })
    const found = row(rows(twenty), 'free-effort-unsupported')
    expect(found.title).toBe('Effort can’t be released')
    expect(found.detail.endsWith('Use the Ramp Test with this trainer.')).toBe(true)
    expect(verdictLine(twenty.checks).detail).toBe('1 issue needs fixing first.')
    expect(twenty.canStart).toBe(false)
    const rampTest = checksFor('ftp-test-ramp', { trainer: connected('T'), controllable: true, releases: false, cadence: true, ftp: 250 })
    expect(rows(rampTest).get('free-effort-unsupported')).toBeUndefined()
    expect(rampTest.canStart).toBe(true)
  })

  // The Ramp Test rides without an FTP: its row says so instead of blocking.
  it('theRampTestNeedsNoFTP', () => {
    const rampTest = checksFor('ftp-test-ramp', { trainer: connected('T'), controllable: true, cadence: true })
    const found = row(rows(rampTest), 'ramp-test-without-ftp')
    expect(found.title).toBe('No FTP needed')
    expect(found.action, 'no Enter').toBeNull()
    expect(rampTest.canStart).toBe(true)
  })

  // The cadence row follows the cadence sensor: Add with none paired, a pedal hint while a paired one
  // is connected without a reading yet, and Connect while it isn't connected.
  it('theCadenceRowFollowsThePairedSensor', () => {
    const check: Check = { kind: 'noCadenceSource', canAdd: true }
    const paired = rowOf(check, { ...noDevices, cadenceSensor: 'Scripted cadence sensor', cadenceSensorConnected: true })
    expect(paired.detail).toBe('Scripted cadence sensor connected · pedal to read cadence')
    expect(paired.action).toBeNull()
    const asleep = rowOf(check, { ...noDevices, cadenceSensor: 'Scripted cadence sensor', cadenceSensorConnected: false })
    expect(asleep.detail).toBe('Scripted cadence sensor not connected. Bail-out will use power thresholds instead.')
    expect(asleep.action?.action).toBe('connect')
    expect(asleep.action?.accessibilityLabel).toBe('Connect cadence sensor')
    expect(rowOf({ kind: 'noCadenceSource', canAdd: false }).action).toBeNull()
  })

  it('aPairedDeviceThatIsNotConnectedOffersConnect', () => {
    const trainer = rowOf({ kind: 'trainer', trainer: { kind: 'notConnected', name: 'Van Rysel D100' } }, { ...noDevices, trainerState: 'Disconnected · Reconnecting' })
    expect(trainer.detail).toBe('Van Rysel D100 · Disconnected · Reconnecting')
    expect(trainer.action?.accessibilityLabel).toBe('Connect trainer')
    expect(rowOf({ kind: 'trainer', trainer: { kind: 'notConnected', name: 'D100' } }).detail).toBe('D100 · Not connected')
    const strap = rowOf({ kind: 'heartRate', heartRate: { kind: 'notConnected', name: 'Strap' } })
    expect(strap.detail).toBe('Strap not connected. Optional.')
    expect(strap.action?.accessibilityLabel).toBe('Connect heart rate strap')
    expect(rowOf({ kind: 'heartRate', heartRate: { kind: 'ready', name: 'Strap', bpm: null } }).detail).toBe('Strap connected')
    expect(rowOf({ kind: 'trainer', trainer: { kind: 'readOnly', name: 'D100' } }).detail).toBe(
      'D100 connected · read-only. You set the resistance; targets are shown only.',
    )
  })

  it('theFTPSaysWhenItWasSet', () => {
    const now = new Date(1_790_000_000 * 1000)
    expect(setOnText(new Date(now.getTime() - 60_000), now, 'UTC')).toBe('Set today')
    const earlier = new Date(now.getTime() - 10 * 86_400_000)
    // 21 Sep 2026 minus ten days.
    expect(setOnText(earlier, now, 'UTC')).toBe('Set 11 Sep')
  })

  // MARK: Starting

  // A trainer ride starts only on a connected trainer that can release the workout's free effort.
  it('aTrainerRideStartsOnlyOnATrainerThatCanRideIt', () => {
    const holdsOnly = { features: parseFeatures([0, 0, 0, 0, 8, 0, 0, 0]), range: parsePowerRange([30, 0, 88, 2, 1, 0]) }
    const twenty = workout('ftp-test-20min')
    const rampTest = workout('ftp-test-ramp')
    expect(canStartOnTrainer(twenty, true, holdsOnly)).toBe(false)
    expect(canStartOnTrainer(rampTest, true, holdsOnly)).toBe(true)
    expect(canStartOnTrainer(rampTest, false, holdsOnly)).toBe(false)
    expect(canStartOnTrainer(twenty, true, {}), 'read-only').toBe(true)
  })
})
