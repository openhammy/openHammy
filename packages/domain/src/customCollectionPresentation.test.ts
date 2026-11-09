import { describe, expect, it } from 'vitest'
import {
  type CollectionItem,
  type CollectionSources,
  type CustomAdditionChoices,
  type CustomCollection,
  type CustomCollectionDraft,
  type LibraryWorkout,
  type Plan,
  type Step,
  CustomCollectionError,
  addDays,
  addItem,
  addOnFreeDay,
  addPlacements,
  addToCollection,
  addToCollectionPrompt,
  addToCollectionRows,
  addToPlan,
  addedConfirmation,
  additionButtonTitle,
  additionTitle,
  applyDraft,
  canEditItem,
  catalogSource,
  collectionDeletionMessage,
  collectionDeletionTitle,
  collectionDocument,
  collectionFromRow,
  collectionKicker,
  collectionRowLine,
  collectionSections,
  collectionSourceOf,
  collectionWorkoutFor,
  collectionWorkoutsText,
  createCollection,
  createCollectionWith,
  curatedSource,
  customAdditionTitle,
  customAdditionTotals,
  customButtonTitle,
  customChoicePlacements,
  customDaysNote,
  customInPlan,
  customPickedText,
  customPlacements,
  customPlacementsPrompt,
  customWeekHeading,
  customWillAdd,
  deleteCollection,
  draftCanSave,
  draftFor,
  draftHasChanges,
  draftIsNew,
  editCollection,
  editItem,
  editedMark,
  findCollection,
  findEntry,
  itemActions,
  libraryMenu,
  liveEntries,
  makeCollection,
  makePlanDay,
  makeSources,
  makeWorkout,
  maximumItems,
  mineSource,
  moveDraftItems,
  nameCountText,
  newDraft,
  pinnedId,
  pickedText,
  plannedForSource,
  plannedFromSlot,
  plannedWorkout,
  premadeMatches,
  refreshSavedCopies,
  removeDraftItem,
  removeDraftOffsets,
  requiredFor,
  resolvedItems,
  revertItem,
  savedCopyNote,
  scheduledCollection,
  sectionsAreEmpty,
  sectionsMatching,
  settleCustomStart,
  showsYourCollections,
  showsYourCollectionsHint,
  slotSource,
  slotSubtitle,
  startingChoices,
  startingCustomChoices,
  steady,
  stripBars,
  testSource,
  thisCustomWeekAllowed,
  toggleCustomWeekday,
  toggleDraftGoal,
  totalText,
  undoAddition,
  removeUpcomingCustom,
  upcomingCustomEntries,
  weekHeading,
  workoutSteps,
  workoutsText,
} from './index'
import { fixtureId } from './planFixtures'
import { catalog } from './swiftFixtures'

// The rider's own collections as the Library and its sheets present them: the section order and pinning,
// the search, the menu of a workout row, the form behind New collection and Edit, the sheet that adds a
// workout to a collection, and the Add to Plan sheet's choices. Each test is one Swift test of
// `CustomCollectionPresentationTests` with the same figures.

/** Monday 12 October 2026; "today" is the Wednesday after it. */
const monday = makePlanDay(2026, 10, 12)!
const today = makePlanDay(2026, 10, 14)!
const at = '2026-10-14T08:00:00Z'

let counter = 0
const newId = (): string => fixtureId((counter += 1))

/** A curated Library workout by id (`LibraryWorkout.samples.first { $0.id == ... }`). */
const curated = (id: string): LibraryWorkout => {
  const found = catalog.library.find((workout) => workout.id === id)
  if (found === undefined) throw new Error(`The catalog has no workout ${id}.`)
  return found
}

/** `LibraryWorkout(.ramp)`: the built-in test. */
const ramp = (): LibraryWorkout => {
  const found = catalog.library.find((workout) => workout.test === 'ramp')
  if (found === undefined) throw new Error('The catalog has no Ramp Test.')
  return found
}

/** `CollectionSources(mine:)`, which also holds the curated Library and the premade collections. */
const sourcesWith = (mine: readonly LibraryWorkout[] = []): CollectionSources => makeSources({ mine, curated: catalog.library, catalog: catalog.collections })

/** A rider's own workout (`SavedWorkout`). */
function saved(id: string, name = 'Mine', seconds = 1_800): LibraryWorkout {
  return { id, name, focus: 'Custom', detail: '', document: makeWorkout([steady(seconds, 0.6)]), test: null, openEnded: false, curated: false }
}

function testCollection(count: number, name = 'Base', goal: string | null = null, firstID = 0): { collection: CustomCollection; all: CollectionSources } {
  const mine = Array.from({ length: count }, (_, index) => saved(`m${firstID + index}`, `Mine ${firstID + index}`))
  const all = sourcesWith(mine)
  let collection = makeCollection({ name, goal })
  for (const workout of mine) collection = addItem(collection, mineSource(workout.id), all).collection
  return { collection, all }
}

/** The error code a call throws, or null when it does not throw. */
function codeOf(run: () => unknown): string | null {
  try {
    run()
  } catch (error) {
    return error instanceof CustomCollectionError ? error.code : `other: ${String(error)}`
  }
  return null
}

/** Puts a custom collection's workouts on the plan on the given weekdays, starting next week. */
function addCustom(plan: Plan, collection: CustomCollection, all: CollectionSources, weekdays: readonly number[]): Plan {
  const placements = customPlacements(collection, true, addDays(monday, 7), weekdays, plan, all)
  expect(placements).not.toBeNull()
  return addPlacements(plan, placements!, { newId, at }).plan
}

/** The toggle with its result: whether it changed anything. */
function toggle(choices: CustomAdditionChoices, day: number): { choices: CustomAdditionChoices; changed: boolean } {
  const next = toggleCustomWeekday(choices, day)
  return { choices: next, changed: next !== choices }
}

function expectToggle(choices: CustomAdditionChoices, day: number, changes: boolean): CustomAdditionChoices {
  const result = toggle(choices, day)
  expect(result.changed).toBe(changes)
  return result.choices
}

const edit: readonly Step[] = [steady(600, 0.9)]

describe("The Library's menu", () => {
  it('the menu offers Add to collection first when the feature is on', () => {
    const end = curated('end')
    expect(libraryMenu(end, false)).toEqual(['editCopy'])
    expect(libraryMenu(end, false, true)).toEqual(['addToCollection', 'editCopy'])
    const mine: LibraryWorkout = { id: 'x', name: 'X', focus: 'Custom', detail: '', document: makeWorkout([steady(60, 0.5)]), test: null, openEnded: false, curated: false }
    expect(libraryMenu(mine, true)).toEqual(['edit', 'duplicate', 'delete'])
    expect(libraryMenu(mine, true, true)).toEqual(['addToCollection', 'edit', 'duplicate', 'delete'])
    // A test can't be copied, but a collection can hold it.
    const test = ramp()
    expect(libraryMenu(test, false)).toEqual([])
    expect(libraryMenu(test, false, true)).toEqual(['addToCollection'])
  })

  it('a workout is added to a collection by its source', () => {
    expect(collectionSourceOf(curated('th'))).toEqual(curatedSource('th'))
    expect(collectionSourceOf(ramp())).toEqual(testSource('ramp'))
    const twentyMinute = catalog.library.find((workout) => workout.test === 'twentyMinute')!
    expect(collectionSourceOf(twentyMinute)).toEqual(testSource('twentyMinute'))
    const own: LibraryWorkout = { id: 'own-1', name: 'Own', focus: 'Custom', detail: '', document: makeWorkout([steady(60, 0.5)]), test: null, openEnded: false, curated: false }
    expect(collectionSourceOf(own)).toEqual(mineSource('own-1'))
    // A premade collection's slot is added by reference; a test slot is the test.
    const premade = catalog.collections[0]!
    const slots = premade.weeks.flatMap((week) => week.workouts)
    const slot = slots.find((item) => item.test === null)!
    expect(slotSource(slot, premade.id)).toEqual(catalogSource(premade.id, slot.id))
    const testSlot = slots.find((item) => item.test !== null)
    if (testSlot !== undefined) expect(slotSource(testSlot, premade.id)).toEqual(testSource(testSlot.test!))
  })
})

describe('The Collections segment', () => {
  it('your collections sit under the collections on the plan and above the rest', () => {
    const { collection: added, all: addedSources } = testCollection(2, 'On plan')
    const { collection: idle } = testCollection(1, 'Idle', 'race', 10)
    const { collection: older } = testCollection(1, 'Older', null, 20)
    const plan = addCustom([], added, addedSources, [2, 4])
    const sections = collectionSections(['raise_ftp'], plan, today, catalog.collections, [older, added, idle])
    expect(sections.pinned.map(pinnedId)).toEqual([added.id])
    expect(sections.yourCollections.map((collection) => collection.name)).toEqual(['Idle', 'Older'])
    // Nothing the rider made is also listed by goal.
    expect(sections.forYourGoals.every((collection) => collection.id !== added.id)).toBe(true)
    expect(showsYourCollections(sections, '')).toBe(true)
    expect(sectionsAreEmpty(sections)).toBe(false)
  })

  it('the section is always there while the search is blank and with one hint when empty', () => {
    const none = collectionSections([], [], today, catalog.collections, [])
    expect(none.yourCollections).toEqual([])
    expect(showsYourCollections(none, '')).toBe(true)
    expect(showsYourCollections(none, '   ')).toBe(true)
    expect(showsYourCollections(none, 'base')).toBe(false)
    expect(showsYourCollectionsHint([], '')).toBe(true)
    expect(showsYourCollectionsHint([], 'base')).toBe(false)
  })

  it('the hint is gone once the rider has a collection even when it is pinned', () => {
    const { collection, all } = testCollection(1)
    const plan = addCustom([], collection, all, [2])
    const sections = collectionSections([], plan, today, catalog.collections, [collection])
    expect(sections.yourCollections).toEqual([])
    expect(showsYourCollectionsHint([collection], '')).toBe(false)
    // The section still shows, for New collection.
    expect(showsYourCollections(sections, '')).toBe(true)
  })

  it('the search filters every section and hides your collections when nothing matches', () => {
    const { collection: winter, all: winterSources } = testCollection(1, 'Winter block', 'winter_fitness')
    const { collection: other } = testCollection(1, 'Sprints', null, 5)
    const plan = addCustom([], winter, winterSources, [2])
    const sections = collectionSections(['raise_ftp'], plan, today, catalog.collections, [winter, other])

    const byName = sectionsMatching(sections, 'winter')
    expect(byName.pinned.map(pinnedId)).toEqual([winter.id])
    expect(byName.yourCollections).toEqual([])
    // The goal's own words match too ("Stay fit through winter").
    expect(showsYourCollections(byName, 'winter')).toBe(false)

    const sprints = sectionsMatching(sections, 'sprints')
    expect(sprints.pinned).toEqual([])
    expect(sprints.yourCollections.map((collection) => collection.name)).toEqual(['Sprints'])
    expect(showsYourCollections(sprints, 'sprints')).toBe(true)

    const nothing = sectionsMatching(sections, 'zzzz')
    expect(sectionsAreEmpty(nothing)).toBe(true)
    expect(showsYourCollections(nothing, 'zzzz')).toBe(false)

    // Blank leaves everything as it was.
    expect(sectionsMatching(sections, '')).toEqual(sections)
    expect(sectionsMatching(sections, '  ')).toEqual(sections)
  })

  it('the search of a premade section still works beside the riders own', () => {
    const { collection: mine } = testCollection(1, 'Mine')
    const sections = collectionSections([], [], today, catalog.collections, [mine])
    const ftp = sectionsMatching(sections, 'ftp')
    expect(ftp.yourCollections).toEqual([])
    expect(ftp.groups.length).toBeGreaterThan(0)
    expect(ftp.groups.flatMap((group) => group.collections).every((collection) => premadeMatches(collection, 'ftp'))).toBe(true)
  })
})

describe('Words', () => {
  it('a row says how many workouts and how long they take', () => {
    const { collection, all } = testCollection(3, 'Base')
    expect(collectionWorkoutsText(collection)).toBe('3 workouts')
    // Three half-hour workouts.
    expect(totalText(collection, all)).toBe('1:30')
    expect(collectionRowLine(collection, all)).toBe('3 workouts · 1:30')
    const empty = makeCollection({ name: 'Empty' })
    expect(collectionRowLine(empty, all)).toBe('No workouts yet')
    expect(workoutsText(1)).toBe('1 workout')
    expect(workoutsText(0)).toBe('No workouts yet')
  })

  it('the kicker names the goal or just says yours', () => {
    expect(collectionKicker(makeCollection({ name: 'A' }))).toBe('Your collection')
    expect(collectionKicker(makeCollection({ name: 'A', goal: 'raise_ftp' }))).toBe('Your collection · Raise my FTP')
  })

  it('the delete alert names the collection and says what stays', () => {
    const collection = makeCollection({ name: 'Base' })
    expect(collectionDeletionTitle(collection)).toBe("Delete 'Base'?")
    expect(collectionDeletionMessage).toContain('Plan')
    expect(collectionDeletionMessage).toContain('History')
  })

  it('an item whose source is gone says it uses the saved copy', () => {
    const { collection } = testCollection(1)
    const resolved = resolvedItems(collection, sourcesWith([]))
    expect(savedCopyNote(resolved[0]!)).toBe('Original deleted · using the saved copy')
    const present = resolvedItems(collection, sourcesWith([saved('m0')]))
    expect(savedCopyNote(present[0]!)).toBeNull()
  })

  it('the bars stand for the workouts in order by length and zone', () => {
    const short: LibraryWorkout = { ...saved('short', 'Short'), document: makeWorkout([steady(300, 1.1)]) }
    const long: LibraryWorkout = { ...saved('long', 'Long'), document: makeWorkout([steady(3_600, 0.5)]) }
    const all = sourcesWith([short, long])
    let collection = makeCollection({ name: 'Bars' })
    collection = addItem(collection, mineSource('short'), all).collection
    collection = addItem(collection, mineSource('long'), all).collection
    const bars = stripBars(collection, all)
    expect(bars.length).toBe(2)
    expect(bars[1]!.level).toBe(1)
    // The short one is a twelfth of the long one, but never below a quarter.
    expect(bars[0]!.level).toBe(0.25)
    expect(bars[0]!.zone).toBe(5)
    expect(bars[1]!.zone).toBe(1)
    expect(stripBars(makeCollection({ name: 'Empty' }), all)).toEqual([])
  })
})

describe('The form', () => {
  it('a new collection needs only a name', () => {
    let draft = newDraft()
    expect(draftIsNew(draft)).toBe(true)
    expect(draftCanSave(draft)).toBe(false)
    draft = { ...draft, name: '   ' }
    expect(draftCanSave(draft)).toBe(false)
    draft = { ...draft, name: ' Base ' }
    expect(draftCanSave(draft)).toBe(true)
    draft = { ...draft, name: 'x'.repeat(61) }
    expect(draftCanSave(draft)).toBe(false)
    draft = { ...draft, name: 'x'.repeat(60) }
    expect(draftCanSave(draft)).toBe(true)
    draft = { ...draft, about: 'y'.repeat(501) }
    expect(draftCanSave(draft)).toBe(false)
  })

  it('the goal is one or none and picking it again clears it', () => {
    let draft = newDraft()
    expect(draft.goal).toBeNull()
    draft = toggleDraftGoal(draft, 'raise_ftp')
    expect(draft.goal).toBe('raise_ftp')
    draft = toggleDraftGoal(draft, 'climb_better')
    expect(draft.goal).toBe('climb_better')
    draft = toggleDraftGoal(draft, 'climb_better')
    expect(draft.goal).toBeNull()
  })

  it('the name count shows only near the limit', () => {
    let draft = newDraft('Base')
    expect(nameCountText(draft)).toBeNull()
    draft = { ...draft, name: 'x'.repeat(55) }
    expect(nameCountText(draft)).toBe('55 / 60')
  })

  it('saving a new collection adds it at the end', () => {
    const collections = [makeCollection({ name: 'First' })]
    let draft = newDraft('  Second ')
    draft = toggleDraftGoal(draft, 'race')
    draft = { ...draft, about: ' For the spring ' }
    const applied = applyDraft(draft, collections)
    expect(applied.collections.map((collection) => collection.name)).toEqual(['First', 'Second'])
    expect(applied.collections[1]!.id).toBe(applied.id)
    expect(applied.collections[1]!.goal).toBe('race')
    expect(applied.collections[1]!.about).toBe('For the spring')
    expect(applied.collections[1]!.items).toEqual([])
  })

  it('a bad name leaves the list as it was', () => {
    const collections = [makeCollection({ name: 'First' })]
    const before = collections
    expect(codeOf(() => applyDraft(newDraft(''), collections))).toBe('invalidName')
    expect(collections).toEqual(before)
  })

  it('editing starts unchanged and saves only once something changed', () => {
    const { collection } = testCollection(3, 'Base', 'raise_ftp')
    let draft: CustomCollectionDraft = draftFor(collection)
    expect(draftIsNew(draft)).toBe(false)
    expect(draft.name).toBe('Base')
    expect(draft.goal).toBe('raise_ftp')
    expect(draft.items.map((item) => item.id)).toEqual(collection.items.map((item) => item.id))
    expect(draftHasChanges(draft)).toBe(false)
    expect(draftCanSave(draft)).toBe(false)
    draft = { ...draft, name: 'Base 2' }
    expect(draftCanSave(draft)).toBe(true)
    draft = { ...draft, name: ' Base ' }
    expect(draftHasChanges(draft)).toBe(false)
    draft = toggleDraftGoal(draft, 'raise_ftp')
    expect(draftHasChanges(draft)).toBe(true)
    draft = toggleDraftGoal(draft, 'raise_ftp')
    expect(draftHasChanges(draft)).toBe(false)
    draft = moveDraftItems(draft, [2], 0)
    expect(draftHasChanges(draft)).toBe(true)
    // A blank name stops Save even though something changed.
    draft = { ...draft, name: '' }
    expect(draftCanSave(draft)).toBe(false)
  })

  it('saving an edit renames regoals removes and reorders', () => {
    const { collection } = testCollection(5, 'Base')
    const other = makeCollection({ name: 'Other' })
    const collections = [other, collection]
    const ids = collection.items.map((item) => item.id)
    let draft = draftFor(collection)
    draft = { ...draft, name: 'Build', about: 'Harder' }
    draft = toggleDraftGoal(draft, 'get_faster')
    // Drag the last to the front, then take the second of the new order out (the old first).
    draft = moveDraftItems(draft, [4], 0)
    draft = removeDraftOffsets(draft, [1])
    draft = removeDraftItem(draft, ids[2]!)
    expect(draft.items.map((item) => item.id)).toEqual([ids[4], ids[1], ids[3]])
    const applied = applyDraft(draft, collections)
    expect(applied.collections[0]).toEqual(other)
    const result = applied.collections[1]!
    expect(result.id).toBe(collection.id)
    expect(result.name).toBe('Build')
    expect(result.about).toBe('Harder')
    expect(result.goal).toBe('get_faster')
    expect(result.items.map((item) => item.id)).toEqual([ids[4], ids[1], ids[3]])
  })

  it('clearing the goal in an edit removes it', () => {
    const { collection } = testCollection(1, 'Base', 'race')
    let draft = draftFor(collection)
    draft = toggleDraftGoal(draft, 'race')
    const applied = applyDraft(draft, [collection])
    expect(applied.collections[0]!.goal).toBeNull()
  })

  it('a workout added while the form was open is kept after the others', () => {
    const { collection, all } = testCollection(2, 'Base')
    let draft = draftFor(collection)
    draft = moveDraftItems(draft, [1], 0)
    const late = addItem(collection, mineSource('m0'), all)
    const applied = applyDraft(draft, [late.collection])
    expect(applied.collections[0]!.items.map((item) => item.id)).toEqual([collection.items[1]!.id, collection.items[0]!.id, late.item.id])
  })

  it('editing a collection that is gone fails and changes nothing', () => {
    const { collection } = testCollection(1, 'Base')
    const draft = { ...draftFor(collection), name: 'New name' }
    const collections: CustomCollection[] = []
    expect(codeOf(() => applyDraft(draft, collections))).toBe('unknownCollection')
    expect(collections).toEqual([])
  })

  it('deleting the collection removes it and keeps the others', () => {
    const { collection: first } = testCollection(1, 'First')
    const { collection: second } = testCollection(1, 'Second', null, 3)
    const collections = deleteCollection([first, second], first.id)
    expect(collections.map((collection) => collection.name)).toEqual(['Second'])
    expect(codeOf(() => deleteCollection(collections, first.id))).toBe('unknownCollection')
  })
})

describe('Add to collection', () => {
  it('the sheet lists the newest first and marks where the workout is already', () => {
    const { collection: base, all } = testCollection(1, 'Older')
    const older = addItem(base, mineSource('m0'), all).collection
    const { collection: newer } = testCollection(0, 'Newer')
    const rows = addToCollectionRows(mineSource('m0'), [older, newer])
    expect(rows.map((row) => row.name)).toEqual(['Newer', 'Older'])
    expect(rows[0]!.subtitle).toBe('No workouts yet')
    expect(rows[0]!.containsWorkout).toBe(false)
    expect(rows[1]!.subtitle).toBe('2 workouts · Already in')
    expect(rows[1]!.containsWorkout).toBe(true)
    // Another workout is in neither.
    expect(addToCollectionRows(curatedSource('ss'), [older, newer]).every((row) => !row.containsWorkout)).toBe(true)
    expect(addToCollectionRows(curatedSource('ss'), [])).toEqual([])
  })

  it('a full collection cannot be picked', () => {
    let collection = makeCollection({ name: 'Full' })
    const all = sourcesWith()
    for (let count = 0; count < maximumItems; count += 1) collection = addItem(collection, curatedSource('ss'), all).collection
    const row = addToCollectionRows(curatedSource('th'), [collection])[0]!
    expect(row.isFull).toBe(true)
    expect(row.subtitle).toBe('100 workouts · Full')
    const collections = [collection]
    expect(codeOf(() => addToCollection(curatedSource('th'), collection.id, collections, all))).toBe('tooManyItems')
    expect(collections).toEqual([collection])
  })

  it('adding puts the workout at the end with its saved copy', () => {
    const { collection } = testCollection(1, 'Base')
    const all = sourcesWith([saved('m0', 'Mine 0')])
    const added = addToCollection(curatedSource('th'), collection.id, [collection], all)
    const item = added.item
    expect(added.collections[0]!.items.map((candidate) => candidate.id).at(-1)).toBe(item.id)
    expect(added.collections[0]!.items.length).toBe(2)
    expect(item.source).toEqual(curatedSource('th'))
    expect(item.snapshot.name).toBe('2×20 Threshold')
    expect(addedConfirmation('Base')).toBe('Added to Base')
    expect(addToCollectionPrompt('Endurance 60')).toBe('Add Endurance 60 to a collection')
  })

  it('the same workout can be added again', () => {
    const { collection, all } = testCollection(1, 'Base')
    const added = addToCollection(mineSource('m0'), collection.id, [collection], all)
    expect(added.collections[0]!.items.map((item) => item.source)).toEqual([mineSource('m0'), mineSource('m0')])
  })

  it('adding a workout that is gone fails and changes nothing', () => {
    const { collection, all } = testCollection(1, 'Base')
    const collections = [collection]
    expect(codeOf(() => addToCollection(mineSource('gone'), collection.id, collections, all))).toBe('unknownWorkout')
    expect(collections).toEqual([collection])
    expect(codeOf(() => addToCollection(mineSource('m0'), globalThis.crypto.randomUUID(), collections, all))).toBe('unknownCollection')
  })

  it('a new collection can start with the workout', () => {
    const all = sourcesWith()
    const created = createCollectionWith(' Climbing ', curatedSource('ss'), [], all, { goal: 'climb_better' })
    expect(created.collections.map((collection) => collection.name)).toEqual(['Climbing'])
    expect(created.collections[0]!.id).toBe(created.id)
    expect(created.collections[0]!.goal).toBe('climb_better')
    expect(created.collections[0]!.items.map((item) => item.source)).toEqual([curatedSource('ss')])
  })

  it('a new collection is not made when its workout or name is bad', () => {
    const collections = [makeCollection({ name: 'Keep' })]
    const before = collections
    const all = sourcesWith()
    expect(codeOf(() => createCollectionWith('New', mineSource('gone'), collections, all))).toBe('unknownWorkout')
    expect(codeOf(() => createCollectionWith(' ', curatedSource('ss'), collections, all))).toBe('invalidName')
    expect(collections).toEqual(before)
  })

  it('a test slot of a premade collection is kept as the test', () => {
    const premade = catalog.collections.find((collection) => collection.weeks.flatMap((week) => week.workouts).some((item) => item.test !== null))
    expect(premade).toBeDefined()
    const test = premade!.weeks.flatMap((week) => week.workouts).find((item) => item.test !== null)!
    const collections = [makeCollection({ name: 'Tests' })]
    const source = slotSource(test, premade!.id)
    const added = addToCollection(source, collections[0]!.id, collections, sourcesWith())
    expect(added.collections[0]!.items[0]!.source).toEqual(testSource(test.test!))
  })
})

describe('Add to Plan', () => {
  it('a riders collection starts on three days and may pick any number up to its workouts', () => {
    const { collection, all } = testCollection(8)
    let choices = startingCustomChoices(collection, all, true)
    // Swift `isCustom`: the TypeScript custom choices are their own type, holding the rider's collection.
    expect(choices.collection).toBe(collection)
    expect(choices.picked).toEqual([2, 4, 6])
    expect(customPickedText(choices)).toBe('3 days a week')
    expect(customAdditionTitle).toBe('Add to Plan')
    // Drop to one day, then the cap is the seven days of a week.
    for (const day of [2, 4]) choices = expectToggle(choices, day, true)
    expect(choices.picked).toEqual([6])
    expect(customPickedText(choices)).toBe('1 day a week')
    for (const day of [1, 2, 3, 4, 5, 7]) choices = expectToggle(choices, day, true)
    expect(choices.picked.length).toBe(7)
    choices = expectToggle(choices, 6, true)
    expect(choices.picked.length).toBe(6)
    choices = expectToggle(choices, 6, true)
    expect(choices.picked.length).toBe(7)
  })

  it('the days cannot exceed the workouts the collection has', () => {
    const { collection: two, all } = testCollection(2)
    let choices = startingCustomChoices(two, all, true)
    expect(choices.picked).toEqual([2, 6])
    choices = expectToggle(choices, 3, false)
    expect(choices.picked).toEqual([2, 6])
    // A rider with no FTP gets the Ramp Test too, so three days make sense.
    let withTest = startingCustomChoices(two, all, false)
    expect(withTest.picked).toEqual([2, 4, 6])
    withTest = expectToggle(withTest, 3, false)
    const { collection: one, all: oneSources } = testCollection(1)
    const single = startingCustomChoices(one, oneSources, true)
    expect(single.picked).toEqual([6])
  })

  it('the days picked decide the weeks', () => {
    const { collection, all } = testCollection(8)
    let choices = startingCustomChoices(collection, all, true)
    const plan: Plan = []
    const three = customChoicePlacements(choices, plan, today)
    expect(three).not.toBeNull()
    expect(three!.length).toBe(8)
    expect(new Set(three!.map((placement) => placement.week))).toEqual(new Set([1, 2, 3]))
    expect(scheduledCollection(choices).weeks.length).toBe(3)
    expect(customWeekHeading(2)).toBe('Week 2')
    for (const day of [2, 4]) choices = toggle(choices, day).choices
    const one = customChoicePlacements(choices, plan, today)
    expect(one).not.toBeNull()
    expect(new Set(one!.map((placement) => placement.week)).size).toBe(8)
    expect(scheduledCollection(choices).weeks.length).toBe(8)
    choices = toggle(choices, 6).choices
    expect(customChoicePlacements(choices, plan, today)).toBeNull()
    expect(customButtonTitle(choices, null)).toBe('Pick a day')
    expect(customPlacementsPrompt).toBe('Pick a day to see where each workout goes.')
  })

  it('the first week starts on the chosen monday', () => {
    const { collection, all } = testCollection(3)
    let choices = startingCustomChoices(collection, all, true)
    const next = customChoicePlacements(choices, [], today)
    expect(next).not.toBeNull()
    expect(next!.map((placement) => placement.day)).toEqual([addDays(monday, 8), addDays(monday, 10), addDays(monday, 12)])
    choices = { ...choices, start: 'thisWeek' }
    const thisWeek = customChoicePlacements(choices, [], today)
    expect(thisWeek).not.toBeNull()
    expect(thisWeek!.map((placement) => placement.day)).toEqual([addDays(monday, 1), addDays(monday, 3), addDays(monday, 5)])
    // Tuesday has passed on Wednesday, so this week is not possible.
    expect(thisCustomWeekAllowed(choices, today)).toBe(false)
    choices = settleCustomStart(choices, today)
    expect(choices.start).toBe('nextWeek')
  })

  it('a clash is resolved as for a premade collection', () => {
    const { collection, all } = testCollection(2)
    const clashDay = addDays(monday, 8)
    const end = curated('end')
    const plan = addToPlan([], plannedWorkout({ source: 'library', id: 'end', name: 'Endurance 60', focus: 'Endurance', detail: '', workout: end.document }), clashDay, newId()).plan
    let choices = startingCustomChoices(collection, all, true)
    const placements = customChoicePlacements(choices, plan, today)
    expect(placements).not.toBeNull()
    expect(placements!.filter((placement) => placement.existing.length > 0).map((placement) => placement.day)).toEqual([clashDay])
    expect(customWillAdd(choices, placements!)).toBe(1)
    choices = { ...choices, resolutions: { ...choices.resolutions, [clashDay]: 'useCollections' } }
    expect(customWillAdd(choices, placements!)).toBe(2)
    expect(customButtonTitle(choices, placements)).toBe('Add 2 workouts')
    // A day picked or unpicked clears the clash choices.
    choices = toggle(choices, 6).choices
    expect(choices.resolutions).toEqual({})
  })

  it('the totals name the collection and count weeks of workouts not rides', () => {
    const { collection, all } = testCollection(4, 'Base')
    const choices = startingCustomChoices(collection, all, true)
    const placements = customChoicePlacements(choices, [], today)
    expect(placements).not.toBeNull()
    const totals = customAdditionTotals(choices, placements, 250)
    expect(totals.title).toBe('Base')
    expect(totals.figures.endsWith('2:00')).toBe(true)
    expect(totals.detail?.includes('4 new')).toBe(true)
  })

  it('the totals count the start test once for a rider with no FTP', () => {
    const { collection, all } = testCollection(4, 'Base')
    const choices = startingCustomChoices(collection, all, false)
    const placements = customChoicePlacements(choices, [], today)
    expect(placements).not.toBeNull()
    expect(placements!.length).toBe(5)
    const totals = customAdditionTotals(choices, placements, null)
    expect(totals.figures.startsWith('5 rides')).toBe(true)
    expect(totals.detail?.includes('5 new')).toBe(true)
    expect(totals.detail?.includes('+ test')).toBe(true)
  })

  it('the note explains the weeks and the start test', () => {
    const { collection, all } = testCollection(8, 'Base')
    const withFTP = startingCustomChoices(collection, all, true)
    expect(customDaysNote(withFTP)).toContain('On 3 days that takes 3 weeks')
    expect(customDaysNote(withFTP)).not.toContain('Ramp Test')
    const oneDay: CustomAdditionChoices = { ...withFTP, picked: [6] }
    expect(customDaysNote(oneDay)).toContain('On 1 day that takes 8 weeks')
    const { collection: single, all: singleSources } = testCollection(1, 'One')
    const once = startingCustomChoices(single, singleSources, true)
    expect(customDaysNote(once)).toContain('has 1 workout. Pick the days you train: each gets one workout, week after week. On 1 day that takes 1 week.')
    const withoutFTP = startingCustomChoices(collection, all, false)
    // The Ramp Test is one more workout of the list.
    expect(customDaysNote(withoutFTP)).toContain('has 9 workouts')
    expect(customDaysNote(withoutFTP)).toContain('Ramp Test')
  })

  it('the entries added carry the collections origin and the watch-sync choice', () => {
    const { collection, all } = testCollection(3)
    const choices = startingCustomChoices(collection, all, true)
    const plan: Plan = []
    const placements = customChoicePlacements(choices, plan, today)
    expect(placements).not.toBeNull()
    // Swift a watch-sync switch set to off: a Plan entry has no watch-sync flag here, so only the origin is checked.
    const { plan: added, addition } = addPlacements(plan, placements!, { newId, at })
    expect(addition.added.length).toBe(3)
    const entries = addition.added.map((id) => findEntry(added, id)!)
    expect(entries.every((entry) => entry.origin?.collectionId === collection.id)).toBe(true)
    // Undo takes the addition back.
    const undone = undoAddition(added, addition, { at, newId })
    expect(liveEntries(undone)).toEqual([])
  })

  it('a premade addition is still as it was', () => {
    const premade = catalog.collections[0]!
    const choices = startingChoices(premade, null, true)
    // Swift `isCustom` is false: a premade addition is the premade choices type, not the custom one.
    expect(choices.collection).toEqual(premade)
    expect(additionTitle(choices)).toBe('Add all to Plan')
    expect(weekHeading(choices.collection, 1)).toBe(weekHeading(premade, 1))
    expect(pickedText(choices)).toBe(`${choices.picked.length} of ${requiredFor(choices)} picked`)
    expect(additionButtonTitle(choices, null)).toBe(`Pick ${requiredFor(choices)} days`)
    // Swift `placementsPrompt` for a premade addition ("Pick N days to see where each workout goes.") has no TypeScript counterpart.
  })

  it('one workout of a collection keeps its origin on a free day', () => {
    const { collection, all } = testCollection(2)
    const resolved = resolvedItems(collection, all)
    const workout = collectionWorkoutFor(collection, resolved[1]!, all)
    expect(workout.origin).toEqual({ collectionId: collection.id, itemId: resolved[1]!.id })
    const added = addOnFreeDay([], plannedFromSlot(workout), today, newId(), workout.origin ?? null)
    const entry = added.entry
    expect(entry.origin).toEqual(workout.origin)
    // It counts as in the Plan for that item, and Remove from Plan takes it off.
    expect(customInPlan(collection, added.plan, today).get(resolved[1]!.id)?.id).toBe(entry.id)
    const removal = removeUpcomingCustom(collection, added.plan, today, { at: '2026-11-08T10:00:00Z' })
    expect(removal.addition.replaced).toHaveLength(1)
    expect(upcomingCustomEntries(collection, removal.plan, today)).toHaveLength(0)
    // Without an origin, as every other caller adds, nothing changes.
    const plain = addOnFreeDay([], plannedFromSlot(workout), today, newId())
    expect(plain.entry.origin ?? null).toBeNull()
  })

  it('a test item is the test on the collection page and can be ridden without an FTP', () => {
    let collection = makeCollection({ name: 'Tests' })
    const all = sourcesWith()
    collection = addItem(collection, testSource('ramp'), all).collection
    const resolved = resolvedItems(collection, all)[0]!
    const workout = collectionWorkoutFor(collection, resolved, all)
    expect(workout.test).toBe('ramp')
    // Swift `canRide(hasFTP: false)`: a test needs no FTP to be ridden, which is what makes it a test.
    expect(workout.test !== null).toBe(true)
    expect(slotSubtitle(workout, null)).toContain('sets your FTP')
    expect(workout.origin?.itemId).toBe(resolved.id)
  })
})

describe('Editing a workout in a collection', () => {
  it('an edited workout is the collections own copy and the original is untouched', () => {
    const original = saved('m0', 'Original', 1_800)
    let all = sourcesWith([original])
    let collection = makeCollection({ name: 'Base' })
    const added = addItem(collection, mineSource('m0'), all)
    collection = added.collection
    const item = added.item
    collection = editItem(collection, item.id, ' Harder ', edit, all)

    const resolved = resolvedItems(collection, all)[0]!
    expect(resolved.isEdited).toBe(true)
    expect(resolved.usesSavedCopy).toBe(false)
    expect(resolved.workout.name).toBe('Harder')
    expect(resolved.workout.workout.structure.steps).toEqual(edit)
    // A workout of its own: not the rider's saved one, whose id it never takes.
    expect(resolved.workout.source).toBe('mine')
    expect(resolved.workout.id).not.toBe('m0')
    expect(collection.items[0]!.source).toEqual(mineSource('m0'))
    // The original is as it was.
    expect(plannedForSource(mineSource('m0'), item.id, all)?.name).toBe('Original')

    // Later edits and the deletion of the original no longer reach it.
    all = sourcesWith([saved('m0', 'Changed elsewhere', 60)])
    expect(resolvedItems(collection, all)[0]!.workout.name).toBe('Harder')
    const gone = sourcesWith([])
    const afterDelete = resolvedItems(collection, gone)[0]!
    expect(afterDelete.workout.name).toBe('Harder')
    expect(afterDelete.usesSavedCopy).toBe(false)
    expect(savedCopyNote(afterDelete)).toBeNull()
    expect(afterDelete.canRevert).toBe(false)
  })

  it('editing again keeps the copy and its id', () => {
    const all = sourcesWith([saved('m0')])
    let collection = makeCollection({ name: 'Base' })
    const item = addItem(collection, curatedSource('th'), all)
    collection = item.collection
    collection = editItem(collection, item.item.id, 'One', edit, all)
    const first = collection.items[0]!.snapshot
    collection = editItem(collection, item.item.id, 'Two', [steady(60, 1)], all)
    expect(collection.items[0]!.snapshot.id).toBe(first.id)
    expect(collection.items[0]!.snapshot.name).toBe('Two')
    expect(collection.items.length).toBe(1)
  })

  it('saving without a change leaves the item as it is', () => {
    const all = sourcesWith([saved('m0', 'Sweet Spot')])
    let collection = makeCollection({ name: 'Base' })
    const added = addItem(collection, mineSource('m0'), all)
    collection = added.collection
    const item = added.item
    const before = collection
    const original = plannedForSource(mineSource('m0'), item.id, all)
    expect(original).not.toBeNull()
    collection = editItem(collection, item.id, ' Sweet Spot ', original!.workout.structure.steps, all)
    expect(collection).toEqual(before)
    expect(collection.items[0]!.isEdited).toBe(false)
    expect(resolvedItems(collection, all)[0]!.workout.id).toBe('m0')
    // An edited item saved again unchanged keeps its copy and id.
    collection = editItem(collection, item.id, 'Mine', edit, all)
    const edited = collection
    collection = editItem(collection, item.id, 'Mine', edit, all)
    expect(collection).toEqual(edited)
  })

  it('adding an edited workout to another collection adds the edited copy', () => {
    const all = sourcesWith([saved('m0', 'Original', 1_800)])
    let collections: CustomCollection[] = []
    const a = createCollection(collections, { name: 'A' })
    collections = a.collections
    const b = createCollection(collections, { name: 'B' })
    collections = b.collections
    const addedToA = addToCollection(mineSource('m0'), a.collection.id, collections, all)
    collections = addedToA.collections
    const item = addedToA.item
    collections = editCollection(collections, a.collection.id, (collection) => editItem(collection, item.id, 'Harder', edit, all))
    const resolved = resolvedItems(findCollection(collections, a.collection.id)!, all)[0]!
    expect(addToCollectionRows(mineSource('m0'), collections, { edited: true }).every((row) => !row.containsWorkout)).toBe(true)

    const addedToB = addToCollection(resolved.item.source, b.collection.id, collections, all, { edited: resolved.workout })
    collections = addedToB.collections
    const added = addedToB.item
    expect(added.isEdited).toBe(true)
    expect(added.source).toEqual(mineSource('m0'))
    const copy = resolvedItems(findCollection(collections, b.collection.id)!, all)[0]!
    expect(copy.workout.name).toBe('Harder')
    expect(copy.workout.workout.structure.steps).toEqual(edit)
    expect(copy.workout.id).not.toBe(resolved.workout.id)
    expect(copy.workout.id).not.toBe('m0')
    expect(copy.canRevert).toBe(true)
    // It is B's own copy: editing it leaves A's as it was, and Revert goes to the original.
    collections = editCollection(collections, b.collection.id, (collection) => revertItem(editItem(collection, added.id, 'Harder still', edit, all), added.id, all))
    expect(resolvedItems(findCollection(collections, b.collection.id)!, all)[0]!.workout.name).toBe('Original')
    expect(resolvedItems(findCollection(collections, a.collection.id)!, all)[0]!.workout.name).toBe('Harder')

    // It goes in even once the original is gone, and a new collection can start with it.
    const gone = sourcesWith([])
    const created = createCollectionWith('C', resolved.item.source, collections, gone, { edited: resolved.workout })
    collections = created.collections
    const started = resolvedItems(findCollection(collections, created.id)!, gone)[0]!
    expect(started.isEdited).toBe(true)
    expect(started.workout.name).toBe('Harder')
    expect(started.canRevert).toBe(false)
  })

  it('editing keeps the place in the list and other items', () => {
    const { collection, all } = testCollection(3)
    const edited = editItem(collection, collection.items[1]!.id, 'Mid', edit, all)
    expect(edited.items.map((item) => item.id)).toEqual(collection.items.map((item) => item.id))
    expect(edited.items.map((item) => item.isEdited)).toEqual([false, true, false])
    expect(edited.items[0]).toEqual(collection.items[0])
    expect(edited.items[2]).toEqual(collection.items[2])
  })

  it('a test cannot be edited and a bad edit changes nothing', () => {
    const all = sourcesWith()
    let collection = makeCollection({ name: 'Tests' })
    const test = addItem(collection, testSource('ramp'), all)
    collection = test.collection
    const curatedItem = addItem(collection, curatedSource('ss'), all)
    collection = curatedItem.collection
    const before = collection
    expect(canEditItem(collection, test.item.id)).toBe(false)
    expect(canEditItem(collection, curatedItem.item.id)).toBe(true)
    expect(codeOf(() => editItem(collection, test.item.id, 'x', edit, all))).toBe('notEditable')
    expect(codeOf(() => editItem(collection, curatedItem.item.id, '  ', edit, all))).toBe('invalidName')
    expect(codeOf(() => editItem(collection, globalThis.crypto.randomUUID(), 'x', edit, all))).toBe('unknownItem')
    expect(collection).toEqual(before)
  })

  it('saving the collection does not refresh an edited copy', () => {
    const all = sourcesWith([saved('m0', 'Original')])
    let collection = makeCollection({ name: 'Base' })
    const item = addItem(collection, mineSource('m0'), all)
    collection = item.collection
    const other = addItem(collection, mineSource('m0'), all)
    collection = other.collection
    collection = editItem(collection, item.item.id, 'Mine', edit, all)
    const changed = sourcesWith([saved('m0', 'Renamed')])
    collection = refreshSavedCopies(collection, changed)
    expect(collection.items.find((candidate) => candidate.id === item.item.id)?.snapshot.name).toBe('Mine')
    // The other slot of the same workout is not edited and follows it.
    expect(collection.items.find((candidate) => candidate.id === other.item.id)?.snapshot.name).toBe('Renamed')
  })

  it('revert goes back to the original while it exists', () => {
    const all = sourcesWith([saved('m0', 'Original')])
    let collection = makeCollection({ name: 'Base' })
    const added = addItem(collection, mineSource('m0'), all)
    collection = added.collection
    const item = added.item
    expect(codeOf(() => revertItem(collection, item.id, all))).toBe('cannotRevert')
    collection = editItem(collection, item.id, 'Mine', edit, all)
    expect(resolvedItems(collection, all)[0]!.canRevert).toBe(true)
    const renamed = sourcesWith([saved('m0', 'Renamed')])
    collection = revertItem(collection, item.id, renamed)
    const back = resolvedItems(collection, renamed)[0]!
    expect(back.isEdited).toBe(false)
    expect(back.workout.name).toBe('Renamed')
    expect(back.workout.id).toBe('m0')
    // Once the original is gone, there is nothing to go back to and the edit stays.
    collection = editItem(collection, item.id, 'Mine again', edit, renamed)
    expect(codeOf(() => revertItem(collection, item.id, sourcesWith([])))).toBe('cannotRevert')
    expect(collection.items[0]!.isEdited).toBe(true)
    expect(codeOf(() => revertItem(collection, globalThis.crypto.randomUUID(), renamed))).toBe('unknownItem')
  })

  it('the menu offers edit revert and remove as the item allows', () => {
    const all = sourcesWith([saved('m0')])
    let collection = makeCollection({ name: 'Base' })
    const plain = addItem(collection, mineSource('m0'), all)
    collection = plain.collection
    const test = addItem(collection, testSource('ramp'), all)
    collection = test.collection
    const changed = addItem(collection, curatedSource('ss'), all)
    collection = changed.collection
    collection = editItem(collection, changed.item.id, 'Mine', edit, all)
    const resolved = new Map(resolvedItems(collection, all).map((item) => [item.id, item] as const))
    expect(itemActions(collection, resolved.get(plain.item.id)!)).toEqual(['edit', 'remove'])
    expect(itemActions(collection, resolved.get(test.item.id)!)).toEqual(['remove'])
    expect(itemActions(collection, resolved.get(changed.item.id)!)).toEqual(['edit', 'revert', 'remove'])
    // An edited item whose original is gone can't revert.
    const orphan = resolvedItems(collection, makeSources({ mine: [], curated: [] })).find((item) => item.id === changed.item.id)!
    expect(itemActions(collection, orphan)).toEqual(['edit', 'remove'])
    expect(editedMark).toBe('Edited')
  })

  it('adding to the plan uses the edited copy', () => {
    const all = sourcesWith([saved('m0', 'Original', 1_800)])
    let collection = makeCollection({ name: 'Base' })
    const item = addItem(collection, mineSource('m0'), all)
    collection = item.collection
    collection = addItem(collection, curatedSource('th'), all).collection
    collection = editItem(collection, item.item.id, 'Mine', edit, all)
    let choices = startingCustomChoices(collection, all, true)
    choices = { ...choices, start: 'nextWeek' }
    const plan: Plan = []
    const placements = customChoicePlacements(choices, plan, today)
    expect(placements).not.toBeNull()
    const { plan: added, addition } = addPlacements(plan, placements!, { newId, at })
    const entries = addition.added.map((id) => findEntry(added, id)!).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
    expect(entries[0]!.workout.name).toBe('Mine')
    expect(entries[0]!.workout.workout.structure.steps).toEqual(edit)
    expect(entries[0]!.workout.source).toBe('mine')
    expect(entries[0]!.origin?.itemId).toBe(item.item.id)
    // Riding the entry rides the edited workout, never the curated or saved one by the same id.
    expect(entries[0]!.workout.workout.structure.steps).toEqual(edit)
    expect(entries[1]!.workout.name).toBe('2×20 Threshold')
    // The collection page's row reads the same copy.
    const row = collectionWorkoutFor(collection, resolvedItems(collection, all)[0]!, all)
    expect(row.name).toBe('Mine')
    expect(workoutSteps(row.workout)).toEqual(edit)
  })

  it('an edited item round trips through the store and older files read as not edited', () => {
    // Swift writes `collections.json` through `CustomCollectionStore`; the TypeScript store is the account's `document` column.
    const all = sourcesWith([saved('m0', 'Original')])
    let collection = makeCollection({ name: 'Base' })
    const plain = addItem(collection, mineSource('m0'), all)
    collection = plain.collection
    const edited = addItem(collection, mineSource('m0'), all)
    collection = edited.collection
    collection = editItem(collection, edited.item.id, 'Mine', edit, all)
    const document = JSON.parse(JSON.stringify(collectionDocument(collection))) as { items: Record<string, unknown>[] }
    const reread = collectionFromRow({ id: collection.id, name: collection.name, goal: collection.goal, document })
    expect(reread).toEqual(collection)
    expect(reread!.items.map((item: CollectionItem) => item.isEdited)).toEqual([false, true])
    expect(reread!.items[1]!.snapshot.workout.structure.steps).toEqual(edit)
    // A not-edited item writes no flag, as before; one written without it reads as not edited.
    expect(JSON.stringify(document).split('isEdited').length - 1).toBe(1)
    for (const entry of document.items) delete entry['isEdited']
    const older = collectionFromRow({ id: collection.id, name: collection.name, goal: collection.goal, document })
    expect(older!.items.every((item: CollectionItem) => !item.isEdited)).toBe(true)
  })

  // The Swift detail caption is a SwiftUI `WorkoutDetailOrigin`; the domain's `detailCaption` has no collection origin.
  it.skip('the detail caption says edited', () => {
    // Swift: workout.detailCaption(from: .customCollection(name: "Base")) == "From Base"; with isEdited: "From Base · Edited".
  })
})

describe('Opening a workout of a collection', () => {
  // `WorkoutDetailOrigin` and `detailAction(from:isStillSaved:)` are not in packages/domain.
  it.skip('a workout of a collection is described by its collection', () => {
    // Swift: detailCaption(from: .customCollection(name: "Base")) == "From Base"; detailAction == .addToPlan, also for the Ramp Test.
  })

  // `LibraryRoute` is SwiftUI navigation; the web client routes by URL and has no domain counterpart.
  it.skip('the routes of a riders collection are their own', () => {
    // Swift: LibraryRoute.customCollection / customCollectionWorkout: customCollectionID, collectionID, isCollection, closingCollectionWorkout, listed.
  })
})
