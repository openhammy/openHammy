// A port of `CollectionRemovalTests.swift`, one Swift test to one test here with the same figures:
// "added to the Plan" and Remove from Plan for a premade collection, derived from the Plan and never
// stored, plus the Ramp Test slot ids.
//
// Left out of the first two tests (`FTPTest(plannedID:)` and the ride/gate parts), because the TypeScript
// side has no counterpart a domain test can reach:
//   - `FTPTestCalculator.test(for:)` / `.evaluate(_:)` (the suggestion, `measuredWatts` 300 and `watts` 225 from
//     a recorded ramp ride): no FTP test evaluation exists in `packages/domain` or `packages/ride`.
//   - `FTPProfile().readyForRide(workoutID:)` and its `noExplicitFTP` error: no FTP profile gate exists; the
//     ride package only has `validateFtp`, and `packages/domain` cannot depend on `packages/ride`.
// Their `FTPTest(workoutID:)` (an exact id) and `FTPTest.isOpenEnded(workoutID:)` are read from the
// curated test workouts, whose ids are the tests' own ids.

import { describe, expect, it } from 'vitest'
import {
  type FtpTestKind,
  type Plan,
  type PlanEntry,
  type PlannedWorkout,
  addDays,
  addPlacements,
  addToPlan,
  addedToPlan,
  additionIsEmpty,
  collectionPlacements,
  collectionSections,
  defaultWeekdays,
  entriesOn,
  findEntry,
  isOpenEndedPlanned,
  liveEntries,
  makePlanDay,
  makeWorkout,
  plannedFromSlot,
  plannedStress,
  plannedWorkout,
  removeEntry,
  removeUpcoming,
  requiredDays,
  steady,
  testOfPlannedId,
  undoAddition,
  upcomingEntries,
} from './index'
import type { PlanAddition, WorkoutCollection } from './index'
import { catalog } from './swiftFixtures'

// MARK: Support

/** Monday 12 October 2026; "today" is the Wednesday after it. */
const monday = makePlanDay(2026, 10, 12)!
const today = makePlanDay(2026, 10, 14)!
const standard = catalog.collections
const builder8 = standard[0]!
const builder12 = standard[2]!
const at = '2026-10-14T08:00:00.000Z'
const newId = (): string => crypto.randomUUID()

const must = <T>(value: T | null | undefined): T => {
  if (value === null || value === undefined) throw new Error('Expected a value.')
  return value
}

const dayOf = (year: number, month: number, day: number) => must(makePlanDay(year, month, day))

function mine(name = 'My ride'): PlannedWorkout {
  return plannedWorkout({ source: 'mine', id: `mine-${name}`, name, focus: 'Custom', detail: '', workout: makeWorkout([steady(1_800, 0.6)]) })
}

/** `CollectionWorkout(test:).planned()`: a test added from Curated, under the test's own id. */
function curatedTest(kind: FtpTestKind): PlannedWorkout {
  const test = must(catalog.library.find((workout) => workout.test === kind))
  return plannedWorkout({ source: 'library', id: test.id, name: test.name, focus: 'Tests', detail: test.detail, workout: test.document })
}

/** `FTPTest(workoutID:)`: a ride's id names a test only exactly (the curated tests' ids are the tests' own). */
const testOfWorkoutId = (id: string): FtpTestKind | null => catalog.library.find((workout) => workout.test !== null && workout.id === id)?.test ?? null

/** `FTPTest.workoutID`. */
const workoutIdOf = (kind: FtpTestKind): string => must(catalog.library.find((workout) => workout.test === kind)).id

/** `plan.add(_:on:)`. */
function add(plan: Plan, planned: PlannedWorkout, day: string): { plan: Plan; entry: PlanEntry } {
  return addToPlan(plan, planned, day, newId())
}

/** `plan.link(...)`: the entry is ridden by a saved ride. */
const ridden = (plan: Plan, id: string): Plan => plan.map((entry) => (entry.id === id ? { ...entry, rideId: crypto.randomUUID() } : entry))

/** All of `collection` on the Plan from the Monday `start` (Tuesday, Thursday and the weekend). */
function addAll(plan: Plan, collection: WorkoutCollection, start: string, hasFTP = true): Plan {
  const days = defaultWeekdays(requiredDays(collection, hasFTP))
  const placements = must(collectionPlacements(collection, hasFTP, start, days, plan))
  return addPlacements(plan, placements, { newId, at }).plan
}

/** `PlanAddition.removedCount`. */
const removedCount = (addition: PlanAddition): number => (addition.added.length === 0 ? addition.replaced.length : 0)

const remove = (collection: WorkoutCollection, plan: Plan, when = at): { plan: Plan; addition: PlanAddition } => removeUpcoming(collection, plan, today, { at: when })

describe('Collection removal', () => {
  // MARK: The Ramp Test keeps working

  describe('The Ramp Test keeps working', () => {
    it("a collection's Ramp Test entry is still the test for the FTP flow", () => {
      const slot = must(builder8.weeks[3]!.workouts.find((item) => item.test !== null))
      const planned = plannedFromSlot(slot)
      expect(planned.id).not.toBe(workoutIdOf('ftpRamp'))
      const test = must(testOfPlannedId(planned.id))
      expect(test).toBe('ftpRamp')
      expect(testOfWorkoutId(planned.id)).toBeNull()
      expect(plannedStress(planned, 262)).toBeNull()
      // A ride started from the entry is recorded under the test's own id, so it is a test ride (and the
      // suggestion is worked out from it: not ported, see the top of this file).
      expect(testOfWorkoutId(workoutIdOf(test))).toBe('ftpRamp')
      expect(must(catalog.library.find((workout) => workout.id === workoutIdOf(test))).openEnded).toBe(true)
      expect(isOpenEndedPlanned(planned)).toBe(true)
    })

    it('the start test of an FTPless rider rides without an FTP', () => {
      const planned = plannedFromSlot(builder8.startTest)
      const test = must(testOfPlannedId(planned.id))
      expect(test).toBe('ramp')
      // The ride's id is the test's own, the one the server lets ride without an FTP; the entry's slot id
      // is not a test's id (the `readyForRide` gate itself is not ported, see the top of this file).
      expect(testOfWorkoutId(workoutIdOf(test))).toBe('ramp')
      expect(testOfWorkoutId(planned.id)).toBeNull()
    })

    it('a workout id that is not a test is never read as one', () => {
      expect(testOfPlannedId('@ftp-builder-8.w1.a')).toBeNull()
      expect(testOfPlannedId('ftp-test-ramp-ftpx@slot')).toBeNull()
      expect(testOfPlannedId('ss')).toBeNull()
      expect(testOfPlannedId('ftp-test-ramp')).toBe('ramp')
      expect(testOfPlannedId('ftp-test-20min@a.b')).toBe('twentyMinute')
      // A ride's id names a test only exactly.
      expect(testOfWorkoutId('ftp-test-20min@a.b')).toBeNull()
      expect(testOfWorkoutId('ftp-test-ramp')).toBe('ramp')
    })
  })

  // MARK: Added to the Plan

  describe('Added to the Plan', () => {
    it('a collection is added while an upcoming unridden entry from it is on the Plan', () => {
      let plan: Plan = []
      expect(upcomingEntries(builder8, plan, today)).toHaveLength(0)
      plan = addAll(plan, builder8, monday)
      const upcoming = upcomingEntries(builder8, plan, today)
      // Everything dated before today (the first Tuesday) is past.
      expect(upcoming).toHaveLength(liveEntries(plan).filter((entry) => entry.day >= today).length)
      expect(upcoming).toHaveLength(liveEntries(plan).length - 1)
      expect(upcoming.map((entry) => entry.day)).toEqual(upcoming.map((entry) => entry.day).sort())
      expect(upcomingEntries(builder12, plan, today)).toHaveLength(0)
    })

    it('ridden, past, deleted and other entries do not count', () => {
      let plan: Plan = []
      const workout = must(builder8.weeks[0]!.workouts[0])
      const planned = plannedFromSlot(workout)
      plan = add(plan, planned, dayOf(2026, 10, 7)).plan
      const riddenAdd = add(plan, planned, dayOf(2026, 10, 20))
      plan = ridden(riddenAdd.plan, riddenAdd.entry.id)
      const removedAdd = add(plan, planned, dayOf(2026, 10, 21))
      plan = removeEntry(removedAdd.plan, removedAdd.entry.id, at)
      plan = add(plan, mine(), dayOf(2026, 10, 22)).plan
      plan = add(plan, curatedTest('ftpRamp'), dayOf(2026, 10, 23)).plan
      expect(upcomingEntries(builder8, plan, today)).toHaveLength(0)
      // A ride the rider deleted makes its entry upcoming again.
      const rideId = must(findEntry(plan, riddenAdd.entry.id)?.rideId)
      expect(upcomingEntries(builder8, plan, today, new Set([rideId])).map((entry) => entry.id)).toEqual([riddenAdd.entry.id])
    })

    it('a test added from a collection counts for it but one from Curated does not', () => {
      let plan: Plan = []
      const slot = must(builder8.weeks[3]!.workouts.find((item) => item.test !== null))
      plan = add(plan, plannedFromSlot(slot), dayOf(2026, 11, 7)).plan
      expect(upcomingEntries(builder8, plan, today)).toHaveLength(1)
      expect(upcomingEntries(builder12, plan, today)).toHaveLength(0)
      let curated: Plan = []
      curated = add(curated, curatedTest('ftpRamp'), dayOf(2026, 11, 7)).plan
      curated = add(curated, curatedTest('ramp'), dayOf(2026, 11, 8)).plan
      for (const collection of standard) {
        expect(upcomingEntries(collection, curated, today)).toHaveLength(0)
      }
    })
  })

  // MARK: Pinning

  describe('Pinning', () => {
    it('added collections come first, ordered by which comes up soonest', () => {
      let plan: Plan = []
      plan = addAll(plan, builder12, monday)
      plan = addAll(plan, builder8, addDays(monday, 14))
      const added = addedToPlan(standard, plan, today)
      expect(added.map((item) => item.collection.id)).toEqual(['ftp-builder-12', 'ftp-builder-8'])
      expect(added[0]!.upcoming).toBe(upcomingEntries(builder12, plan, today).length)
      expect(added[1]!.upcoming).toBe(upcomingEntries(builder8, plan, today).length)
      expect(addedToPlan(standard, [], today)).toHaveLength(0)
    })

    it('the sections pin added collections above the rest and list each once', () => {
      let plan: Plan = []
      plan = addAll(plan, standard[1]!, monday)
      const sections = collectionSections(['raise_ftp'], plan, today, standard)
      expect(sections.inYourPlan.map((item) => item.collection.id)).toEqual(['ftp-builder-6'])
      expect(sections.forYourGoals.map((collection) => collection.id)).toEqual(['ftp-builder-8'])
      expect(sections.groups[0]!.collections.map((collection) => collection.id)).toEqual(['ftp-builder-12'])
      const everyId = [
        ...sections.inYourPlan.map((item) => item.collection.id),
        ...sections.forYourGoals.map((collection) => collection.id),
        ...sections.groups.flatMap((group) => group.collections.map((collection) => collection.id)),
      ]
      expect(new Set(everyId).size).toBe(everyId.length)
      expect(new Set(everyId)).toEqual(new Set(standard.map((collection) => collection.id)))
      // With nothing added there is no pinned section.
      const none = collectionSections(['raise_ftp'], [], today, standard)
      expect(none.inYourPlan).toHaveLength(0)
      expect(none.forYourGoals.map((collection) => collection.id)).toEqual(['ftp-builder-8'])
    })

    it('a collection leaves the pinned section when its last upcoming workout is gone', () => {
      let plan: Plan = []
      const added = add(plan, plannedFromSlot(must(builder8.weeks[0]!.workouts[0])), addDays(today, 1))
      plan = added.plan
      expect(addedToPlan(standard, plan, today).map((item) => item.collection.id)).toEqual(['ftp-builder-8'])
      expect(addedToPlan(standard, plan, addDays(today, 2))).toHaveLength(0)
      plan = removeEntry(plan, added.entry.id, at)
      expect(addedToPlan(standard, plan, today)).toHaveLength(0)
    })
  })

  // MARK: Removing

  describe('Removing', () => {
    it("remove takes off only the collection's upcoming unridden entries", () => {
      let plan: Plan = []
      plan = addAll(plan, builder8, monday, false)
      const all = liveEntries(plan)
      const own = add(plan, mine('Group ride'), dayOf(2026, 10, 21))
      plan = own.plan
      const curated = add(plan, curatedTest('ftpRamp'), dayOf(2026, 10, 22))
      plan = curated.plan
      const otherCollection = add(plan, plannedFromSlot(must(builder12.weeks[0]!.workouts[0])), dayOf(2026, 10, 23))
      plan = otherCollection.plan
      // One of builder8's entries was ridden, and some are in the past.
      const riddenEntry = must(all.find((entry) => entry.day >= today))
      plan = ridden(plan, riddenEntry.id)
      const past = all.filter((entry) => entry.day < today)
      expect(past.length).toBeGreaterThan(0)

      const before = upcomingEntries(builder8, plan, today)
      expect(before.some((entry) => entry.id === riddenEntry.id)).toBe(false)
      const removal = remove(builder8, plan)
      plan = removal.plan
      expect(removedCount(removal.addition)).toBe(before.length)
      expect(removal.addition.added).toHaveLength(0)
      expect(removal.addition.firstDay).toBe(before[0]?.day ?? null)
      expect(upcomingEntries(builder8, plan, today)).toHaveLength(0)

      const left = new Set(liveEntries(plan).map((entry) => entry.id))
      expect(left.has(riddenEntry.id)).toBe(true)
      for (const entry of past) expect(left.has(entry.id)).toBe(true)
      expect(left.has(own.entry.id)).toBe(true)
      expect(left.has(curated.entry.id)).toBe(true)
      expect(left.has(otherCollection.entry.id)).toBe(true)
      expect(liveEntries(plan)).toHaveLength(past.length + 4)
    })

    it("remove also takes the collection's Ramp Test entries", () => {
      let plan: Plan = []
      plan = addAll(plan, builder8, addDays(monday, 7), false)
      const tests = liveEntries(plan).filter((entry) => testOfPlannedId(entry.workout.id) !== null)
      expect(tests).toHaveLength(3)
      const curated = add(plan, curatedTest('ftpRamp'), dayOf(2026, 11, 20))
      plan = remove(builder8, curated.plan).plan
      expect(liveEntries(plan).map((entry) => entry.id)).toEqual([curated.entry.id])
    })

    it('remove with nothing to remove changes nothing', () => {
      let plan: Plan = []
      plan = add(plan, mine(), addDays(today, 1)).plan
      const removal = remove(builder8, plan)
      plan = removal.plan
      expect(additionIsEmpty(removal.addition)).toBe(true)
      expect(removedCount(removal.addition)).toBe(0)
      expect(removal.addition.firstDay).toBeNull()
      expect(liveEntries(plan)).toHaveLength(1)
    })

    it('undo puts the removed workouts back', () => {
      let plan: Plan = []
      plan = addAll(plan, builder8, monday)
      const before = upcomingEntries(builder8, plan, today)
      const removal = remove(builder8, plan)
      plan = removal.plan
      expect(upcomingEntries(builder8, plan, today)).toHaveLength(0)
      plan = undoAddition(plan, removal.addition, { at, newId })
      const after = upcomingEntries(builder8, plan, today)
      expect(after.map((entry) => entry.day)).toEqual(before.map((entry) => entry.day))
      expect(after.map((entry) => entry.workout.id)).toEqual(before.map((entry) => entry.workout.id))
      expect(addedToPlan(standard, plan, today).map((item) => item.collection.id)).toEqual(['ftp-builder-8'])
    })

    it('undo does not put back over a day that was taken meanwhile', () => {
      let plan: Plan = []
      const entry = add(plan, plannedFromSlot(must(builder8.weeks[0]!.workouts[0])), addDays(today, 1))
      plan = entry.plan
      const removal = remove(builder8, plan)
      plan = add(removal.plan, mine(), entry.entry.day).plan
      plan = undoAddition(plan, removal.addition, { at, newId })
      expect(entriesOn(plan, entry.entry.day).map((item) => item.workout.name)).toEqual(['My ride'])
    })

    it('removed entries are ordinary tombstones that sync like any removal', () => {
      let plan: Plan = []
      const entry = add(plan, plannedFromSlot(must(builder8.weeks[0]!.workouts[0])), addDays(today, 1))
      plan = entry.plan
      const date = '2027-01-15T08:00:00.000Z'
      plan = remove(builder8, plan, date).plan
      expect(findEntry(plan, entry.entry.id)?.deletedAt).toBe(date)
      expect(liveEntries(plan)).toHaveLength(0)
    })
  })
})
