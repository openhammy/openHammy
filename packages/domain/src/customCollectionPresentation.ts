// A rider's own collections in words and choices, as the Library, the collection page and the sheets that
// edit or fill a collection share them: a collection's row and page text, the bars that stand for its
// workouts, the form behind New collection and Edit, the sheet that adds a workout to a collection, and what
// the Library's search leaves of it. A port of `CustomCollectionPresentation.swift` and the custom parts of
// `CollectionSuggestions.swift`.

import { type WorkoutCollection, goalTitle } from './catalog'
import { type AddedCollection, addedToPlan, forYourGoals, riderGoalOrder, upcomingEntries } from './collectionPlanning'
import {
  type CollectionItem,
  type CollectionItemSource,
  type CollectionSources,
  type CustomCollection,
  type ResolvedCollectionItem,
  canEditItem,
  collectionWorkoutFor,
  createCollection,
  editCollection,
  maximumAboutLength,
  maximumItems,
  maximumNameLength,
  moveOffsets,
  removeItem,
  addItem,
  renameCollection,
  resolvedItems,
  sameSource,
  setCollectionAbout,
  setCollectionGoal,
  upcomingCustomEntries,
} from './customCollection'
import type { Plan, PlannedWorkout } from './plan'
import type { PlanDay } from './planDay'
import { zoneForRatio } from './powerZones'
import { type LibraryWorkout, chartSegments, durationOf } from './libraryWorkout'

const lengthOf = (text: string): number => [...text].length

// MARK: Words

/** "No workouts yet", "1 workout" or "6 workouts". */
export function workoutsText(count: number): string {
  switch (count) {
    case 0:
      return 'No workouts yet'
    case 1:
      return '1 workout'
    default:
      return `${count} workouts`
  }
}

export const collectionWorkoutsText = (collection: CustomCollection): string => workoutsText(collection.items.length)

/** The workouts' planned time added up, in seconds. An open-ended test has no planned length and adds nothing, as it doesn't to a premade week. */
export function totalSeconds(collection: CustomCollection, sources: CollectionSources): number {
  return resolvedItems(collection, sources).reduce((total, resolved) => {
    const slot = collectionWorkoutFor(collection, resolved, sources)
    if (slot.workout.openEnded) return total
    try {
      return total + durationOf(slot.workout)
    } catch {
      return total
    }
  }, 0)
}

/** "4:52": the time the workouts add up to. */
export function totalText(collection: CustomCollection, sources: CollectionSources): string {
  const minutes = Math.round(totalSeconds(collection, sources) / 60)
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
}

/** "6 workouts · 4:52", or "No workouts yet": a Library row's line. */
export function collectionRowLine(collection: CustomCollection, sources: CollectionSources): string {
  return collection.items.length === 0 ? collectionWorkoutsText(collection) : `${collectionWorkoutsText(collection)} · ${totalText(collection, sources)}`
}

/** "Your collection · Raise my FTP": the page's kicker. */
export function collectionKicker(collection: CustomCollection): string {
  const label = 'Your collection'
  return collection.goal === null ? label : `${label} · ${goalTitle[collection.goal] ?? collection.goal}`
}

/** "Delete 'Base'?", the alert's title. */
export const collectionDeletionTitle = (collection: CustomCollection): string => `Delete '${collection.name}'?`

/** What Delete does not touch. */
export const collectionDeletionMessage = "Workouts already on your Plan stay there. Rides you did stay in History. This can't be undone."

/** What a long press on a workout of a collection offers. */
export type CollectionItemAction = 'edit' | 'revert' | 'remove'

/** The menu of a workout row: Edit (not for an FTP test), Revert to original for an edited workout whose original still exists, and Remove. */
export function itemActions(collection: CustomCollection, resolved: ResolvedCollectionItem): CollectionItemAction[] {
  const actions: CollectionItemAction[] = []
  if (canEditItem(collection, resolved.id)) actions.push('edit')
  if (resolved.canRevert) actions.push('revert')
  actions.push('remove')
  return actions
}

/** The small mark on an edited workout. */
export const editedMark = 'Edited'

/** "Original deleted · using the saved copy" for an item whose source is gone; null otherwise. */
export const savedCopyNote = (resolved: ResolvedCollectionItem): string | null => (resolved.usesSavedCopy ? 'Original deleted · using the saved copy' : null)

// MARK: The bars

/** One workout as a bar: how long it is next to the longest, and the zone its average power falls in. */
export interface StripBar {
  /** 0.25…1. */
  readonly level: number
  /** 1…7, coloured as the zones are everywhere. */
  readonly zone: number
}

/** A bar for each workout, in order. A collection of one long workout among short ones keeps the short ones visible: no bar is lower than a quarter of the tallest. */
export function stripBars(collection: CustomCollection, sources: CollectionSources): StripBar[] {
  const measured = resolvedItems(collection, sources).map((resolved) => {
    const library: LibraryWorkout = collectionWorkoutFor(collection, resolved, sources).workout
    let segments: ReturnType<typeof chartSegments> = []
    try {
      segments = chartSegments(library, null)
    } catch {
      segments = []
    }
    const seconds = segments.reduce((total, segment) => total + segment.duration, 0)
    const work = segments.reduce((total, segment) => total + (segment.duration * (segment.startIntensity + segment.endIntensity)) / 2, 0)
    return { seconds: library.openEnded ? 1500 : seconds, ratio: seconds > 0 ? work / seconds : 0.5 }
  })
  const longest = measured.reduce((most, item) => Math.max(most, item.seconds), 0)
  return measured.map((item) => ({ level: longest > 0 ? Math.min(Math.max(item.seconds / longest, 0.25), 1) : 0.25, zone: zoneForRatio(item.ratio) }))
}

// MARK: The form behind New collection and Edit

/**
 * What the New collection and Edit sheets hold while the rider types: the name, the description and the one
 * goal, and for an existing collection the order of its workouts and which of them were taken out. Nothing is
 * stored until `applyDraft`.
 */
export interface CustomCollectionDraft {
  readonly name: string
  readonly about: string
  readonly goal: string | null
  /** The workouts in the order the rider arranged them, without the ones taken out. */
  readonly items: readonly CollectionItem[]
  /** The collection being edited; null for a new one. */
  readonly original: CustomCollection | null
}

/** A new collection. */
export const newDraft = (name = '', goal: string | null = null): CustomCollectionDraft => ({ name, about: '', goal, items: [], original: null })

/** An existing collection, as it is now. */
export const draftFor = (collection: CustomCollection): CustomCollectionDraft => ({ name: collection.name, about: collection.about, goal: collection.goal, items: collection.items, original: collection })

export const draftIsNew = (draft: CustomCollectionDraft): boolean => draft.original === null

/** The name is there and fits, and so does the description. */
export function draftIsValid(draft: CustomCollectionDraft): boolean {
  const name = draft.name.trim()
  return name !== '' && lengthOf(name) <= maximumNameLength && lengthOf(draft.about.trim()) <= maximumAboutLength
}

/** Whether Save would change anything. A new collection always counts. */
export function draftHasChanges(draft: CustomCollectionDraft): boolean {
  const original = draft.original
  if (original === null) return true
  return (
    draft.name.trim() !== original.name ||
    draft.about.trim() !== original.about ||
    draft.goal !== original.goal ||
    draft.items.map((item) => item.id).join('\n') !== original.items.map((item) => item.id).join('\n')
  )
}

export const draftCanSave = (draft: CustomCollectionDraft): boolean => draftIsValid(draft) && draftHasChanges(draft)

/** "12 / 60": how much of the name is used, shown once it is nearly full. */
export function nameCountText(draft: CustomCollectionDraft): string | null {
  const count = lengthOf(draft.name.trim())
  return count >= maximumNameLength - 10 ? `${count} / ${maximumNameLength}` : null
}

/** Picks `goal`, or clears it when it is the one picked already: a collection has one goal or none. */
export const toggleDraftGoal = (draft: CustomCollectionDraft, goal: string): CustomCollectionDraft => ({ ...draft, goal: draft.goal === goal ? null : goal })

/** Drag-to-move, as a list's `onMove` calls it. */
export const moveDraftItems = (draft: CustomCollectionDraft, offsets: readonly number[], destination: number): CustomCollectionDraft => ({ ...draft, items: moveOffsets(draft.items, offsets, destination) })

/** Takes the workouts at `offsets` out of the list. */
export function removeDraftOffsets(draft: CustomCollectionDraft, offsets: readonly number[]): CustomCollectionDraft {
  const gone = new Set(offsets)
  return { ...draft, items: draft.items.filter((_, offset) => !gone.has(offset)) }
}

export const removeDraftItem = (draft: CustomCollectionDraft, itemId: string): CustomCollectionDraft => ({ ...draft, items: draft.items.filter((item) => item.id !== itemId) })

/**
 * Saves the draft into `collections`: a new collection is added at the end, an existing one is renamed,
 * described, given its goal and has the workouts that were taken out removed and the rest put in the order
 * arranged. A workout added to the collection while the form was open is kept, after the others. Returns the
 * collection's id. Throws `invalidName`, `aboutTooLong` or `unknownCollection`, and then `collections` is as it was.
 */
export function applyDraft(draft: CustomCollectionDraft, collections: readonly CustomCollection[], newId?: () => string): { collections: CustomCollection[]; id: string } {
  const original = draft.original
  if (original === null) {
    const made = createCollection(collections, { name: draft.name, about: draft.about, goal: draft.goal, ...(newId === undefined ? {} : { id: newId() }) })
    return { collections: made.collections, id: made.collection.id }
  }
  const kept = new Set(draft.items.map((item) => item.id))
  const removed = original.items.filter((item) => !kept.has(item.id)).map((item) => item.id)
  const order = draft.items.map((item) => item.id)
  const next = editCollection(collections, original.id, (current) => {
    let collection = setCollectionAbout(renameCollection(current, draft.name), draft.about)
    collection = setCollectionGoal(collection, draft.goal)
    for (const id of removed) if (collection.items.some((item) => item.id === id)) collection = removeItem(collection, id)
    // Put the arranged items first, in order; anything added meanwhile follows.
    const arranged = order.flatMap((id) => collection.items.find((item) => item.id === id) ?? [])
    const rest = collection.items.filter((item) => !kept.has(item.id))
    return { ...collection, items: [...arranged, ...rest] }
  })
  return { collections: next, id: original.id }
}

// MARK: Add to collection

/** One collection in the sheet that adds a workout to a collection. */
export interface AddToCollectionRow {
  readonly id: string
  readonly name: string
  readonly goal: string | null
  /** "6 workouts", with " · Already in" when the workout is in the collection, or " · Full" when nothing more fits. */
  readonly subtitle: string
  readonly containsWorkout: boolean
  /** The collection holds as many workouts as it can; the row can't be picked. */
  readonly isFull: boolean
}

/**
 * The rider's collections as the sheet lists them, the newest first as the Library does, with the ones that
 * already hold `source` marked (never for an edited copy, which is a workout of its own). A workout can be
 * added again: the same workout may fill several places of a collection.
 */
export function addToCollectionRows(source: CollectionItemSource, collections: readonly CustomCollection[], options: { edited?: boolean } = {}): AddToCollectionRow[] {
  return [...collections].reverse().map((collection) => {
    const contains = options.edited !== true && collection.items.some((item) => sameSource(item.source, source) && !item.isEdited)
    const full = collection.items.length >= maximumItems
    let subtitle = collectionWorkoutsText(collection)
    if (full) subtitle += ' · Full'
    else if (contains) subtitle += ' · Already in'
    return { id: collection.id, name: collection.name, goal: collection.goal, subtitle, containsWorkout: contains, isFull: full }
  })
}

/** "Added to Base", what the sheet says once the workout is in. */
export const addedConfirmation = (collectionName: string): string => `Added to ${collectionName}`

/** The sheet's heading under the workout's name: "Add 3×12 Sweet Spot to a collection". */
export const addToCollectionPrompt = (workoutName: string): string => `Add ${workoutName} to a collection`

/**
 * Adds `source` to the collection `id` at the end; with `edited`, as that edited copy. Throws
 * `unknownCollection`, `tooManyItems`, `notEditable` or `unknownWorkout`; the list is as it was.
 */
export function addToCollection(
  source: CollectionItemSource,
  id: string,
  collections: readonly CustomCollection[],
  sources: CollectionSources,
  options: { edited?: PlannedWorkout; itemId?: string } = {},
): { collections: CustomCollection[]; item: CollectionItem } {
  let item: CollectionItem | undefined
  const next = editCollection(collections, id, (collection) => {
    const added = addItem(collection, source, sources, { ...(options.edited === undefined ? {} : { edited: options.edited }), ...(options.itemId === undefined ? {} : { id: options.itemId }) })
    item = added.item
    return added.collection
  })
  return { collections: next, item: item! }
}

/** Makes a new collection called `name` (with `goal`, if any) that starts with `source`. If the workout can't be added, no collection is made. Returns the new collection's id. Throws `invalidName`, `notEditable` or `unknownWorkout`. */
export function createCollectionWith(
  name: string,
  source: CollectionItemSource,
  collections: readonly CustomCollection[],
  sources: CollectionSources,
  options: { goal?: string | null; edited?: PlannedWorkout; id?: string } = {},
): { collections: CustomCollection[]; id: string } {
  const created = createCollection(collections, { name, goal: options.goal ?? null, ...(options.id === undefined ? {} : { id: options.id }) })
  const next = editCollection(created.collections, created.collection.id, (collection) => addItem(collection, source, sources, options.edited === undefined ? {} : { edited: options.edited }).collection)
  return { collections: next, id: created.collection.id }
}

// MARK: The Library's search

/** The search matches a custom collection's name, its goal and the focus of its workouts, ignoring case and diacritics; blank matches everything. With `sources` the workouts are read as they are now, else from the items' saved copies. */
export function customMatches(collection: CustomCollection, search: string, sources?: CollectionSources): boolean {
  const text = fold(search.trim())
  if (text === '') return true
  const workouts = sources === undefined ? collection.items.map((item) => item.snapshot) : resolvedItems(collection, sources).map((resolved) => resolved.workout)
  const haystack = [collection.name, ...(collection.goal === null ? [] : [goalTitle[collection.goal] ?? collection.goal]), ...[...new Set(workouts.map((workout) => workout.focus))].sort()]
  return haystack.some((candidate) => fold(candidate).includes(text))
}

/** The search matches a premade collection's name, the goals it serves and the focus of its workouts, ignoring case and diacritics; blank matches everything. */
export function premadeMatches(collection: WorkoutCollection, search: string): boolean {
  const text = fold(search.trim())
  if (text === '') return true
  const focuses = new Set(collection.weeks.flatMap((week) => week.workouts.map((item) => item.focus)))
  const haystack = [collection.name, ...collection.goals.map((goal) => goalTitle[goal] ?? goal), ...[...focuses].sort()]
  return haystack.some((candidate) => fold(candidate).includes(text))
}

const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

// MARK: The Library's Collections tab

/** A custom collection with workouts still to ride on the Plan, and how many. */
export interface AddedCustom {
  readonly collection: CustomCollection
  readonly upcoming: number
}

/** One collection pinned to "In your plan", premade or the rider's own. */
export type PinnedCollection = { readonly kind: 'premade'; readonly added: AddedCollection } | { readonly kind: 'custom'; readonly added: AddedCustom }

export const pinnedId = (pinned: PinnedCollection): string => pinned.added.collection.id

export interface CollectionGroup {
  readonly goal: string
  readonly collections: readonly WorkoutCollection[]
}

/**
 * What the Collections tab lists, top to bottom: the collections added to the Plan, then the rider's own, then
 * those for the rider's goals, then the rest by goal. A collection appears once: an added one only at the top,
 * and the lists below are made from the collections that are left.
 */
export interface CollectionSections {
  /** The premade collections added to the Plan. */
  readonly inYourPlan: readonly AddedCollection[]
  /** The premade and the rider's own collections added to the Plan in one list, the one that comes up soonest first (a premade collection before a custom one on the same day): what the pinned section shows. */
  readonly pinned: readonly PinnedCollection[]
  /** The rider's own collections that aren't added to the Plan, the newest first, whatever their goal (or none): the "Your collections" section. */
  readonly yourCollections: readonly CustomCollection[]
  readonly forYourGoals: readonly WorkoutCollection[]
  readonly groups: readonly CollectionGroup[]
}

/** The collections grouped under the first goal each serves, groups in onboarding order and collections in catalog order. `excluding` leaves out ones already listed above. */
export function collectionGroups(catalog: readonly WorkoutCollection[], excluding: ReadonlySet<string> = new Set()): CollectionGroup[] {
  return riderGoalOrder.flatMap((goal) => {
    const members = catalog.filter((collection) => collection.goals[0] === goal && !excluding.has(collection.id))
    return members.length === 0 ? [] : [{ goal, collections: members }]
  })
}

export function collectionSections(
  goals: ReadonlySet<string> | readonly string[],
  plan: Plan,
  today: PlanDay,
  catalog: readonly WorkoutCollection[],
  custom: readonly CustomCollection[] = [],
  deletedRides: ReadonlySet<string> = new Set(),
): CollectionSections {
  const added = addedToPlan(catalog, plan, today, deletedRides)
  const pinnedPremade = new Set(added.map((item) => item.collection.id))
  const rest = catalog.filter((collection) => !pinnedPremade.has(collection.id))
  const forYou = forYourGoals(goals, rest)

  const customAdded = custom.flatMap((collection, order) => {
    const upcoming = upcomingCustomEntries(collection, plan, today, deletedRides)
    const first = upcoming[0]
    return first === undefined ? [] : [{ order, soonest: first.day, added: { collection, upcoming: upcoming.length } }]
  })
  const customPinned = new Set(customAdded.map((item) => item.added.collection.id))
  const merged: { soonest: PlanDay; order: number; pinned: PinnedCollection }[] = []
  for (const entry of added) {
    const index = catalog.findIndex((collection) => collection.id === entry.collection.id)
    const soonest = upcomingEntries(entry.collection, plan, today, deletedRides)[0]?.day
    if (index !== -1 && soonest !== undefined) merged.push({ soonest, order: index, pinned: { kind: 'premade', added: entry } })
  }
  for (const item of customAdded) merged.push({ soonest: item.soonest, order: catalog.length + item.order, pinned: { kind: 'custom', added: item.added } })
  merged.sort((a, b) => (a.soonest < b.soonest ? -1 : a.soonest > b.soonest ? 1 : a.order - b.order))
  return {
    inYourPlan: added,
    pinned: merged.map((item) => item.pinned),
    yourCollections: custom.filter((collection) => !customPinned.has(collection.id)).reverse(),
    forYourGoals: forYou,
    groups: collectionGroups(rest, new Set(forYou.map((collection) => collection.id))),
  }
}

/** What the search leaves: the collections whose name, goal or workouts it matches, in the order they had. Blank leaves everything. */
export function sectionsMatching(sections: CollectionSections, search: string, sources?: CollectionSources): CollectionSections {
  return {
    inYourPlan: sections.inYourPlan.filter((item) => premadeMatches(item.collection, search)),
    pinned: sections.pinned.filter((item) => (item.kind === 'premade' ? premadeMatches(item.added.collection, search) : customMatches(item.added.collection, search, sources))),
    yourCollections: sections.yourCollections.filter((collection) => customMatches(collection, search, sources)),
    forYourGoals: sections.forYourGoals.filter((collection) => premadeMatches(collection, search)),
    groups: sections.groups.map((group) => ({ goal: group.goal, collections: group.collections.filter((collection) => premadeMatches(collection, search)) })).filter((group) => group.collections.length > 0),
  }
}

/** Nothing is listed at all. */
export const sectionsAreEmpty = (sections: CollectionSections): boolean =>
  sections.pinned.length === 0 && sections.yourCollections.length === 0 && sections.forYourGoals.length === 0 && sections.groups.length === 0

/** Whether "Your collections" is drawn: always while the search is blank, since it carries New collection and the hint for a rider with none, and while searching only if one matched. */
export const showsYourCollections = (sections: CollectionSections, search: string): boolean => search.trim() === '' || sections.yourCollections.length > 0

/** The hint under "Your collections" for a rider who has no collection at all and isn't searching (`all` is every collection the rider has, pinned ones included). */
export const showsYourCollectionsHint = (all: readonly CustomCollection[], search: string): boolean => all.length === 0 && search.trim() === ''

/** The wording of the "Your collections" section. */
export const yourCollectionsText = {
  heading: 'Your collections',
  newCollection: 'New collection',
  hint: 'Put workouts together for a goal. Add any workout with Add to collection, then add the whole collection to your Plan.',
} as const
