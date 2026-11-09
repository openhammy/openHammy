import { describe, expect, it } from 'vitest'
import { type PlanEntry, type PlanOrigin, addToPlan, copyWeek, fingerprintOf, mergeEntries, reinstateEntry, removeEntry, replaceWorkout, sameFingerprint } from './plan'
import { plannedFromFixture } from './planFixtures'

// The origin of a Plan entry added from a rider's own collection, and how it travels: with the entry when it
// is copied, reinstated or moved, with the workout it was set for when two devices' versions are joined, and
// never lost to an older app that doesn't send one.

const th = plannedFromFixture('th')
const end = plannedFromFixture('end')
const origin: PlanOrigin = { collectionId: 'c-1', itemId: 'i-1' }

const entry = (extra: Partial<PlanEntry> = {}): PlanEntry => ({ id: 'e-1', day: '2026-10-12', workout: th, rideId: null, deletedAt: null, ...extra })

describe('the origin of a Plan entry', () => {
  it('is set when the entry is added, kept by reinstate and copy, and cleared when the workout is swapped', () => {
    const added = addToPlan([], th, '2026-10-12', 'e-1', origin)
    expect(added.entry.origin).toEqual(origin)
    // An entry added any other way has none.
    expect(addToPlan([], th, '2026-10-12', 'e-2').entry.origin).toBeUndefined()

    const removed = removeEntry(added.plan, 'e-1', '2026-10-13T00:00:00Z')
    expect(reinstateEntry(removed, added.entry, 'e-3').entry.origin).toEqual(origin)

    const copied = copyWeek(added.plan, '2026-10-12', '2026-10-19', () => 'e-4')
    expect(copied.copies[0]?.origin).toEqual(origin)

    const swapped = replaceWorkout(added.plan, 'e-1', end)
    expect(swapped[0]?.workout.id).toBe('end')
    expect(swapped[0]?.origin).toBeUndefined()
  })

  it('makes an entry differ from what was agreed, so the next sync sends it', () => {
    const plain = fingerprintOf(entry())
    expect(sameFingerprint(plain, fingerprintOf(entry()))).toBe(true)
    expect(sameFingerprint(plain, fingerprintOf(entry({ origin })))).toBe(false)
    expect(sameFingerprint(fingerprintOf(entry({ origin })), fingerprintOf(entry({ origin: { ...origin } })))).toBe(true)
    expect(sameFingerprint(fingerprintOf(entry({ origin })), fingerprintOf(entry({ origin: { collectionId: 'c-1', itemId: null } })))).toBe(false)
  })
})

describe('joining two devices’ versions of an entry that has an origin', () => {
  const base = fingerprintOf(entry({ origin }))

  it('keeps the origin when the other device moves the entry', () => {
    const merged = mergeEntries(base, entry({ origin }), entry({ origin, day: '2026-10-14' }))
    expect(merged.day).toBe('2026-10-14')
    expect(merged.origin).toEqual(origin)
  })

  it('keeps this device’s origin with the same workout when the account holds none (an app that doesn’t know origins)', () => {
    const merged = mergeEntries(base, entry({ origin, day: '2026-10-13' }), entry({ day: '2026-10-14' }))
    expect(merged.day).toBe('2026-10-13')
    expect(merged.origin).toEqual(origin)
  })

  it('takes the workout and its origin from the side that changed the workout, and none when it became another one', () => {
    const swapped = mergeEntries(base, entry({ workout: end }), entry({ origin, day: '2026-10-14' }))
    expect(swapped.workout.id).toBe('end')
    expect(swapped.origin).toBeUndefined()

    const other: PlanOrigin = { collectionId: 'c-2', itemId: 'i-9' }
    const brought = mergeEntries(base, entry({ workout: end, origin: other }), entry({ origin }))
    expect(brought.workout.id).toBe('end')
    expect(brought.origin).toEqual(other)
  })

  it('takes the account’s version as it is when nothing changed here', () => {
    const merged = mergeEntries(base, entry({ origin }), entry({ origin: { collectionId: 'c-1', itemId: 'i-2' }, day: '2026-10-14' }))
    expect(merged.origin).toEqual({ collectionId: 'c-1', itemId: 'i-2' })
    expect(merged.day).toBe('2026-10-14')
  })

  it('counts everything set here as changed here when the two never agreed', () => {
    const merged = mergeEntries(null, entry({ origin }), entry({ day: '2026-10-14' }))
    expect(merged.origin).toEqual(origin)
    expect(merged.day).toBe('2026-10-12')
  })

  it('still lets a removal win', () => {
    const merged = mergeEntries(base, entry({ origin, day: '2026-10-13' }), entry({ origin, deletedAt: '2026-10-14T00:00:00Z' }))
    expect(merged.deletedAt).toBe('2026-10-14T00:00:00Z')
    expect(merged.origin).toEqual(origin)
  })
})
