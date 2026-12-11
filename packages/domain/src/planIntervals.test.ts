import { describe, expect, it } from 'vitest'
import { buildWeek } from './planWeek'
import { type PlanEntry, PlanError, dropEntry, moveEntry, removeEntry } from './plan'
import { plannedFromFixture } from './planFixtures'

const workout = plannedFromFixture('th')
const entry = (id: string, day: string, extra: Partial<PlanEntry> = {}): PlanEntry => ({ id, day, workout, rideId: null, deletedAt: null, ...extra })

describe('a plan entry read from intervals.icu is edited there', () => {
  const plan = [entry('mine', '2026-10-16'), entry('theirs', '2026-10-17', { madeBy: 'intervals' })]

  it('is not moved, dropped or removed here', () => {
    expect(() => moveEntry(plan, 'theirs', '2026-10-18')).toThrowError(new PlanError('ownedByIntervals'))
    expect(() => dropEntry(plan, 'theirs', '2026-10-18')).toThrowError(new PlanError('ownedByIntervals'))
    expect(() => removeEntry(plan, 'theirs', '2026-10-20T10:00:00Z')).toThrowError(new PlanError('ownedByIntervals'))
  })

  it('is not swapped when another workout is dropped on its day', () => {
    const dropped = dropEntry(plan, 'mine', '2026-10-17')
    expect(dropped.result).toEqual({ kind: 'moved' })
    expect(dropped.plan.find((item) => item.id === 'theirs')!.day).toBe('2026-10-17')
  })

  it('leaves the rider’s own entries as movable and removable as before', () => {
    expect(moveEntry(plan, 'mine', '2026-10-18').find((item) => item.id === 'mine')!.day).toBe('2026-10-18')
    expect(removeEntry(plan, 'mine', '2026-10-20T10:00:00Z').find((item) => item.id === 'mine')!.deletedAt).toBe('2026-10-20T10:00:00Z')
  })
})

describe('what the Plan offers for a workout from intervals.icu', () => {
  const week = (plan: PlanEntry[]) => buildWeek({ plan, today: '2026-10-14', rides: [], ftpWatts: 250, timeZone: 'UTC' }, '2026-10-14').rows.filter((row) => row.item !== null)

  it('can be ridden but not moved while it is still to ride', () => {
    const [mine, theirs] = week([entry('mine', '2026-10-16'), entry('theirs', '2026-10-17', { madeBy: 'intervals' })])
    expect([mine!.canRide, mine!.isMovable]).toEqual([true, true])
    expect([theirs!.canRide, theirs!.isMovable]).toEqual([true, false])
  })

  it('offers neither once it was ridden', () => {
    const [done] = week([entry('theirs', '2026-10-13', { madeBy: 'intervals', rideId: 'ride-1' })])
    expect([done!.canRide, done!.isMovable]).toEqual([false, false])
  })
})
