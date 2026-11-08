// Ported one to one from the Swift suite ErgBailoutTests (20 cases). Each case keeps its Swift name
// and its scripted inputs. A Swift struct copy (`var onTick = machine`) is `copy()`.
import { describe, expect, it } from 'vitest'
import { ErgBailout, ErgBailoutError, type ErgEvent, type ErgEventKind, type ErgReason, type ErgState, ergConfiguration } from './erg'
import { expectKind } from './testing'

/** Swift's closed range `from...to`. */
const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, index) => from + index)

const stateChanged = (from: ErgState, to: ErgState): ErgEventKind => ({ type: 'stateChanged', from, to })
const released = (reason: ErgReason): ErgEventKind => ({ type: 'released', reason })
const resumedKind: ErgEventKind = { type: 'resumed' }
const event = (time: number, kind: ErgEventKind): ErgEvent => ({ time, kind })

function active(): ErgBailout {
  const machine = new ErgBailout(0, 200, 200)
  expect(machine.request.watts).toBe(40)
  machine.start(0, 200)
  machine.tick(1.5, 200)
  expect(machine.request.watts).toBe(120)
  machine.tick(3, 200)
  expect(machine.state).toBe('spinningUp')
  machine.acknowledge(machine.request.id, true, 3)
  expect(machine.state).toBe('active')
  return machine
}

describe('ErgBailoutTests', () => {
  it('manualUnpauseWithoutPedallingReleasesAfterStopWindow', () => {
    const machine = active()
    machine.pause(4)
    machine.resumeWorkout(5, 200)
    expect(machine.request.watts).toBe(200)
    machine.acknowledge(machine.request.id, true, 5)
    expect(machine.state).toBe('active')
    // No ten-second lockout after an immediate resume: 3 s below 15 W releases.
    for (const t of range(6, 9)) machine.sample(t, null, 0, 200, 200)
    expect(machine.state).toBe('released')
    expect(machine.request.watts).toBe(40)
  })

  it('pauseMidStartRampResumesReleasedAtFloor', () => {
    const machine = new ErgBailout(0, 250, 250)
    machine.start(0, 250)
    machine.tick(1, 250)
    expect(machine.request.watts).toBe(110)
    machine.pause(1)
    expect(machine.request.watts).toBe(40)
    machine.resumeWorkout(5, 250)
    // Only a fully engaged pause returns to the target; a start ramp is not engaged.
    expect(machine.state).toBe('released')
    expect(machine.request.watts).toBe(40)
  })

  it('pauseMidAutomaticRampResumesReleasedThroughOrdinarySpinUp', () => {
    const machine = active()
    for (const t of range(20, 23)) machine.sample(t, null, 0, 200, 200)
    expect(machine.state).toBe('released')
    for (const t of range(24, 30)) machine.sample(t, null, 60, 200, 200)
    expect(machine.state).toBe('spinningUp')
    expect(machine.request.watts > 40 && machine.request.watts < 200).toBe(true)
    machine.pause(31)
    machine.resumeWorkout(40, 200)
    expect(machine.state).toBe('released')
    expect(machine.request.watts).toBe(40)
    // A slow first stroke after unpause is not a stall.
    machine.sample(41, null, 30, 200, 200)
    expect(machine.state).toBe('released')
    for (const t of range(42, 46)) machine.sample(t, null, 60, 200, 200)
    expect(machine.state).toBe('spinningUp')
    expect(machine.request.watts).toBe(40)
    machine.sample(47, null, 60, 200, 200)
    expect(machine.request.watts).toBe(40)
    for (const t of range(48, 50)) machine.sample(t, null, 60, 200, 200)
    expect(machine.request.watts).toBe(200)
    machine.acknowledge(machine.request.id, true, 50)
    expect(machine.state).toBe('active')
  })

  it('stopLockoutThenRepeatedReleasesAlwaysReengageAutomatically', () => {
    const machine = active()
    // Ten-second lockout begins at the acknowledged resume, not ramp start.
    for (const t of range(4, 13)) machine.sample(t, 0, 0, 200, 200)
    expect(machine.state).toBe('active')
    machine.sample(16, 0, 0, 200, 200)
    for (const t of range(17, 19)) machine.sample(t, 0, 0, 200, 200)
    expect(machine.state).toBe('released')
    expect(machine.request.watts).toBe(40)
    const floorID = machine.request.id
    machine.acknowledge(floorID, true, 19)
    expect(machine.floorAcknowledged).toBe(true)
    for (const t of range(20, 25)) machine.sample(t, 65, null, 200, 200)
    expect(machine.state).toBe('spinningUp')
    for (const t of range(26, 28)) machine.sample(t, 65, null, 200, 200)
    machine.acknowledge(machine.request.id, true, 28)
    expect(machine.state).toBe('active')
    for (const t of range(38, 41)) machine.sample(t, 0, 0, 200, 200)
    // A second release within 30 s is held off, but still needs no tap: ten seconds of steady
    // pedalling re-engage automatically.
    expect(machine.state).toBe('heldOff')
    for (const t of range(42, 51)) machine.sample(t, 90, 200, 200, 200)
    expect(machine.state === 'heldOff' && machine.request.watts === 40).toBe(true)
    machine.sample(52, 90, 200, 200, 200)
    expect(machine.state === 'spinningUp' && machine.request.watts === 40).toBe(true)
    for (const t of range(53, 55)) machine.sample(t, 90, 200, 200, 200)
    machine.acknowledge(machine.request.id, true, 55)
    expect(machine.state).toBe('active')
    expect(machine.events.filter((e) => e.kind.type === 'resumed').map((e) => e.time)).toEqual([3, 28, 55])
    expect(
      machine.events.filter((e) => e.kind.type === 'released' && e.kind.reason === 'stopped').map((e) => e.time),
    ).toEqual([19, 41])
  })

  it('highTargetStallAndPowerOnlyFallback', () => {
    const cadence = active()
    for (const t of range(14, 19)) cadence.sample(t, 50, 190, 200, 200)
    expect(cadence.state).toBe('released')
    expect(cadence.events.at(-1)?.kind).toEqual(released('stalled'))
    const power = active()
    for (const t of range(14, 22)) power.sample(t, null, 70, 200, 200)
    expect(power.state).toBe('released')
    const noEvidence = active()
    for (const t of range(14, 24)) noEvidence.sample(t, null, null, 200, 200)
    expect(noEvidence.state).toBe('active')
    const lowTarget = active()
    for (const t of range(14, 19)) lowTarget.sample(t, 50, 100, 150, 200)
    expect(lowTarget.state).toBe('active')
  })

  it('gapsDuplicatesAndOutOfOrderDoNotInventEvidence', () => {
    const machine = active()
    for (const t of range(14, 15)) machine.sample(t, null, 0, 200, 200)
    machine.sample(15, null, 0, 500, 200)
    machine.sample(14, null, 0, 500, 200)
    expect(machine.request.watts).toBe(200)
    machine.sample(30, null, 0, 200, 200)
    expect(machine.state).toBe('active')
    for (const t of range(31, 33)) machine.sample(t, null, 0, 200, 200)
    expect(machine.state).toBe('released')
    // Sparse spin-up observations must not count five seconds of missing measurements.
    machine.sample(40, null, 65, 200, 200)
    machine.sample(50, null, 65, 200, 200)
    expect(machine.state).toBe('spinningUp')
    expect(machine.request.watts).toBe(40)
  })

  it('rampUsesCurrentWorkoutPositionAndNeedsLatestAcknowledgement', () => {
    const machine = new ErgBailout(0, 100, 200)
    machine.start(0, 100)
    machine.tick(1.5, 200)
    const oldID = machine.request.id
    expect(machine.request.watts).toBe(120)
    machine.tick(3, 300)
    expect(machine.request.watts).toBe(300)
    machine.acknowledge(oldID, true, 3)
    expect(machine.state).toBe('spinningUp')
    machine.acknowledge(machine.request.id, false, 3)
    expect(machine.state === 'released' && machine.request.watts === 40).toBe(true)
    expect(machine.floorAcknowledged).toBe(false)
    machine.acknowledge(machine.request.id, true, 3)
    expect(machine.floorAcknowledged && machine.state === 'released').toBe(true)
    machine.dropout(4)
    expect(machine.events).toContainEqual(event(4, { type: 'dropout' }))
    expect(machine.request.watts).toBe(40)
  })

  it('exactHysteresisAndTargetThresholdBoundaries', () => {
    const config = ergConfiguration()
    config.lockoutSeconds = 1
    const machine = new ErgBailout(0, 170, 200, config)
    machine.start(0, 170)
    machine.tick(3, 170)
    machine.acknowledge(machine.request.id, true, 3)
    for (const t of range(4, 9)) machine.sample(t, 54, 0, 170, 200)
    expect(machine.state).toBe('active') // exactly 85% FTP is not a high target
    for (const t of range(10, 15)) machine.sample(t, 54, 0, 171, 200)
    expect(machine.state).toBe('released') // exactly five seconds below 55 rpm
    expect(machine.events.at(-1)?.kind).toEqual(released('stalled'))
  })

  it('powerStopGraceGapAndDropout', () => {
    const machine = active()
    for (const t of range(14, 17)) machine.sample(t, null, 10, 200, 200)
    expect(machine.state).toBe('released')
    for (const t of range(18, 23)) machine.sample(t, null, 65, 200, 200)
    expect(machine.state).toBe('spinningUp')
    machine.sample(27, null, 65, 200, 200)
    expect(machine.state).toBe('released')
    expect(machine.request.watts).toBe(40)
    expect(machine.events).toContainEqual(event(27, released('sampleGap')))
    const staleID = machine.request.id
    machine.dropout(28)
    machine.acknowledge(staleID, true, 28)
    expect(machine.state).not.toBe('active')
    expect(machine.events).toContainEqual(event(28, { type: 'dropout' }))
  })

  it('automaticRampStopsWhenSpinEvidenceIsLost', () => {
    const machine = new ErgBailout(0, 200, 200)
    for (const t of range(1, 6)) machine.sample(t, 65, null, 200, 200)
    machine.sample(7, 0, null, 200, 200)
    expect(machine.state).toBe('released')
    expect(machine.request.watts).toBe(40)
    machine.tick(9, 200)
    machine.acknowledge(machine.request.id, true, 9)
    expect(machine.state).not.toBe('active')
  })

  it('automaticRampExpiresWithoutSamplesOnTickAndAcknowledgement', () => {
    const machine = new ErgBailout(0, 200, 200)
    for (const t of range(1, 6)) machine.sample(t, null, 65, 200, 200)
    const onTick = machine.copy()
    onTick.tick(9, 200)
    expect(onTick.state === 'released' && onTick.request.watts === 40).toBe(true)
    machine.tick(8, 200)
    const oldID = machine.request.id
    machine.acknowledge(oldID, true, 9)
    expect(machine.state === 'released' && machine.request.watts === 40).toBe(true)
    expect(machine.request.id).not.toBe(oldID)
  })

  it('equalTimeSamplesAndStableFinalRequest', () => {
    const machine = active()
    for (const t of range(14, 17)) {
      machine.tick(t, 200)
      machine.sample(t, 0, 0, 200, 200)
    }
    expect(machine.state).toBe('released')

    const automatic = new ErgBailout(0, 200, 200)
    for (const t of range(1, 9)) automatic.sample(t, 65, null, 200, 200)
    const finalID = automatic.request.id
    automatic.sample(10, 65, null, 200, 200)
    automatic.tick(10.5, 200)
    expect(automatic.request.id).toBe(finalID)
    automatic.acknowledge(finalID, true, 10.5)
    expect(automatic.state).toBe('active')
  })

  it('dropoutDoesNotIssueAnActiveRequestFirst', () => {
    const machine = active()
    const previousID = machine.request.id
    machine.dropout(4)
    expect(machine.state === 'released' && machine.request.watts === 40).toBe(true)
    expect(machine.request.id).toBe(previousID + 1)
  })

  it('delayedSamplesAfterTicksStillReleaseERG', () => {
    const machine = active()
    for (const t of range(14, 18)) {
      machine.tick(t, 200)
      machine.sample(t - 0.1, 0, 0, 200, 200)
    }
    expect(machine.state).toBe('released')
    expect(machine.request.watts === 40 && machine.request.time === 18).toBe(true)
    expect(machine.events.at(-1)?.kind).toEqual(released('stopped'))
  })

  it('switchingEvidenceSourceRestartsStopAndStallTimers', () => {
    const stopped = active()
    stopped.sample(14, 0, null, 200, 200)
    stopped.sample(15, null, 0, 200, 200)
    stopped.sample(16, 0, null, 200, 200)
    stopped.sample(17, null, 0, 200, 200)
    expect(stopped.state).toBe('active')
    for (const t of range(18, 20)) stopped.sample(t, null, 0, 200, 200)
    expect(stopped.state).toBe('released')
    expect(stopped.events.at(-1)?.kind).toEqual(released('stopped'))

    const stalled = active()
    for (const t of range(14, 21)) stalled.sample(t, null, 70, 200, 200)
    stalled.sample(22, 54, 70, 200, 200)
    expect(stalled.state).toBe('active')
    for (const t of range(23, 27)) stalled.sample(t, 54, 70, 200, 200)
    expect(stalled.state).toBe('released')
    expect(stalled.events.at(-1)?.kind).toEqual(released('stalled'))
  })

  it('constructionTimeSampleStartsFiveSecondGrace', () => {
    const machine = new ErgBailout(0, 200, 200)
    for (const t of range(0, 4)) machine.sample(t, 65, null, 200, 200)
    expect(machine.state === 'spinningUp' && machine.request.watts === 40).toBe(true)
    const beforeGraceID = machine.request.id
    machine.sample(5, 65, null, 200, 200)
    expect(machine.state === 'spinningUp' && machine.request.watts === 40).toBe(true)
    expect(machine.request.id).not.toBe(beforeGraceID)
    machine.tick(7, 200)
    expect(machine.state === 'spinningUp' && machine.request.watts > 40).toBe(true)
  })

  it('samplesBeforeControlBoundaryCannotRestartSpinUp', () => {
    const dropout = active()
    dropout.dropout(20)
    const floorID = dropout.request.id
    for (const t of range(14, 19)) dropout.sample(t, 65, 100, 200, 200)
    dropout.tick(21, 200)
    expect(dropout.state === 'released' && dropout.request.watts === 40).toBe(true)
    expect(dropout.request.id).toBe(floorID)
    dropout.sample(21, 65, 100, 200, 200)
    expect(dropout.state).toBe('spinningUp')

    const failed = active()
    failed.acknowledge(failed.request.id, false, 20)
    for (const t of range(14, 19)) failed.sample(t, 65, null, 200, 200)
    expect(failed.state === 'released' && failed.request.watts === 40).toBe(true)

    const manual = new ErgBailout(0, 200, 200)
    manual.start(20, 200)
    const manualID = manual.request.id
    for (const t of range(14, 19)) manual.sample(t, 65, null, 200, 200)
    expect(manual.request.id).toBe(manualID)
    expect(manual.state).toBe('spinningUp')
  })

  it('delayedSamplesUseCurrentTargetForStallThresholds', () => {
    const cadence = active()
    const power = active()
    for (const t of range(14, 23)) {
      cadence.tick(t, 80)
      cadence.sample(t - 0.25, 54, null, 200, 200)
      power.tick(t, 80)
      power.sample(t - 0.25, null, 70, 200, 200)
    }
    expect(cadence.state === 'active' && cadence.request.watts === 80).toBe(true)
    expect(power.state === 'active' && power.request.watts === 80).toBe(true)
  })

  it('thresholdsAreConfigurableAndInvalidInputsRejected', () => {
    const config = ergConfiguration()
    config.graceSeconds = 1
    config.stopSeconds = 1
    const machine = new ErgBailout(0, 200, 200, config)
    machine.sample(1, 60, null, 200, 200)
    machine.sample(2, 60, null, 200, 200)
    for (const t of range(3, 5)) machine.sample(t, 60, null, 200, 200)
    machine.acknowledge(machine.request.id, true, 5)
    expect(machine.state).toBe('active')
    config.idleWatts = 29
    expectKind(() => new ErgBailout(0, 200, 200, config), ErgBailoutError, 'invalidConfiguration')
    expectKind(() => machine.sample(6, Number.NaN, null, 200, 200), ErgBailoutError, 'invalidInput')
    expectKind(() => machine.tick(4, 200), ErgBailoutError, 'timeWentBackwards')
  })

  it('resetToFloorAfterFreeEffortReentersThroughTheStartRampWithoutEvents', () => {
    const machine = active()
    const before = machine.events.length
    // Twenty minutes without planner input, then the free effort ends.
    machine.resetToFloor(1_203)
    expect(machine.state).toBe('released')
    expect(machine.request.watts).toBe(40)
    expect(machine.events.length, 'Leaving the free effort is not a release').toBe(before)
    // A late acknowledgement or a sample from before the boundary changes nothing.
    machine.sample(1_203, null, 300, 200, 200)
    expect(machine.state === 'released' && machine.events.length === before).toBe(true)
    machine.start(1_203, 200)
    expect(machine.state === 'spinningUp' && machine.request.watts === 40).toBe(true)
    machine.tick(1_204.5, 200)
    expect(machine.request.watts).toBe(120)
    machine.sample(1_205, null, 180, 200, 200)
    machine.tick(1_206, 200)
    expect(machine.request.watts).toBe(200)
    machine.acknowledge(machine.request.id, true, 1_206)
    expect(machine.state).toBe('active')
    // Exactly the real transitions: spinning up from released, then active and resumed.
    expect(machine.events.slice(before).map((e) => e.kind)).toEqual([
      stateChanged('released', 'spinningUp'),
      stateChanged('spinningUp', 'active'),
      resumedKind,
    ])
    // The first contiguous samples after the boundary are no spurious resume either.
    for (const t of range(1_207, 1_210)) machine.sample(t, null, 180, 200, 200)
    expect(machine.state === 'active' && machine.events.length === before + 3).toBe(true)
    expectKind(() => machine.resetToFloor(1), ErgBailoutError, 'timeWentBackwards')
  })
})
