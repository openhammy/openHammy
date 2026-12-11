// A port of `CustomCollectionTests.swift`, one Swift test to one test here with the same figures: a rider's
// own collections, the list, resolve-or-snapshot, splitting into weeks, the origin of the Plan entries it makes,
// "In your plan" and Remove from Plan, and the Library's sections.
//
// The Swift suite also tested the per-profile `collections.json` (schema versions, atomic writes, a damaged
// file). The web stores a collection as a row with a `document` column, so those tests are ported to the
// document codec instead (`collectionDocument`, `collectionFromRow`) and say which Swift test they stand for.

import { describe, expect, it } from 'vitest'
import {
  type ClashResolution,
  type CollectionPlacement,
  type CustomCollection,
  type CollectionSources,
  type LibraryWorkout,
  type Plan,
  type PlanAddition,
  type PlanEntry,
  type PlannedWorkout,
  CustomCollectionError,
  addDays,
  addItem,
  addPlacements,
  addToPlan,
  additionIsEmpty,
  asWorkoutCollection,
  canMoveItem,
  canUseCollections,
  catalogSource,
  collectionDocument,
  collectionFromRow,
  collectionPlacements,
  collectionSections,
  collectionWeekCount,
  copyWeek,
  createCollection,
  curatedSource,
  customInPlan,
  customMatches,
  customPlacements,
  defaultWeekdays,
  deleteCollection,
  editCollection,
  findCollection,
  findEntry,
  fingerprintOf,
  forkedCopy,
  isClash,
  isDeleted,
  liveEntries,
  makeCollection,
  makePlanDay,
  makeSources,
  makeWorkout,
  mineSource,
  moveItem,
  moveItems,
  pinnedId,
  plannedFromSlot,
  plannedWorkout,
  refreshSavedCopies,
  removeItem,
  removeUpcoming,
  renameCollection,
  replaceWorkout,
  requiredDays,
  resolvedItems,
  sameCollection,
  sameOrigin,
  setCollectionAbout,
  setCollectionGoal,
  slotSource,
  steady,
  testOfPlannedId,
  testSource,
  undoAddition,
  removeUpcomingCustom,
  upcomingCustomEntries,
  upcomingEntries,
} from './index'
import { catalog } from './swiftFixtures'

// MARK: Support

/** Monday 12 October 2026; "today" is the Wednesday after it. */
const monday = makePlanDay(2026, 10, 12)!
const today = makePlanDay(2026, 10, 14)!
const standard = catalog.collections
const at = '2026-10-14T08:00:00.000Z'
const newId = (): string => crypto.randomUUID()

const saved = (id: string, name = 'Mine', seconds = 1_800): LibraryWorkout => ({
  id,
  name,
  focus: 'Custom',
  detail: '',
  document: makeWorkout([steady(seconds, 0.6)]),
  test: null,
  openEnded: false,
  curated: false,
})

const planned = (workout: LibraryWorkout): PlannedWorkout =>
  plannedWorkout({ source: 'mine', id: workout.id, name: workout.name, focus: workout.focus, detail: workout.detail, workout: workout.document })

/** `SavedWorkout.edited(name:steps:)`: the same workout under the same id with a new name and steps. */
const edited = (workout: LibraryWorkout, name: string, steps: Parameters<typeof makeWorkout>[0]): LibraryWorkout => ({
  ...workout,
  name,
  document: makeWorkout(steps, workout.document.structure.targetMode, workout.document.structure.tolerance),
})

const sources = (mine: readonly LibraryWorkout[] = []): CollectionSources => makeSources({ mine, curated: catalog.library, catalog: standard })

const must = <T>(value: T | null | undefined): T => {
  if (value === null || value === undefined) throw new Error('Expected a value.')
  return value
}

/** The code of the `CustomCollectionError` a change throws; undefined when it throws nothing. */
function codeOf(change: () => unknown): string | undefined {
  try {
    change()
  } catch (error) {
    return error instanceof CustomCollectionError ? error.code : `other: ${String(error)}`
  }
  return undefined
}

/** A collection of `count` of the rider's own workouts, "m0", "m1", …. */
function collectionOf(count: number, goal: string | null = null): { collection: CustomCollection; all: CollectionSources } {
  const mine = Array.from({ length: count }, (_, index) => saved(`m${index}`, `Mine ${index}`))
  const all = sources(mine)
  let collection = makeCollection({ name: 'Base', goal })
  for (const workout of mine) collection = addItem(collection, mineSource(workout.id), all).collection
  return { collection, all }
}

const ridden = (plan: Plan, id: string): Plan => plan.map((entry) => (entry.id === id ? { ...entry, rideId: crypto.randomUUID() } : entry))

const day = (offset: number) => addDays(monday, offset)

function put(plan: Plan, placements: readonly CollectionPlacement[], resolutions?: Record<string, ClashResolution>): { plan: Plan; addition: PlanAddition } {
  return addPlacements(plan, placements, { ...(resolutions === undefined ? {} : { resolutions }), newId, at })
}

function planWith(collection: CustomCollection, all: CollectionSources, hasFTP = true): Plan {
  const placements = must(customPlacements(collection, hasFTP, day(7), [2, 4, 6], [], all))
  return put([], placements).plan
}

const removeCustomUpcoming = (collection: CustomCollection, plan: Plan, from: string, deletedRides: ReadonlySet<string> = new Set()): { plan: Plan; addition: PlanAddition } =>
  removeUpcomingCustom(collection, plan, from, { deletedRides, at })

describe('Custom collections', () => {
  // MARK: The collection

  describe('The collection', () => {
    it('a collection needs a name and keeps it trimmed', () => {
      expect(codeOf(() => makeCollection({ name: '  \n ' }))).toBe('invalidName')
      expect(codeOf(() => makeCollection({ name: 'x'.repeat(61) }))).toBe('invalidName')
      expect([...makeCollection({ name: 'x'.repeat(60) }).name]).toHaveLength(60)
      let collection = makeCollection({ name: '  Base  ' })
      expect(collection.name).toBe('Base')
      collection = renameCollection(collection, 'Build')
      expect(collection.name).toBe('Build')
      expect(codeOf(() => renameCollection(collection, ''))).toBe('invalidName')
      expect(collection.name).toBe('Build')
    })

    it('the description and goal are optional and the goal is one', () => {
      let collection = makeCollection({ name: 'A' })
      expect(collection.about).toBe('')
      expect(collection.goal).toBeNull()
      collection = setCollectionAbout(collection, 'For winter')
      collection = setCollectionGoal(collection, 'raise_ftp')
      expect(collection.goal).toBe('raise_ftp')
      collection = setCollectionGoal(collection, 'winter_fitness')
      expect(collection.goal).toBe('winter_fitness')
      collection = setCollectionGoal(collection, null)
      expect(collection.goal).toBeNull()
      expect(codeOf(() => setCollectionAbout(collection, 'x'.repeat(501)))).toBe('aboutTooLong')
      expect(collection.about).toBe('For winter')
    })

    it('items are added at the end and the same workout may repeat', () => {
      const all = sources([saved('a')])
      let collection = makeCollection({ name: 'A' })
      const first = addItem(collection, mineSource('a'), all)
      collection = first.collection
      const second = addItem(collection, mineSource('a'), all)
      collection = second.collection
      const curated = addItem(collection, curatedSource('ss'), all)
      collection = curated.collection
      expect(collection.items.map((item) => item.id)).toEqual([first.item.id, second.item.id, curated.item.id])
      expect(first.item.id).not.toBe(second.item.id)
      expect(collection.items[2]!.snapshot.name).toBe('3×12 Sweet Spot')
    })

    it('an item whose workout cannot be found is refused', () => {
      const collection = makeCollection({ name: 'A' })
      expect(codeOf(() => addItem(collection, mineSource('nope'), sources()))).toBe('unknownWorkout')
      expect(codeOf(() => addItem(collection, curatedSource('nope'), sources()))).toBe('unknownWorkout')
      expect(codeOf(() => addItem(collection, catalogSource('nope', 'nope'), sources()))).toBe('unknownWorkout')
      expect(collection.items).toHaveLength(0)
    })

    it('a collection holds at most a hundred workouts', () => {
      const all = sources([saved('a')])
      let collection = makeCollection({ name: 'A' })
      for (let count = 0; count < 100; count += 1) collection = addItem(collection, mineSource('a'), all).collection
      expect(codeOf(() => addItem(collection, mineSource('a'), all))).toBe('tooManyItems')
      expect(collection.items).toHaveLength(100)
    })

    it('removing an item keeps the others in order', () => {
      let { collection } = collectionOf(4)
      const ids = collection.items.map((item) => item.id)
      collection = removeItem(collection, ids[1]!)
      expect(collection.items.map((item) => item.id)).toEqual([ids[0], ids[2], ids[3]])
      expect(codeOf(() => removeItem(collection, ids[1]!))).toBe('unknownItem')
      expect(collection.items).toHaveLength(3)
    })

    it('a workout moves one place up or down and stops at the ends', () => {
      const { collection: base } = collectionOf(3)
      let collection = base
      const ids = base.items.map((item) => item.id)
      const order = () => collection.items.map((item) => item.id)
      expect(canMoveItem(collection, ids[0]!, -1)).toBe(false)
      expect(canMoveItem(collection, ids[0]!, 1)).toBe(true)
      expect(canMoveItem(collection, ids[2]!, 1)).toBe(false)
      expect(canMoveItem(collection, crypto.randomUUID(), 1)).toBe(false)
      collection = moveItem(collection, ids[0]!, 1)
      expect(order()).toEqual([ids[1], ids[0], ids[2]])
      collection = moveItem(collection, ids[0]!, 1)
      expect(order()).toEqual([ids[1], ids[2], ids[0]])
      collection = moveItem(collection, ids[0]!, 1)
      expect(order()).toEqual([ids[1], ids[2], ids[0]])
      collection = moveItem(collection, ids[0]!, -1)
      expect(order()).toEqual([ids[1], ids[0], ids[2]])
      collection = moveItem(collection, crypto.randomUUID(), -1)
      expect(order()).toEqual([ids[1], ids[0], ids[2]])
    })

    it('the collection page moves a workout through the stored list', () => {
      const { collection: base } = collectionOf(3)
      let collections = [base]
      const ids = base.items.map((item) => item.id)
      collections = editCollection(collections, base.id, (collection) => moveItem(collection, ids[2]!, -1))
      expect(collections[0]!.items.map((item) => item.id)).toEqual([ids[0], ids[2], ids[1]])
      collections = editCollection(collections, base.id, (collection) => moveItems(collection, [0], 3))
      expect(collections[0]!.items.map((item) => item.id)).toEqual([ids[2], ids[1], ids[0]])
    })

    it('reordering follows the list drag semantics', () => {
      const { collection: base } = collectionOf(5)
      const ids = base.items.map((item) => item.id)
      const order = (offsets: number[], destination: number): number[] => moveItems(base, offsets, destination).items.map((item) => ids.indexOf(item.id))
      expect(order([0], 3)).toEqual([1, 2, 0, 3, 4])
      expect(order([3], 1)).toEqual([0, 3, 1, 2, 4])
      expect(order([0], 5)).toEqual([1, 2, 3, 4, 0])
      expect(order([4], 0)).toEqual([4, 0, 1, 2, 3])
      expect(order([1, 3], 0)).toEqual([1, 3, 0, 2, 4])
      expect(order([1, 2], 5)).toEqual([0, 3, 4, 1, 2])
      expect(order([2], 2)).toEqual([0, 1, 2, 3, 4])
      expect(order([2], 3)).toEqual([0, 1, 2, 3, 4])
      // Nothing outside the list moves, and an out-of-range place is the end.
      expect(order([9], 0)).toEqual([0, 1, 2, 3, 4])
      expect(order([0], 99)).toEqual([1, 2, 3, 4, 0])
    })

    it('the list edits are atomic and keep the order of collections', () => {
      let list: CustomCollection[] = []
      const first = createCollection(list, { name: 'One' })
      list = first.collections
      const second = createCollection(list, { name: 'Two', goal: 'race' })
      list = second.collections
      expect(list.map((collection) => collection.id)).toEqual([first.collection.id, second.collection.id])
      expect(findCollection(list, second.collection.id)?.goal).toBe('race')
      expect(codeOf(() => createCollection(list, { name: 'x', id: first.collection.id }))).toBe('duplicateIDs')
      expect(
        codeOf(() =>
          editCollection(list, first.collection.id, (collection) => {
            const withAbout = setCollectionAbout(collection, 'kept?')
            return renameCollection(withAbout, ' ')
          }),
        ),
      ).toBe('invalidName')
      expect(findCollection(list, first.collection.id)?.about).toBe('')
      list = editCollection(list, first.collection.id, (collection) => renameCollection(collection, 'Uno'))
      expect(findCollection(list, first.collection.id)?.name).toBe('Uno')
      expect(codeOf(() => editCollection(list, crypto.randomUUID(), (collection) => collection))).toBe('unknownCollection')
      list = deleteCollection(list, first.collection.id)
      expect(list.map((collection) => collection.id)).toEqual([second.collection.id])
      expect(codeOf(() => deleteCollection(list, first.collection.id))).toBe('unknownCollection')
    })
  })

  // MARK: Where a workout comes from

  describe('Where a workout comes from', () => {
    it("a premade collection's slot is added by reference and a test slot is the test", () => {
      const builder = standard[0]!
      const slot = builder.weeks[0]!.workouts[0]!
      const testSlot = must(builder.weeks[3]!.workouts.find((item) => item.test !== null))
      expect(slotSource(slot, builder.id)).toEqual(catalogSource(builder.id, slot.id))
      expect(slotSource(testSlot, builder.id)).toEqual(testSource('ftpRamp'))

      let collection = makeCollection({ name: 'A' })
      const item = addItem(collection, slotSource(slot, builder.id), sources())
      collection = item.collection
      expect(item.item.snapshot.id).toBe(slot.id)
      expect(item.item.snapshot.name).toBe(slot.name)
      expect(item.item.snapshot.focus).toBe(slot.focus)
      expect(item.item.snapshot.detail).toBe(slot.detail)
      const test = addItem(collection, slotSource(testSlot, builder.id), sources())
      // The entry is still an FTP test, told apart from the same test added elsewhere.
      expect(testOfPlannedId(test.item.snapshot.id)).toBe('ftpRamp')
      expect(test.item.snapshot.id).not.toBe('ftp-test-ramp-ftp')
    })

    it('editing my workout flows into the collection', () => {
      const original = saved('a', 'Original', 600)
      let collection = makeCollection({ name: 'A' })
      collection = addItem(collection, mineSource('a'), sources([original])).collection
      const changed = edited(original, 'Edited', [steady(1_200, 0.8)])
      const resolved = resolvedItems(collection, sources([changed]))
      expect(resolved[0]!.workout.name).toBe('Edited')
      expect(resolved[0]!.workout.workout.structure.steps).toEqual(changed.document.structure.steps)
      expect(resolved[0]!.usesSavedCopy).toBe(false)
      // The saved copy only follows when the collection saves.
      expect(collection.items[0]!.snapshot.name).toBe('Original')
      collection = refreshSavedCopies(collection, sources([changed]))
      expect(collection.items[0]!.snapshot.name).toBe('Edited')
    })

    it('deleting my workout falls back to the saved copy', () => {
      const original = saved('a', 'Original')
      let collection = makeCollection({ name: 'A' })
      collection = addItem(collection, mineSource('a'), sources([original])).collection
      const resolved = resolvedItems(collection, sources([]))
      expect(resolved[0]!.usesSavedCopy).toBe(true)
      expect(resolved[0]!.workout.name).toBe('Original')
      expect(resolved[0]!.workout).toEqual(collection.items[0]!.snapshot)
      // Saving never throws the copy away.
      collection = refreshSavedCopies(collection, sources([]))
      expect(collection.items[0]!.snapshot.name).toBe('Original')
    })

    it('a catalog slot that is gone falls back to the saved copy', () => {
      const builder = standard[0]!
      const slot = builder.weeks[0]!.workouts[0]!
      let collection = makeCollection({ name: 'A' })
      collection = addItem(collection, slotSource(slot, builder.id), sources()).collection
      // A later version dropped the collection, or just that slot.
      const without = makeSources({ curated: catalog.library, catalog: standard.slice(1) })
      let resolved = resolvedItems(collection, without)
      expect(resolved[0]!.usesSavedCopy).toBe(true)
      expect(resolved[0]!.workout.name).toBe(slot.name)
      const trimmed = { ...builder, weeks: builder.weeks.slice(1) }
      resolved = resolvedItems(collection, makeSources({ curated: catalog.library, catalog: [trimmed] }))
      expect(resolved[0]!.usesSavedCopy).toBe(true)
      resolved = resolvedItems(collection, sources())
      expect(resolved[0]!.usesSavedCopy).toBe(false)
    })

    it('a curated workout and a test are read from the app', () => {
      let collection = makeCollection({ name: 'A' })
      const curated = addItem(collection, curatedSource('th'), sources())
      collection = curated.collection
      const test = addItem(collection, testSource('ramp'), sources())
      collection = test.collection
      const resolved = resolvedItems(collection, sources())
      expect(resolved.map((item) => item.usesSavedCopy)).toEqual([false, false])
      expect(resolved[0]!.workout.id).toBe('th')
      expect(resolved[0]!.workout.source).toBe('library')
      expect(resolved[1]!.workout.id).toBe(test.item.snapshot.id)
      expect(curated.item.snapshot).toEqual(resolved[0]!.workout)
    })

    // Stands for "saving the collection refreshes the copies of what changed", which the Swift test ran through
    // `CustomCollectionStore.update(using:)`: here a save is `refreshSavedCopies` with the sources it was given,
    // and what the account keeps is the document it writes.
    it('saving the collection refreshes the copies of what changed', () => {
      const original = saved('a', 'Original')
      const before = sources([original])
      let collections = createCollection([], { name: 'A' }).collections
      const id = collections[0]!.id
      collections = editCollection(collections, id, (collection) => refreshSavedCopies(addItem(collection, mineSource('a'), before).collection, before))
      const changed = edited(original, 'Edited', original.document.structure.steps)
      // Saving another change refreshes the copies from the sources it was given.
      collections = editCollection(collections, id, (collection) => refreshSavedCopies(renameCollection(collection, 'B'), sources([changed])))
      expect(collections[0]!.items[0]!.snapshot.name).toBe('Edited')
      // What the account stores carries the refreshed copy.
      const row = collections[0]!
      const stored = collectionFromRow({ id: row.id, name: row.name, goal: row.goal, document: JSON.parse(JSON.stringify(collectionDocument(row))) })
      expect(stored?.items[0]!.snapshot.name).toBe('Edited')
    })
  })

  // MARK: What is saved

  describe('What is saved', () => {
    it('a collection round trips through JSON with every source kind', () => {
      const builder = standard[0]!
      let collection = makeCollection({ name: 'A', about: 'About', goal: 'climb_better' })
      const all = sources([saved('a')])
      collection = addItem(collection, mineSource('a'), all).collection
      collection = addItem(collection, curatedSource('ss'), all).collection
      collection = addItem(collection, slotSource(builder.weeks[0]!.workouts[0]!, builder.id), all).collection
      collection = addItem(collection, testSource('twentyMinute'), all).collection
      const data = JSON.stringify(collectionDocument(collection))
      const decoded = must(collectionFromRow({ id: collection.id, name: collection.name, goal: collection.goal, document: JSON.parse(data) }))
      expect(decoded).toEqual(collection)
      expect(decoded.items.map((item) => item.source)).toEqual(collection.items.map((item) => item.source))
    })

    it('a collection without a goal or description reads back', () => {
      const row = { id: '6F1B6C0B-0D3C-4B6F-9C0B-2B5C9A1E7D11', name: 'Old', goal: null, document: { items: [] } }
      const collection = must(collectionFromRow(row))
      expect(collection.goal).toBeNull()
      expect(collection.about).toBe('')
    })

    it('a collection an AI app made reads back marked, and nothing else does', () => {
      const row = { id: '6F1B6C0B-0D3C-4B6F-9C0B-2B5C9A1E7D11', name: 'From an AI', goal: null, document: { items: [] } }
      expect(must(collectionFromRow({ ...row, madeBy: 'ai' })).madeBy).toBe('ai')
      expect(must(collectionFromRow({ ...row, madeBy: null })).madeBy).toBeUndefined()
      expect(must(collectionFromRow({ ...row, madeBy: 'someone' })).madeBy).toBeUndefined()
      expect('madeBy' in must(collectionFromRow(row))).toBe(false)
      // The mark is where the collection began, not part of what it holds: a rename keeps it, a conflict copy is the rider's own.
      const marked = must(collectionFromRow({ ...row, madeBy: 'ai' }))
      expect(renameCollection(marked, 'Mine now').madeBy).toBe('ai')
      expect(sameCollection(marked, must(collectionFromRow(row)))).toBe(true)
      expect(forkedCopy(marked, (name) => `${name} (copy)`).madeBy).toBeUndefined()
    })

    it('a damaged collection is refused on read', () => {
      const id = '6F1B6C0B-0D3C-4B6F-9C0B-2B5C9A1E7D11'
      // A name the collection cannot have, and an item of a kind it does not know, are both refused.
      expect(collectionFromRow({ id, name: '', goal: null, document: { items: [] } })).toBeNull()
      expect(collectionFromRow({ id, name: 'A', goal: null, document: { items: [{ id, source: { kind: 'magic' }, snapshot: {} }] } })).toBeNull()
    })

    // Stands for "the store keeps the collections in the profile's file": the collection list is kept as one row
    // per collection with a `document`, and a change that throws leaves the list as it was.
    it("the store keeps the collections in the profile's file", () => {
      const all = sources([saved('a')])
      expect([] as CustomCollection[]).toHaveLength(0)
      const created = createCollection([], { name: 'A', goal: 'raise_ftp' })
      const stored = editCollection(created.collections, created.collection.id, (collection) => addItem(collection, mineSource('a'), all).collection)
      const reopened = stored.flatMap((collection) => collectionFromRow({ id: collection.id, name: collection.name, goal: collection.goal, document: JSON.parse(JSON.stringify(collectionDocument(collection))) }) ?? [])
      expect(reopened).toHaveLength(1)
      expect(reopened[0]!.id).toBe(created.collection.id)
      expect(reopened[0]!.goal).toBe('raise_ftp')
      expect(reopened[0]!.items).toHaveLength(1)
      // A change that throws leaves the list as it was.
      expect(
        codeOf(() => {
          const withB = createCollection(stored, { name: 'B' })
          createCollection(withB.collections, { name: '' })
        }),
      ).toBe('invalidName')
      expect(stored).toHaveLength(1)
    })

    // Stands for "a file from a newer app, or a damaged one, is refused and kept": a document of a newer
    // `schemaVersion` or one that is not a document is not read (and so never overwritten with a misreading),
    // and collections or items that share an id are refused.
    it('a file from a newer app or a damaged one is refused and kept', () => {
      const id = '6F1B6C0B-0D3C-4B6F-9C0B-2B5C9A1E7D11'
      const newer = { schemaVersion: 2, about: '', items: [] }
      expect(collectionFromRow({ id, name: 'A', goal: null, document: newer })).toBeNull()
      // The same document at the version this one writes reads.
      expect(collectionFromRow({ id, name: 'A', goal: null, document: { ...newer, schemaVersion: 1 } })?.id).toBe(id)
      expect(collectionFromRow({ id, name: 'A', goal: null, document: 'not json' })).toBeNull()
      const one = addItem(makeCollection({ name: 'A' }), mineSource('a'), sources([saved('a')]))
      expect(codeOf(() => makeCollection({ name: 'A', items: [one.item, one.item] }))).toBe('duplicateIDs')
      const list = createCollection([], { name: 'A', id })
      expect(codeOf(() => createCollection(list.collections, { name: 'A', id }))).toBe('duplicateIDs')
    })

    // Stands for "each profile keeps its own collections file": each account keeps its own rows, and one
    // collection's document belongs to its row alone, so the same document under two ids reads as two
    // collections that change independently.
    it('each profile keeps its own collections file', () => {
      const { collection } = collectionOf(2)
      const document = JSON.parse(JSON.stringify(collectionDocument(collection))) as unknown
      const first = must(collectionFromRow({ id: crypto.randomUUID(), name: 'Base', goal: null, document }))
      const second = must(collectionFromRow({ id: crypto.randomUUID(), name: 'Base', goal: null, document }))
      expect(first.id).not.toBe(second.id)
      const changed = renameCollection(removeItem(first, first.items[0]!.id), 'Changed')
      expect(collectionDocument(changed)).not.toEqual(collectionDocument(second))
      expect(second.items).toHaveLength(2)
      expect(second.name).toBe('Base')
    })
  })

  // MARK: Splitting into weeks

  describe('Splitting into weeks', () => {
    it('the list is split into weeks of as many workouts as days picked', () => {
      const { collection, all } = collectionOf(10, 'raise_ftp')
      for (let days = 1; days <= 7; days += 1) {
        const scheduled = asWorkoutCollection(collection, days, true, all)
        const sizes = scheduled.weeks.map((week) => week.workouts.length)
        expect(sizes.length).toBe(Math.floor((10 + days - 1) / days))
        expect(sizes.slice(0, -1).every((size) => size === days)).toBe(true)
        expect(sizes[sizes.length - 1]).toBe(10 - days * (sizes.length - 1))
        expect(collectionWeekCount(collection, days, true)).toBe(sizes.length)
        // The order is the list's, week after week.
        expect(scheduled.weeks.flatMap((week) => week.workouts).map((item) => item.id)).toEqual(Array.from({ length: 10 }, (_, index) => `m${index}`))
        expect(scheduled.weeks.every((week) => week.phase === 'build')).toBe(true)
        expect(scheduled.weeks.flatMap((week) => week.workouts).every((item) => !item.isLongRide)).toBe(true)
        expect(scheduled.goals).toEqual(['raise_ftp'])
      }
      // Out-of-range days are held to 1...7.
      expect(asWorkoutCollection(collection, 0, true, all).weeks.length).toBe(10)
      expect(asWorkoutCollection(collection, 9, true, all).weeks.length).toBe(2)
    })

    it('a rider with no FTP opens with the ramp test inside the first week', () => {
      const { collection, all } = collectionOf(6)
      for (let days = 1; days <= 7; days += 1) {
        const scheduled = asWorkoutCollection(collection, days, false, all)
        const flat = scheduled.weeks.flatMap((week) => week.workouts)
        expect(flat).toHaveLength(7)
        expect(flat[0]!.test).toBe('ramp')
        expect(flat[0]!.origin).toEqual({ collectionId: collection.id, itemId: null })
        expect(testOfPlannedId(flat[0]!.id)).toBe('ramp')
        expect(flat.slice(1).map((item) => item.id)).toEqual(Array.from({ length: 6 }, (_, index) => `m${index}`))
        expect(scheduled.weeks.every((week) => week.workouts.length <= days)).toBe(true)
        expect(collectionWeekCount(collection, days, false)).toBe(scheduled.weeks.length)
      }
      const withFTP = asWorkoutCollection(collection, 3, true, all)
      expect(withFTP.weeks.flatMap((week) => week.workouts).every((item) => item.test === null)).toBe(true)
    })

    it('each workout carries its item and keeps its source', () => {
      const { collection, all } = collectionOf(2)
      const scheduled = asWorkoutCollection(collection, 2, true, all)
      const workouts = scheduled.weeks[0]!.workouts
      expect(workouts.map((item) => item.origin?.itemId)).toEqual(collection.items.map((item) => item.id))
      expect(workouts.every((item) => item.origin?.collectionId === collection.id)).toBe(true)
      expect(workouts.every((item) => item.source === 'mine')).toBe(true)
      expect(plannedFromSlot(workouts[0]!).source).toBe('mine')
      expect(plannedFromSlot(workouts[0]!).id).toBe('m0')
    })
  })

  // MARK: Putting it on the Plan

  describe('Putting it on the Plan', () => {
    it('adding to the Plan puts one workout a day with their origin', () => {
      const { collection, all } = collectionOf(5)
      const placements = must(customPlacements(collection, true, monday, [2, 4, 6], [], all))
      expect(placements.map((placement) => placement.day)).toEqual([1, 3, 5, 8, 10].map(day))
      const { plan, addition } = put([], placements)
      expect(addition.added).toHaveLength(5)
      const live = liveEntries(plan)
      expect(live.map((entry) => entry.workout.id)).toEqual(Array.from({ length: 5 }, (_, index) => `m${index}`))
      expect(live.map((entry) => entry.origin?.itemId)).toEqual(collection.items.map((item) => item.id))
      expect(live.every((entry) => entry.origin?.collectionId === collection.id)).toBe(true)
      expect(new Set(live.map((entry) => entry.day)).size).toBe(5)
    })

    it('the last week uses the first of the days', () => {
      const { collection, all } = collectionOf(4)
      const placements = must(customPlacements(collection, true, monday, [1, 3, 5], [], all))
      // Three in week 1 on Monday, Wednesday and Friday, one in week 2 on its Monday.
      expect(placements.map((placement) => placement.day)).toEqual([monday, day(2), day(4), day(7)])
      expect(placements.map((placement) => placement.week)).toEqual([1, 1, 1, 2])
    })

    it('more days than workouts use the first ones', () => {
      const { collection, all } = collectionOf(2)
      const placements = must(customPlacements(collection, true, monday, [2, 3, 5, 6], [], all))
      expect(placements.map((placement) => placement.day)).toEqual([day(1), day(2)])
    })

    it('the ramp test opens the first week of a rider with no FTP', () => {
      const { collection, all } = collectionOf(4)
      const placements = must(customPlacements(collection, false, monday, [2, 4, 6], [], all))
      const live = liveEntries(put([], placements).plan)
      expect(live).toHaveLength(5)
      expect(testOfPlannedId(live[0]!.workout.id)).toBe('ramp')
      expect(live[0]!.origin).toEqual({ collectionId: collection.id, itemId: null })
      expect(live.slice(1).map((entry) => entry.workout.id)).toEqual(['m0', 'm1', 'm2', 'm3'])
      // Week 1 holds the test and two workouts, week 2 the last two.
      expect(live.map((entry) => entry.day)).toEqual([1, 3, 5, 8, 10].map(day))
    })

    it('no placements without a workout or a day', () => {
      const { collection, all } = collectionOf(2)
      const place = (target: CustomCollection, days: number[]) => customPlacements(target, true, monday, days, [], all)
      expect(place(collection, [])).toBeNull()
      expect(place(collection, [0])).toBeNull()
      expect(place(collection, [8])).toBeNull()
      expect(place(makeCollection({ name: 'Empty' }), [2])).toBeNull()
    })

    it("a clashing day keeps the rider's workout unless the collection's is chosen", () => {
      const { collection, all } = collectionOf(2)
      const own = planned(saved('own', 'Own'))
      const added = addToPlan([], own, day(1), 'own-entry')
      const plan = added.plan
      const ownEntry = added.entry
      const placements = must(customPlacements(collection, true, monday, [2, 4], plan, all))
      expect(isClash(placements[0]!)).toBe(true)
      const kept = put(plan, placements).plan
      expect(isDeleted(must(findEntry(kept, ownEntry.id)))).toBe(false)
      expect(liveEntries(kept)).toHaveLength(2)
      expect(liveEntries(kept).filter((entry) => entry.origin != null)).toHaveLength(1)

      const replaced = put(plan, placements, { [day(1)]: 'useCollections' }).plan
      expect(isDeleted(must(findEntry(replaced, ownEntry.id)))).toBe(true)
      expect(liveEntries(replaced).filter((entry) => entry.origin != null)).toHaveLength(2)
    })

    it('a ridden day is never replaced', () => {
      const { collection, all } = collectionOf(1)
      const added = addToPlan([], planned(saved('own', 'Own')), day(1), 'own-entry')
      const ownEntry = added.entry
      const plan = ridden(added.plan, ownEntry.id)
      const placements = must(customPlacements(collection, true, monday, [2], plan, all))
      expect(canUseCollections(placements[0]!)).toBe(false)
      const result = put(plan, placements, { [day(1)]: 'useCollections' }).plan
      expect(liveEntries(result)).toHaveLength(1)
      expect(liveEntries(result)[0]!.id).toBe(ownEntry.id)
    })

    it('a day with a workout from intervals.icu is never replaced, and the add does not fail on it', () => {
      const { collection, all } = collectionOf(2)
      const added = addToPlan([], planned(saved('own', 'Own')), day(1), 'own-entry')
      const plan = [{ ...added.entry, madeBy: 'intervals' as const }]
      const placements = must(customPlacements(collection, true, monday, [2, 4], plan, all))
      expect(isClash(placements[0]!)).toBe(true)
      expect(canUseCollections(placements[0]!)).toBe(false)
      const result = put(plan, placements, { [day(1)]: 'useCollections' }).plan
      expect(liveEntries(result).map((entry) => entry.id)).toContain('own-entry')
      expect(liveEntries(result)).toHaveLength(2)
    })

    // The Swift test sets a watch-sync switch (set to off) on the call. openHammy has no such switch (no
    // entry field and no option on `addPlacements`), so this ports the nearest behaviour: the one call applies to every entry it adds.
    it('the watch-sync switch applies to every entry it adds', () => {
      const { collection, all } = collectionOf(3)
      const placements = must(customPlacements(collection, true, monday, [2, 4, 6], [], all))
      const { plan, addition } = put([], placements)
      const live = liveEntries(plan)
      expect(live).toHaveLength(3)
      expect(addition.added).toEqual(live.map((entry) => entry.id))
      expect(live.every((entry) => entry.rideId === null && entry.deletedAt === null && entry.origin?.collectionId === collection.id)).toBe(true)
    })
  })

  // MARK: In your plan and Remove from Plan

  describe('In your plan and Remove from Plan', () => {
    it('the upcoming entries are found by origin and not by workout', () => {
      const { collection, all } = collectionOf(3)
      let plan = planWith(collection, all)
      // The rider's own copy of the same workout, put on the Plan by hand, is not the collection's.
      const manual = addToPlan(plan, planned(saved('m0', 'Mine 0')), day(9), 'manual-entry')
      plan = manual.plan
      const upcoming = upcomingCustomEntries(collection, plan, today)
      expect(upcoming).toHaveLength(3)
      expect(upcoming.some((entry) => entry.id === manual.entry.id)).toBe(false)
      expect(upcoming.map((entry) => entry.day)).toEqual(upcoming.map((entry) => entry.day).sort())
      // Entries before today, or ridden, don't count; a deleted ride makes it count again.
      expect(upcomingCustomEntries(collection, plan, day(9))).toHaveLength(2)
      plan = ridden(plan, upcoming[1]!.id)
      const rideId = must(findEntry(plan, upcoming[1]!.id)?.rideId)
      expect(upcomingCustomEntries(collection, plan, today)).toHaveLength(2)
      expect(upcomingCustomEntries(collection, plan, today, new Set([rideId]))).toHaveLength(3)
    })

    it('in plan names the earliest entry of each item and never a test', () => {
      const base = collectionOf(2)
      const collection = addItem(base.collection, testSource('twentyMinute'), base.all).collection
      let plan = planWith(collection, base.all, false)
      const inPlan = customInPlan(collection, plan, today)
      expect(new Set(inPlan.keys())).toEqual(new Set(collection.items.slice(0, 2).map((item) => item.id)))
      // The test item and the start test are on the Plan but never "in the Plan".
      expect(upcomingCustomEntries(collection, plan, today)).toHaveLength(4)
      // The same item twice keeps the earlier entry.
      const item = collection.items[0]!
      const first = must(liveEntries(plan).find((entry) => entry.origin?.itemId === item.id))
      const later = addToPlan(plan, first.workout, day(30), 'later-entry', { collectionId: collection.id, itemId: item.id })
      plan = later.plan
      expect(customInPlan(collection, plan, today).get(item.id)?.id).not.toBe(later.entry.id)
    })

    it('remove from plan takes off only the entries of that collection', () => {
      const { collection, all } = collectionOf(3)
      const { collection: other, all: otherSources } = collectionOf(2)
      let plan = planWith(collection, all)
      // Another custom collection, the same workouts added by hand, and a premade collection.
      const placements = must(customPlacements(other, true, day(14), [2, 4], plan, otherSources))
      plan = put(plan, placements).plan
      const manual = addToPlan(plan, planned(saved('m0', 'Mine 0')), day(9), 'manual-entry')
      plan = manual.plan
      const premade = standard[0]!
      const premadePlacements = must(collectionPlacements(premade, true, day(28), defaultWeekdays(requiredDays(premade, true)), plan))
      plan = put(plan, premadePlacements).plan
      const before = liveEntries(plan).length
      const past = plan

      const removal = removeCustomUpcoming(collection, plan, today)
      plan = removal.plan
      expect(removal.addition.replaced).toHaveLength(3)
      expect(liveEntries(plan)).toHaveLength(before - 3)
      expect(isDeleted(must(findEntry(plan, manual.entry.id)))).toBe(false)
      expect(liveEntries(plan).some((entry) => entry.origin?.collectionId === other.id)).toBe(true)
      expect(liveEntries(plan).filter((entry) => entry.origin == null)).toHaveLength(1 + premadePlacements.length)

      // Past entries stay.
      const removed = removeCustomUpcoming(collection, past, day(11))
      expect(removed.addition.replaced).toHaveLength(1)

      // Undo puts them back with their origin.
      plan = undoAddition(plan, removal.addition, { at, newId })
      expect(liveEntries(plan)).toHaveLength(before)
      expect(upcomingCustomEntries(collection, plan, today)).toHaveLength(3)
    })

    it('a premade collection and a custom one do not count each other\'s entries', () => {
      const premade = standard[0]!
      // A custom collection holding that premade collection's first workout.
      let custom = makeCollection({ name: 'Mine' })
      custom = addItem(custom, slotSource(premade.weeks[0]!.workouts[0]!, premade.id), sources()).collection
      let plan = planWith(custom, sources())
      expect(liveEntries(plan)[0]!.workout.id).toBe(premade.weeks[0]!.workouts[0]!.id)
      expect(upcomingEntries(premade, plan, monday)).toHaveLength(0)
      expect(upcomingCustomEntries(custom, plan, monday)).toHaveLength(1)
      const removal = removeUpcoming(premade, plan, monday, { at })
      plan = removal.plan
      expect(additionIsEmpty(removal.addition)).toBe(true)
      expect(liveEntries(plan)).toHaveLength(1)
    })

    it("replacing an entry's workout ends its link to the collection", () => {
      const { collection, all } = collectionOf(2)
      let plan = planWith(collection, all)
      const first = liveEntries(plan)[0]!
      plan = replaceWorkout(plan, first.id, planned(saved('x', 'Swapped')))
      expect(findEntry(plan, first.id)?.origin ?? null).toBeNull()
      expect(upcomingCustomEntries(collection, plan, monday)).toHaveLength(1)
    })

    it('copying a week keeps the origin', () => {
      const { collection, all } = collectionOf(2)
      const plan = planWith(collection, all)
      const { copies } = copyWeek(plan, day(7), day(28), newId)
      expect(copies).toHaveLength(2)
      expect(copies.every((entry) => entry.origin?.collectionId === collection.id)).toBe(true)
    })
  })

  // MARK: The origin on a Plan entry

  describe('The origin on a Plan entry', () => {
    // The Swift test decoded a stored entry with no `origin` (and no watch-sync) key; openHammy has no such
    // field, so this keeps the origin half: an entry written without an origin reads back with none.
    it('an entry written without an origin reads back with none', () => {
      const entry: PlanEntry = addToPlan([], planned(saved('a')), monday, 'entry-a').entry
      const json = JSON.parse(JSON.stringify(entry)) as Record<string, unknown>
      expect(json['origin']).toBeUndefined()
      expect('origin' in json).toBe(false)
      const decoded = json as unknown as PlanEntry
      expect(decoded.origin ?? null).toBeNull()
      expect(decoded).toEqual(entry)
      expect(sameOrigin(decoded.origin, entry.origin)).toBe(true)
      expect(fingerprintOf(decoded).origin).toBeNull()
    })

    // Stands for "an origin survives the file, and the start test's has no item": the plan file was `plan.json`;
    // a plan is rows now, so this round trips the entries through JSON and the sync fingerprint.
    it("an origin survives the file and the start test's has no item", () => {
      const origin = { collectionId: crypto.randomUUID(), itemId: crypto.randomUUID() }
      const start = { collectionId: crypto.randomUUID(), itemId: null }
      let plan: Plan = []
      plan = addToPlan(plan, planned(saved('a')), monday, 'entry-a', origin).plan
      plan = addToPlan(plan, planned(saved('b')), day(1), 'entry-b', start).plan
      plan = addToPlan(plan, planned(saved('c')), day(2), 'entry-c').plan
      const reopened = JSON.parse(JSON.stringify(plan)) as Plan
      expect(reopened).toEqual(plan)
      expect(liveEntries(reopened).map((entry) => entry.origin ?? null)).toEqual([origin, start, null])
      expect(liveEntries(reopened).map((entry) => fingerprintOf(entry).origin)).toEqual([origin, start, null])
    })
  })

  // MARK: The Library's sections

  describe("The Library's sections", () => {
    it("the sections list the rider's collections and pin the ones on the Plan", () => {
      const { collection: added, all: addedSources } = collectionOf(2)
      const idle = renameCollection(collectionOf(1, 'race').collection, 'Idle')
      const older = renameCollection(collectionOf(1).collection, 'Older')
      const custom = [older, added, idle]
      const plan = planWith(added, addedSources)

      const sections = collectionSections(['raise_ftp'], plan, today, standard, custom)
      expect(sections.inYourPlan).toHaveLength(0)
      expect(sections.pinned).toEqual([{ kind: 'custom', added: { collection: added, upcoming: 2 } }])
      // The rest are "Your collections", newest first, with or without a goal; a collection appears once.
      expect(sections.yourCollections.map((collection) => collection.name)).toEqual(['Idle', 'Older'])
      // The premade lists are as they were.
      const premadeOnly = collectionSections(['raise_ftp'], plan, today, standard)
      expect(sections.forYourGoals).toEqual(premadeOnly.forYourGoals)
      expect(sections.groups).toEqual(premadeOnly.groups)
      expect(premadeOnly.yourCollections).toHaveLength(0)
      expect(premadeOnly.pinned).toHaveLength(0)
    })

    it('pinned collections come up soonest first, premade or custom', () => {
      const premade = standard[0]!
      const { collection: soonBase, all: soonSources } = collectionOf(1)
      const { collection: lateBase, all: lateSources } = collectionOf(1)
      const soon = renameCollection(soonBase, 'Soon')
      const late = renameCollection(lateBase, 'Late')
      let plan: Plan = []
      const add = (collection: CustomCollection, all: CollectionSources, from: string, days: number[]) => {
        plan = put(plan, must(customPlacements(collection, true, from, days, plan, all))).plan
      }
      add(late, lateSources, day(21), [2])
      const premadeDays = defaultWeekdays(requiredDays(premade, true))
      plan = put(plan, must(collectionPlacements(premade, true, day(7), premadeDays, plan))).plan
      add(soon, soonSources, monday, [5])

      const sections = collectionSections([], plan, today, standard, [late, soon])
      expect(sections.pinned.map(pinnedId)).toEqual([soon.id, premade.id, late.id])
      expect(sections.inYourPlan.map((item) => item.collection.id)).toEqual([premade.id])
      expect(sections.yourCollections).toHaveLength(0)
      // Once nothing is left to ride, a collection leaves the pin and joins the list; the premade one
      // still has weeks to go.
      const later = collectionSections([], plan, day(23), standard, [late, soon])
      expect(later.pinned.map(pinnedId)).toEqual([premade.id])
      expect(later.yourCollections.map((collection) => collection.name)).toEqual(['Soon', 'Late'])
    })

    it('the search matches name, goal and focus', () => {
      const base = collectionOf(1, 'raise_ftp')
      let collection = renameCollection(base.collection, 'Winter Block')
      collection = addItem(collection, curatedSource('th'), base.all).collection
      const matches = (text: string, using?: CollectionSources): boolean => customMatches(collection, text, using)
      expect(matches('')).toBe(true)
      expect(matches('  ')).toBe(true)
      expect(matches('winter')).toBe(true)
      expect(matches('raise my')).toBe(true)
      expect(matches('threshold')).toBe(true)
      expect(matches('CUSTOM')).toBe(true)
      expect(matches('sprint')).toBe(false)
      expect(matches('other')).toBe(false)
      // Read from the sources, a focus that has changed since is the new one.
      const changed: LibraryWorkout = { ...saved('m0', 'Mine 0'), focus: 'Sprint', document: makeWorkout([steady(60, 1)]) }
      expect(matches('sprint', sources([changed]))).toBe(true)
      expect(matches('sprint')).toBe(false)
    })
  })
})
