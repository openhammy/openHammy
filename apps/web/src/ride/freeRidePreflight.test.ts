// Intent: a free ride needs no FTP, but needs a trainer openHammy can release into the rider's hands
// (OPEN-28's plan for virtual gears).
import { freeRideId, freeRideWorkout } from '@openhammy/domain'
import { describe, expect, it } from 'vitest'
import { noConditions, preflightChecks } from './preflightChecks'

const trainer = { ...noConditions, trainer: { kind: 'connected', name: 'D100' } as const, trainerControllable: true, trainerMaximumWatts: 2_000, cadenceReported: true }

describe('Preflight for a free ride', () => {
  it('is ready with a releasable trainer and no FTP', () => {
    const result = preflightChecks(freeRideWorkout.document, freeRideId, { ...trainer, trainerReleasesFreeEffort: true })
    expect(result.canStart).toBe(true)
    expect(result.checks.some((check) => check.kind === 'ftp' && check.ftp.kind !== 'notNeeded')).toBe(false)
  })

  it('cannot start on a trainer that cannot be released from ERG', () => {
    const result = preflightChecks(freeRideWorkout.document, freeRideId, { ...trainer, trainerReleasesFreeEffort: false })
    expect(result.canStart).toBe(false)
    expect(result.checks.map((check) => check.kind)).toContain('freeEffortRelease')
  })
})
