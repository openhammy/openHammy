// Intent: a free ride offers to pair a Zwift controller beside the trainer; it never blocks the start,
// and other workouts do not ask for it (the approved plan's piece 3).
import { freeRideId, freeRideWorkout } from '@openhammy/domain'
import { describe, expect, it } from 'vitest'
import { noConditions, preflightChecks } from './preflightChecks'
import { rowOf } from './preflightPresentation'

const base = { ...noConditions, trainer: { kind: 'connected', name: 'D100' } as const, trainerControllable: true, cadenceReported: true }
const shifterRow = (conditions: typeof noConditions) => {
  const check = preflightChecks(freeRideWorkout.document, freeRideId, conditions).checks.find((candidate) => candidate.kind === 'shifter')
  return check === undefined ? undefined : rowOf(check)
}

describe('Preflight: the shifter row of a free ride', () => {
  it('offers to pair one, and the ride can start without it', () => {
    const result = preflightChecks(freeRideWorkout.document, freeRideId, base)
    expect(result.canStart).toBe(true)
    expect(shifterRow(base)).toMatchObject({ identifier: 'preflight-shifter', title: 'Shifter', action: { action: 'pair' } })
  })

  it('offers Connect for a paired controller that is away, and nothing for one that is connected', () => {
    expect(shifterRow({ ...base, shifter: { kind: 'paired', name: 'Zwift Click' } })?.action?.action).toBe('connect')
    expect(shifterRow({ ...base, shifter: { kind: 'connected', name: 'Zwift Click' } })).toMatchObject({ detail: 'Zwift Click connected · shifts your gear', action: null })
  })

  it('tells the rider what firmware 1.3 or newer needs', () => {
    const connected = { ...base, shifter: { kind: 'connected', name: 'Zwift Ride' } as const, shifterNote: 'Needs the Zwift app to connect it about once a day' }
    expect(shifterRow(connected)?.detail).toBe('Zwift Ride connected · Needs the Zwift app to connect it about once a day')
  })

  it('is left out of a workout with targets', () => {
    const checks = preflightChecks(freeRideWorkout.document, 'custom', base).checks
    expect(checks.some((check) => check.kind === 'shifter')).toBe(false)
  })
})
