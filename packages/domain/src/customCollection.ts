// A rider's own collection: a named, ordered list of workouts, optionally for one of the goals, that the
// rider can add to the Plan like a premade one. A port of `CustomCollection.swift`.
//
// An item keeps both a reference to where its workout comes from and a copy of the workout as it was when
// it was added or the collection last saved. What the collection shows and puts on the Plan is read from
// the reference while the source still exists, so editing a My workout updates every collection that holds
// it; once the source is gone (a deleted My workout, a catalog slot a later version dropped) the copy takes
// over, so a collection never breaks. A Plan entry still copies the workout when it is added, as every
// entry does.
//
// The list is flat. Adding it to the Plan splits it into weeks of as many workouts as the rider has
// training days (`asWorkoutCollection`), and the entries it makes carry an `origin`, which is how "In your
// plan" and Remove from Plan find them again.
//
// Everything here is a pure function over plain data: a change returns a new collection (or list) and
// leaves the old one as it was, so a change that throws leaves nothing half done.

import type { CollectionWeek, CollectionWorkout, WorkoutCollection } from './catalog'
import { type CollectionPlacement, type PlanAddition, collectionPlacements, ftpTestIds, isTestId, plannedFromSlot } from './collectionPlanning'
import { type FtpTestKind, type LibraryWorkout, durationOf } from './libraryWorkout'
import { type Plan, type PlanEntry, type PlannedWorkout, liveEntries, plannedWorkout, removeEntry } from './plan'
import type { PlanDay } from './planDay'
import { type Step, type Workout, makeWorkout, parseWorkout, sameSteps, workoutToJSON } from './workout'

export const maximumNameLength = 60
export const maximumAboutLength = 500
export const maximumItems = 100

/** The newest layout of a collection's `document` this version reads; a newer one is skipped, never misread. */
export const collectionDocumentVersion = 1

export type CustomCollectionErrorCode =
  | 'invalidName'
  | 'aboutTooLong'
  | 'tooManyItems'
  | 'unknownItem'
  | 'unknownCollection'
  | 'unknownWorkout'
  | 'duplicateIDs'
  | 'unsupportedVersion'
  | 'notEditable'
  | 'cannotRevert'

export const customCollectionErrorWords: Record<CustomCollectionErrorCode, string> = {
  invalidName: 'A collection needs a name of up to 60 characters.',
  aboutTooLong: 'The description can be up to 500 characters.',
  tooManyItems: 'A collection holds up to 100 workouts.',
  unknownItem: "That workout isn't in the collection.",
  unknownCollection: "That collection doesn't exist.",
  unknownWorkout: "That workout can't be found.",
  duplicateIDs: 'The collections are damaged.',
  unsupportedVersion: 'The collections were written by a newer version of the app.',
  notEditable: "That workout can't be edited.",
  cannotRevert: 'There is no original to go back to.',
}

export class CustomCollectionError extends Error {
  readonly code: CustomCollectionErrorCode

  constructor(code: CustomCollectionErrorCode) {
    super(customCollectionErrorWords[code])
    this.name = 'CustomCollectionError'
    this.code = code
  }
}

const newId = (): string => globalThis.crypto.randomUUID()

/** Characters as a person counts them in a name: code points, which is how the server counts too. */
const lengthOf = (text: string): number => [...text].length

// MARK: Where an item comes from

/** Where a custom collection's workout comes from. */
export type CollectionItemSource =
  /** One of the rider's own workouts (My workouts), by id. */
  | { readonly kind: 'mine'; readonly id: string }
  /** A curated Library workout, by id. */
  | { readonly kind: 'curated'; readonly id: string }
  /** A workout of a premade collection, by collection id and slot id. */
  | { readonly kind: 'catalog'; readonly collection: string; readonly slot: string }
  /** One of the built-in FTP tests, so its Plan entry is still the test and still sets the FTP. */
  | { readonly kind: 'test'; readonly test: FtpTestKind }

export const mineSource = (id: string): CollectionItemSource => ({ kind: 'mine', id })
export const curatedSource = (id: string): CollectionItemSource => ({ kind: 'curated', id })
export const catalogSource = (collection: string, slot: string): CollectionItemSource => ({ kind: 'catalog', collection, slot })
export const testSource = (test: FtpTestKind): CollectionItemSource => ({ kind: 'test', test })

export function sameSource(a: CollectionItemSource, b: CollectionItemSource): boolean {
  switch (a.kind) {
    case 'mine':
    case 'curated':
      return b.kind === a.kind && a.id === b.id
    case 'catalog':
      return b.kind === 'catalog' && a.collection === b.collection && a.slot === b.slot
    case 'test':
      return b.kind === 'test' && a.test === b.test
  }
}

/** The source for a slot of a premade collection: a test slot is the test itself. */
export function slotSource(slot: CollectionWorkout, collectionId: string): CollectionItemSource {
  return slot.test === null ? catalogSource(collectionId, slot.id) : testSource(slot.test)
}

/** Where a collection reads this workout from: the built-in test itself, a curated workout by its id, or one of the rider's own. */
export function collectionSourceOf(workout: LibraryWorkout): CollectionItemSource {
  if (workout.test !== null) return testSource(workout.test)
  return workout.curated ? curatedSource(workout.id) : mineSource(workout.id)
}

const testNames: Record<FtpTestKind, string> = { ramp: 'Ramp Test', ftpRamp: 'Ramp Test (FTP-based)', twentyMinute: '20-Minute Test' }

/** The id a Plan entry for the test has when a collection added it from the slot `slot`: the test's own id, then the slot after an "@". */
export const testIdInSlot = (test: FtpTestKind, slot: string): string => `${ftpTestIds[test]}@${slot}`

// MARK: What items are read from

/**
 * What items are read from: the rider's own workouts, the curated Library and the premade collections. The
 * Library's FTP tests are among the curated workouts, which is where a test item finds its steps.
 */
export interface CollectionSources {
  readonly mine: ReadonlyMap<string, LibraryWorkout>
  readonly curated: ReadonlyMap<string, LibraryWorkout>
  readonly catalog: ReadonlyMap<string, WorkoutCollection>
}

export function makeSources(from: {
  readonly mine?: readonly LibraryWorkout[]
  readonly curated?: readonly LibraryWorkout[]
  readonly catalog?: readonly WorkoutCollection[]
}): CollectionSources {
  const first = <T extends { id: string }>(list: readonly T[] | undefined): Map<string, T> => {
    const map = new Map<string, T>()
    for (const item of list ?? []) if (!map.has(item.id)) map.set(item.id, item)
    return map
  }
  return { mine: first(from.mine), curated: first(from.curated), catalog: first(from.catalog) }
}

const plannedOf = (workout: LibraryWorkout, source: 'library' | 'mine'): PlannedWorkout | null => {
  try {
    return plannedWorkout({ source, id: workout.id, name: workout.name, focus: workout.focus, detail: workout.detail, workout: workout.document })
  } catch {
    return null
  }
}

/** The curated workout that is the built-in test, if the Library has it. */
const testWorkout = (sources: CollectionSources, test: FtpTestKind): LibraryWorkout | undefined => [...sources.curated.values()].find((workout) => workout.test === test)

/** The slot of a premade collection (or its start test) by id. */
function findSlot(collection: WorkoutCollection | undefined, slot: string): CollectionWorkout | undefined {
  if (collection === undefined) return undefined
  if (collection.startTest.id === slot) return collection.startTest
  return collection.weeks.flatMap((week) => week.workouts).find((item) => item.id === slot)
}

/** The workout `source` names as it is now, for the item `itemId` (a test's Plan entry carries the item in its id, so it can be told from the same test added elsewhere). */
export function plannedForSource(source: CollectionItemSource, itemId: string, sources: CollectionSources): PlannedWorkout | null {
  switch (source.kind) {
    case 'mine': {
      const found = sources.mine.get(source.id)
      return found === undefined ? null : plannedOf(found, 'mine')
    }
    case 'curated': {
      const found = sources.curated.get(source.id)
      return found === undefined ? null : plannedOf(found, 'library')
    }
    case 'catalog': {
      const found = findSlot(sources.catalog.get(source.collection), source.slot)
      if (found === undefined) return null
      try {
        return plannedFromSlot(found)
      } catch {
        return null
      }
    }
    case 'test': {
      const found = testWorkout(sources, source.test)
      if (found === undefined) return null
      return plannedOf({ ...found, id: testIdInSlot(source.test, itemId), name: testNames[source.test], focus: 'Tests' }, 'library')
    }
  }
}

// MARK: The collection

/** One slot of the collection. The same workout may fill several slots. */
export interface CollectionItem {
  /** Stable for the slot, whatever its place in the list. */
  readonly id: string
  /** Where the workout came from. An edited item keeps it, to revert to. */
  readonly source: CollectionItemSource
  /**
   * The workout as it was when the item was added or the collection last saved (`refreshSavedCopies`); for an
   * edited item, the rider's edited version, which is the one the collection shows and plans.
   */
  readonly snapshot: PlannedWorkout
  /** The rider edited the workout in this collection. From then on the item is read from `snapshot`, never from its source. */
  readonly isEdited: boolean
}

export function makeItem(value: { id?: string; source: CollectionItemSource; snapshot: PlannedWorkout; isEdited?: boolean }): CollectionItem {
  return { id: value.id ?? newId(), source: value.source, snapshot: value.snapshot, isEdited: value.isEdited ?? false }
}

/** One item as the collection shows and plans it. */
export interface ResolvedCollectionItem {
  readonly item: CollectionItem
  /** The workout: read from the source, or the item's saved copy when the source is gone. */
  readonly workout: PlannedWorkout
  /** True when the source is gone and `workout` is the saved copy ("Original deleted · using the saved copy"). Never true for an edited item, whose copy is meant. */
  readonly usesSavedCopy: boolean
  readonly isEdited: boolean
  /** An edited item whose original still exists, so Revert to original has something to go back to. */
  readonly canRevert: boolean
  readonly id: string
}

export interface CustomCollection {
  readonly id: string
  readonly name: string
  readonly about: string
  /** What the collection is for. Optional, and only one. */
  readonly goal: string | null
  readonly items: readonly CollectionItem[]
  /** 'ai' for a collection an AI app created through the AI connection; the screens label it. Absent for every other, and kept through the rider's edits. */
  readonly madeBy?: 'ai'
}

function validName(name: string): string {
  const trimmed = name.trim()
  if (trimmed === '' || lengthOf(trimmed) > maximumNameLength) throw new CustomCollectionError('invalidName')
  return trimmed
}

function validAbout(about: string): string {
  const trimmed = about.trim()
  if (lengthOf(trimmed) > maximumAboutLength) throw new CustomCollectionError('aboutTooLong')
  return trimmed
}

/** Throws `invalidName`, `aboutTooLong`, `tooManyItems` or `duplicateIDs`. */
export function makeCollection(value: { id?: string | undefined; name: string; about?: string | undefined; goal?: string | null | undefined; items?: readonly CollectionItem[] | undefined }): CustomCollection {
  const name = validName(value.name)
  const about = validAbout(value.about ?? '')
  const items = value.items ?? []
  if (items.length > maximumItems) throw new CustomCollectionError('tooManyItems')
  if (new Set(items.map((item) => item.id)).size !== items.length) throw new CustomCollectionError('duplicateIDs')
  return { id: value.id ?? newId(), name, about, goal: value.goal ?? null, items }
}

// MARK: Editing

export const renameCollection = (collection: CustomCollection, name: string): CustomCollection => ({ ...collection, name: validName(name) })

export const setCollectionAbout = (collection: CustomCollection, about: string): CustomCollection => ({ ...collection, about: validAbout(about) })

/** Null is "No goal". */
export const setCollectionGoal = (collection: CustomCollection, goal: string | null): CustomCollection => ({ ...collection, goal })

/**
 * Adds a workout at the end, with a copy of it as it is now. With `edited`, the rider's edited version of
 * `source` from another collection, the item starts as an edited copy of its own (with an id of its own on
 * the Plan) that keeps `source` to revert to. Throws `tooManyItems`, `notEditable` for an edited test, or
 * `unknownWorkout` when the source can't be found.
 */
export function addItem(
  collection: CustomCollection,
  source: CollectionItemSource,
  sources: CollectionSources,
  options: { edited?: PlannedWorkout; id?: string } = {},
): { collection: CustomCollection; item: CollectionItem } {
  const id = options.id ?? newId()
  if (collection.items.length >= maximumItems) throw new CustomCollectionError('tooManyItems')
  if (collection.items.some((item) => item.id === id)) throw new CustomCollectionError('duplicateIDs')
  let item: CollectionItem
  if (options.edited !== undefined) {
    if (source.kind === 'test') throw new CustomCollectionError('notEditable')
    const edited = options.edited
    item = { id, source, snapshot: plannedWorkout({ source: 'mine', id: newId(), name: edited.name, focus: edited.focus, detail: edited.detail, workout: edited.workout }), isEdited: true }
  } else {
    const snapshot = plannedForSource(source, id, sources)
    if (snapshot === null) throw new CustomCollectionError('unknownWorkout')
    item = { id, source, snapshot, isEdited: false }
  }
  return { collection: { ...collection, items: [...collection.items, item] }, item }
}

export function removeItem(collection: CustomCollection, itemId: string): CustomCollection {
  if (!collection.items.some((item) => item.id === itemId)) throw new CustomCollectionError('unknownItem')
  return { ...collection, items: collection.items.filter((item) => item.id !== itemId) }
}

/**
 * Reorders as a list's drag-to-move does: the entries at `offsets` go in front of what is at `destination`
 * now, in their current order. Offsets outside the list are ignored.
 */
export function moveOffsets<T>(list: readonly T[], offsets: readonly number[], destination: number): T[] {
  const moving = [...new Set(offsets)].filter((offset) => Number.isInteger(offset) && offset >= 0 && offset < list.length).sort((a, b) => a - b)
  if (moving.length === 0) return [...list]
  const target = Math.min(Math.max(destination, 0), list.length)
  const moved = moving.map((offset) => list[offset]!)
  const before = moving.filter((offset) => offset < target).length
  const taken = new Set(moving)
  const rest = list.filter((_, offset) => !taken.has(offset))
  rest.splice(target - before, 0, ...moved)
  return rest
}

export const moveItems = (collection: CustomCollection, offsets: readonly number[], destination: number): CustomCollection => ({ ...collection, items: moveOffsets(collection.items, offsets, destination) })

/** Whether the workout can move one place up (`-1`) or down (`1`). */
export function canMoveItem(collection: CustomCollection, id: string, offset: number): boolean {
  const index = collection.items.findIndex((item) => item.id === id)
  return index !== -1 && index + offset >= 0 && index + offset < collection.items.length
}

/** Moves the workout one place up (`-1`) or down (`1`), as dragging it past its neighbour would. Does nothing at either end. */
export function moveItem(collection: CustomCollection, id: string, offset: number): CustomCollection {
  if (!canMoveItem(collection, id, offset)) return collection
  const index = collection.items.findIndex((item) => item.id === id)
  return moveItems(collection, [index], offset < 0 ? index - 1 : index + 2)
}

/**
 * Saves the workouts as they are now into the items' copies. A collection does this each time it is saved.
 * An item whose source is gone keeps the copy it has, and an edited item keeps the rider's version.
 */
export function refreshSavedCopies(collection: CustomCollection, sources: CollectionSources): CustomCollection {
  return {
    ...collection,
    items: collection.items.map((item) => {
      if (item.isEdited) return item
      const current = plannedForSource(item.source, item.id, sources)
      return current === null ? item : { ...item, snapshot: current }
    }),
  }
}

// MARK: Reading

/** The items as the collection shows them: from the source while it exists, else the saved copy. An edited item is always the rider's edited copy. */
export function resolvedItems(collection: CustomCollection, sources: CollectionSources): ResolvedCollectionItem[] {
  return collection.items.map((item): ResolvedCollectionItem => {
    const current = plannedForSource(item.source, item.id, sources)
    if (item.isEdited) return { item, workout: item.snapshot, usesSavedCopy: false, isEdited: true, canRevert: current !== null, id: item.id }
    return { item, workout: current ?? item.snapshot, usesSavedCopy: current === null, isEdited: false, canRevert: false, id: item.id }
  })
}

/** Whether the item's workout can be edited here: any but an FTP test, which is the test itself. */
export function canEditItem(collection: CustomCollection, itemId: string): boolean {
  const item = collection.items.find((candidate) => candidate.id === itemId)
  return item !== undefined && item.source.kind !== 'test'
}

/**
 * Saves the rider's edit of one workout, for this collection only: the item keeps the edited version as its
 * own copy and is no longer read from its source, so the original is left as it is, and so are later changes
 * to it. The copy is a workout of its own on the Plan, with an id of its own; the item's place in the list and
 * its source (to revert to) stay. A save that changes neither the name nor the steps leaves the item as it is.
 * Throws `unknownItem`, `notEditable` for a test, or `invalidName`.
 */
export function editItem(collection: CustomCollection, itemId: string, name: string, steps: readonly Step[], sources: CollectionSources, options: { newId?: () => string } = {}): CustomCollection {
  const index = collection.items.findIndex((item) => item.id === itemId)
  if (index === -1) throw new CustomCollectionError('unknownItem')
  if (!canEditItem(collection, itemId)) throw new CustomCollectionError('notEditable')
  const item = collection.items[index]!
  const base = item.isEdited ? item.snapshot : (plannedForSource(item.source, item.id, sources) ?? item.snapshot)
  const trimmed = name.trim()
  if (trimmed === base.name && sameSteps(steps, base.workout.structure.steps)) return collection
  let edited: PlannedWorkout
  try {
    edited = plannedWorkout({
      source: 'mine',
      id: item.isEdited ? item.snapshot.id : (options.newId ?? newId)(),
      name: trimmed,
      focus: base.focus,
      detail: base.detail,
      workout: makeWorkout(steps, base.workout.structure.targetMode, base.workout.structure.tolerance),
    })
  } catch {
    throw new CustomCollectionError('invalidName')
  }
  return { ...collection, items: collection.items.map((candidate, at) => (at === index ? { ...candidate, snapshot: edited, isEdited: true } : candidate)) }
}

/** Puts an edited item back to its original: it is read from its source again, and the rider's version is dropped. Throws `unknownItem`, or `cannotRevert` when the item isn't edited or its original is gone. */
export function revertItem(collection: CustomCollection, itemId: string, sources: CollectionSources): CustomCollection {
  const index = collection.items.findIndex((item) => item.id === itemId)
  if (index === -1) throw new CustomCollectionError('unknownItem')
  const item = collection.items[index]!
  const original = item.isEdited ? plannedForSource(item.source, item.id, sources) : null
  if (original === null) throw new CustomCollectionError('cannotRevert')
  return { ...collection, items: collection.items.map((candidate, at) => (at === index ? { ...candidate, snapshot: original, isEdited: false } : candidate)) }
}

// MARK: Planning

/** The largest number of workouts a week of the Plan holds: one a day. */
export const weekdayCount = 7

const clampDays = (daysPerWeek: number): number => Math.min(Math.max(Math.trunc(daysPerWeek), 1), weekdayCount)

/** One item as a premade collection's slot, which is how the Plan, the scheduler and the collection page's rows take a workout: a test item is the test itself, in a slot of its own, and every other item is its workout with the id and source it has on the Plan. It carries the origin that ties the Plan entry made from it to this collection and item. */
export function collectionWorkoutFor(collection: CustomCollection, resolved: ResolvedCollectionItem, sources: CollectionSources): CollectionWorkout {
  const origin = { collectionId: collection.id, itemId: resolved.item.id }
  if (resolved.item.source.kind === 'test') return testSlot(resolved.item.source.test, resolved.item.id, origin, sources, resolved.workout)
  const planned = resolved.workout
  const workout: LibraryWorkout = { id: planned.id, name: planned.name, focus: planned.focus, detail: planned.detail, document: planned.workout, test: null, openEnded: false, curated: planned.source === 'library' }
  return { id: planned.id, name: planned.name, focus: planned.focus, detail: planned.detail, test: null, testName: null, isLongRide: false, workout, source: planned.source, origin }
}

/** A slot that is one of the built-in FTP tests, in a slot of its own so a Plan entry made from it can be told from the same test added from Curated or from another collection. */
function testSlot(test: FtpTestKind, slot: string, origin: { collectionId: string; itemId: string | null }, sources: CollectionSources, fallback?: PlannedWorkout): CollectionWorkout {
  const library = testWorkout(sources, test)
  const document: Workout = library?.document ?? fallback?.workout ?? makeWorkout([])
  const id = testIdInSlot(test, slot)
  const base = { id, name: testNames[test], focus: 'Tests', detail: library?.detail ?? fallback?.detail ?? '' }
  const workout: LibraryWorkout = { ...base, document, test, openEnded: library?.openEnded ?? test === 'ftpRamp', curated: true }
  return { ...base, test, testName: testNames[test], isLongRide: false, workout, source: 'library', origin }
}

const slotSeconds = (item: CollectionWorkout): number => (item.workout.openEnded ? 0 : safeDuration(item.workout))

function safeDuration(workout: LibraryWorkout): number {
  try {
    return durationOf(workout)
  } catch {
    return 0
  }
}

/**
 * The ordered list split into weeks of `daysPerWeek` workouts (1…7), the last week holding what is left. A
 * rider with no FTP opens week 1 with the Ramp Test, which counts as the first workout of the list, so no week
 * is longer than the days the rider picked. Every week is a build week and none has a long ride.
 */
export function asWorkoutCollection(collection: CustomCollection, daysPerWeek: number, hasFTP: boolean, sources: CollectionSources): WorkoutCollection {
  const size = clampDays(daysPerWeek)
  const startTest = testSlot('ramp', `${collection.id}.start`, { collectionId: collection.id, itemId: null }, sources)
  const workouts: CollectionWorkout[] = []
  if (!hasFTP) workouts.push(startTest)
  workouts.push(...resolvedItems(collection, sources).map((resolved) => collectionWorkoutFor(collection, resolved, sources)))
  const weeks: CollectionWeek[] = []
  for (let from = 0; from < workouts.length; from += size) weeks.push({ phase: 'build', workouts: workouts.slice(from, from + size) })
  const hours = weeks.map((week) => week.workouts.reduce((total, item) => total + slotSeconds(item), 0) / 3600)
  return {
    id: collection.id,
    name: collection.name,
    goals: collection.goal === null ? [] : [collection.goal],
    hoursMin: hours.length === 0 ? 0 : Math.min(...hours),
    hoursMax: hours.length === 0 ? 0 : Math.max(...hours),
    about: collection.about,
    basedOn: '',
    phaseFocus: {},
    startTest,
    weeks,
  }
}

/** How many weeks adding the collection with `daysPerWeek` training days fills. */
export function collectionWeekCount(collection: CustomCollection, daysPerWeek: number, hasFTP: boolean): number {
  const size = clampDays(daysPerWeek)
  const total = collection.items.length + (hasFTP ? 0 : 1)
  return Math.ceil(total / size)
}

/**
 * Every workout of a custom collection, week after week from `firstWeekStart`, on the rider's days. The number
 * of days picked is the number of workouts a week (at most as many as the collection has); the last week uses
 * the first of the days if it holds fewer. A rider with no FTP opens with the Ramp Test. Null unless the
 * collection holds a workout and the rider picked a day.
 */
export function customPlacements(
  collection: CustomCollection,
  hasFTP: boolean,
  firstWeekStart: PlanDay,
  weekdays: readonly number[],
  plan: Plan,
  sources: CollectionSources,
  deletedRides: ReadonlySet<string> = new Set(),
): CollectionPlacement[] | null {
  const total = collection.items.length + (hasFTP ? 0 : 1)
  const picked = [...new Set(weekdays)]
  if (collection.items.length === 0 || picked.length === 0 || !picked.every((day) => Number.isInteger(day) && day >= 1 && day <= weekdayCount)) return null
  const days = picked.sort((a, b) => a - b).slice(0, total)
  // The start test is already the list's first workout, so the premade rule that adds one for a rider with no FTP doesn't apply again.
  const scheduled = asWorkoutCollection(collection, days.length, hasFTP, sources)
  return collectionPlacements(scheduled, true, firstWeekStart, days, plan, deletedRides)
}

// MARK: In your plan

/**
 * The collection's workouts the Plan still holds to ride: live entries added from it that aren't ridden and
 * are dated `today` or later, earliest first. Found by their origin, so a workout the rider added from
 * anywhere else never counts, the same workout from Curated or a premade collection included.
 */
export function upcomingCustomEntries(collection: CustomCollection, plan: Plan, today: PlanDay, deletedRides: ReadonlySet<string> = new Set()): PlanEntry[] {
  return liveEntries(plan).filter((entry) => entry.origin?.collectionId === collection.id && entry.day >= today && (entry.rideId === null || deletedRides.has(entry.rideId)))
}

/**
 * The Plan entry that stands for each of the collection's items, by item id: the earliest of its upcoming
 * entries. An FTP test item never counts as in the Plan, so it always offers Ride and Add, as a premade
 * collection's test slot does; its entries still count in `upcomingCustomEntries`.
 */
export function customInPlan(collection: CustomCollection, plan: Plan, today: PlanDay, deletedRides: ReadonlySet<string> = new Set()): Map<string, PlanEntry> {
  const result = new Map<string, PlanEntry>()
  for (const entry of upcomingCustomEntries(collection, plan, today, deletedRides)) {
    const item = entry.origin?.itemId
    if (item == null || isTestId(entry.workout.id) || result.has(item)) continue
    result.set(item, entry)
  }
  return result
}

/**
 * Remove from Plan for a custom collection: takes off the entries that were added from it, by their origin, and
 * nothing else. A ridden or past entry stays, and so does a workout of the same kind the rider added from
 * anywhere else, the same workout from a premade collection included. Undo (`undoAddition`) puts them back.
 */
export function removeUpcomingCustom(collection: CustomCollection, plan: Plan, today: PlanDay, options: { deletedRides?: ReadonlySet<string>; at: string }): { plan: Plan; addition: PlanAddition } {
  const upcoming = upcomingCustomEntries(collection, plan, today, options.deletedRides ?? new Set<string>())
  let current: Plan = plan
  for (const entry of upcoming) current = removeEntry(current, entry.id, options.at)
  const days = upcoming.map((entry) => entry.day)
  return { plan: current, addition: { added: [], replaced: upcoming, firstDay: days.length === 0 ? null : days.reduce((first, day) => (day < first ? day : first)) } }
}

// MARK: The list of a rider's collections

/** One collection of the list, or undefined. */
export const findCollection = (collections: readonly CustomCollection[], id: string): CustomCollection | undefined => collections.find((collection) => collection.id === id)

/** Adds an empty collection at the end. Throws `invalidName`, `aboutTooLong` or `duplicateIDs`. */
export function createCollection(
  collections: readonly CustomCollection[],
  value: { name: string; about?: string | undefined; goal?: string | null | undefined; id?: string | undefined },
): { collections: CustomCollection[]; collection: CustomCollection } {
  const id = value.id ?? newId()
  if (collections.some((collection) => collection.id === id)) throw new CustomCollectionError('duplicateIDs')
  const collection = makeCollection({ id, name: value.name, about: value.about, goal: value.goal })
  return { collections: [...collections, collection], collection }
}

export function deleteCollection(collections: readonly CustomCollection[], id: string): CustomCollection[] {
  if (!collections.some((collection) => collection.id === id)) throw new CustomCollectionError('unknownCollection')
  return collections.filter((collection) => collection.id !== id)
}

/** Applies `change` to one collection; if it throws, the list is left as it was. */
export function editCollection(collections: readonly CustomCollection[], id: string, change: (collection: CustomCollection) => CustomCollection): CustomCollection[] {
  const index = collections.findIndex((collection) => collection.id === id)
  if (index === -1) throw new CustomCollectionError('unknownCollection')
  const edited = change(collections[index]!)
  return collections.map((collection, at) => (at === index ? edited : collection))
}

// MARK: The document the account stores

/** A planned workout as the account stores it (the layout `PlannedWorkout` has in the app). */
function plannedToJSON(planned: PlannedWorkout): Record<string, unknown> {
  return { source: planned.source, id: planned.id, name: planned.name, focus: planned.focus, detail: planned.detail, workout: workoutToJSON(planned.workout) }
}

function plannedFromJSON(value: unknown): PlannedWorkout | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  const { source, id, name, focus, detail } = record
  if ((source !== 'library' && source !== 'mine') || typeof id !== 'string' || typeof name !== 'string' || typeof focus !== 'string' || typeof detail !== 'string') return null
  try {
    return plannedWorkout({ source, id, name, focus, detail, workout: parseWorkout(record['workout']) })
  } catch {
    return null
  }
}

export function sourceToJSON(source: CollectionItemSource): Record<string, unknown> {
  switch (source.kind) {
    case 'mine':
    case 'curated':
      return { kind: source.kind, id: source.id }
    case 'catalog':
      return { kind: 'catalog', collection: source.collection, slot: source.slot }
    case 'test':
      return { kind: 'test', test: source.test }
  }
}

export function sourceFromJSON(value: unknown): CollectionItemSource | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  switch (record['kind']) {
    case 'mine':
    case 'curated':
      return typeof record['id'] === 'string' ? { kind: record['kind'], id: record['id'] } : null
    case 'catalog':
      return typeof record['collection'] === 'string' && typeof record['slot'] === 'string' ? catalogSource(record['collection'], record['slot']) : null
    case 'test':
      return record['test'] === 'ramp' || record['test'] === 'ftpRamp' || record['test'] === 'twentyMinute' ? testSource(record['test']) : null
    default:
      return null
  }
}

/** The collection's `document` column: its description and its items, with its own layout version inside. */
export function collectionDocument(collection: CustomCollection): Record<string, unknown> {
  return {
    schemaVersion: collectionDocumentVersion,
    about: collection.about,
    items: collection.items.map((item) => ({
      id: item.id,
      source: sourceToJSON(item.source),
      snapshot: plannedToJSON(item.snapshot),
      // Left out while false, so a collection that has no edited item reads as it always did.
      ...(item.isEdited ? { isEdited: true } : {}),
    })),
  }
}

/** The collection a row of the account holds, or null when this version can't keep it: a newer layout, or a name, items or goal it can't read. */
export function collectionFromRow(row: { id: string; name: string; goal: string | null; document: unknown; madeBy?: string | null }): CustomCollection | null {
  if (typeof row.document !== 'object' || row.document === null) return null
  const document = row.document as Record<string, unknown>
  const version = document['schemaVersion'] ?? 1
  if (typeof version !== 'number' || version > collectionDocumentVersion) return null
  const about = document['about'] ?? ''
  const list = document['items']
  if (typeof about !== 'string' || !Array.isArray(list)) return null
  const items: CollectionItem[] = []
  for (const raw of list as unknown[]) {
    if (typeof raw !== 'object' || raw === null) return null
    const record = raw as Record<string, unknown>
    const source = sourceFromJSON(record['source'])
    const snapshot = plannedFromJSON(record['snapshot'])
    if (typeof record['id'] !== 'string' || source === null || snapshot === null) return null
    items.push({ id: record['id'], source, snapshot, isEdited: record['isEdited'] === true })
  }
  try {
    const collection = makeCollection({ id: row.id, name: row.name, about, goal: row.goal, items })
    return row.madeBy === 'ai' ? { ...collection, madeBy: 'ai' } : collection
  } catch {
    return null
  }
}

/** Whether two collections hold the same thing, as sync compares a local and an incoming one. */
export function sameCollection(a: CustomCollection, b: CustomCollection): boolean {
  return a.id === b.id && a.name === b.name && a.goal === b.goal && JSON.stringify(collectionDocument(a)) === JSON.stringify(collectionDocument(b))
}

/**
 * The collection as a new one of its own, named by `conflictName`, for the edit that lost: new ids throughout,
 * so nothing in it shares an id with the cloud's version.
 */
export function forkedCopy(collection: CustomCollection, conflictName: (name: string) => string, ids: { collection: string; item: () => string } = { collection: newId(), item: newId }): CustomCollection {
  let named = conflictName(collection.name)
  if (lengthOf(named) > maximumNameLength) {
    // Shorten the collection's own name, not the "(conflict copy)" that says what this is.
    const extra = lengthOf(named) - lengthOf(collection.name)
    named = conflictName([...collection.name].slice(0, Math.max(1, maximumNameLength - extra)).join(''))
  }
  const items = collection.items.map((item) => ({ ...item, id: ids.item() }))
  try {
    return makeCollection({ id: ids.collection, name: named, about: collection.about, goal: collection.goal, items })
  } catch {
    return makeCollection({ id: ids.collection, name: 'Collection (conflict copy)', items })
  }
}
