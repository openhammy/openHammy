// A rider's plan: workouts put on calendar days, one profile each. A port of `Plan.swift`: an entry
// holds a copy of the workout as it was planned, so a plan keeps working when the rider later
// deletes or changes their own workout, and its state (Done, Missed, Today, upcoming) is worked out
// from the date and the ride linked to it, never stored. A removed entry is a tombstone, kept so the
// removal reaches every device.
//
// The functions here work on a plain list of entries and return a new one. They are the same rules
// the iPhone applies to its `plan.json`; the web then sends each changed entry through
// `push_plan_entry` (see `plan/planStore.ts`).

import { type PlanDay, addDays, daysBetween, weekStartOf } from './planDay'
import { type Workout, workoutToJSON } from './workout'

export type PlanErrorCode = 'unknownEntry' | 'removedEntry' | 'invalidWorkout' | 'riddenEntry' | 'dayTaken' | 'ownedByIntervals'

export class PlanError extends Error {
  readonly code: PlanErrorCode

  constructor(code: PlanErrorCode) {
    super(code)
    this.name = 'PlanError'
    this.code = code
  }
}

/** Where a planned workout came from: the curated library that ships with the app, or one of the rider's own workouts. */
export type PlannedSource = 'library' | 'mine'

export const maximumPlannedIdLength = 200

/** The workout a plan entry stands for: where it came from, plus a copy of it as it was when it was planned. */
export interface PlannedWorkout {
  readonly source: PlannedSource
  /** The curated workout's id, or the rider's own workout's id. */
  readonly id: string
  readonly name: string
  readonly focus: string
  readonly detail: string
  readonly workout: Workout
}

/** Throws `invalidWorkout` for an id or name the plan refuses (`PlannedWorkout.init`). */
export function plannedWorkout(value: PlannedWorkout): PlannedWorkout {
  if (value.id === '' || [...value.id].length > maximumPlannedIdLength || value.name.trim() === '') throw new PlanError('invalidWorkout')
  return value
}

/** Identifies this exact version of the workout, so two copies can be told apart (the Swift side compares a hash of the same data). */
export function plannedKey(workout: PlannedWorkout): string {
  return JSON.stringify([workout.source, workout.id, workout.name, workout.focus, workout.detail, workoutToJSON(workout.workout)])
}

/**
 * Which custom collection an entry was added from, and which of its items. "In your plan" and Remove
 * from Plan for a custom collection read it, because a custom collection's workouts carry no slot ids of
 * their own to match.
 */
export interface PlanOrigin {
  readonly collectionId: string
  /** The item of the collection; null for the Ramp Test that opens a collection for a rider with no FTP, which belongs to the collection but to none of its items. */
  readonly itemId: string | null
}

export const sameOrigin = (a: PlanOrigin | null | undefined, b: PlanOrigin | null | undefined): boolean =>
  (a ?? null) === (b ?? null) || (a != null && b != null && a.collectionId === b.collectionId && a.itemId === b.itemId)

/** One workout on one day of a rider's plan. */
export interface PlanEntry {
  readonly id: string
  readonly day: PlanDay
  readonly workout: PlannedWorkout
  /** The saved ride that rode this entry. */
  readonly rideId: string | null
  /** When the rider removed the entry. A removed entry is kept (and synced) but never shown. */
  readonly deletedAt: string | null
  /** The custom collection and item it was added from; absent for every other entry. */
  readonly origin?: PlanOrigin | null
  /** 'ai' for an entry an AI app created through the AI connection, 'intervals' for one read from the rider's intervals.icu calendar; the screens label it. Absent for every other. */
  readonly madeBy?: 'ai' | 'intervals'
}

export type Plan = readonly PlanEntry[]

export const isDeleted = (entry: PlanEntry): boolean => entry.deletedAt !== null

export type EntryStatus =
  | { readonly kind: 'done'; readonly rideId: string }
  | { readonly kind: 'missed' }
  | { readonly kind: 'today' }
  | { readonly kind: 'upcoming' }

/** Whether the entry has a ride that still exists. A ride the rider deleted no longer counts. */
export function isRidden(entry: PlanEntry, deletedRides: ReadonlySet<string>): boolean {
  return entry.rideId !== null && !deletedRides.has(entry.rideId)
}

/** The entry's state on `today` (the rider's current day). */
export function statusOf(entry: PlanEntry, today: PlanDay, deletedRides: ReadonlySet<string> = new Set()): EntryStatus {
  if (entry.rideId !== null && !deletedRides.has(entry.rideId)) return { kind: 'done', rideId: entry.rideId }
  if (entry.day < today) return { kind: 'missed' }
  return entry.day === today ? { kind: 'today' } : { kind: 'upcoming' }
}

export const isDone = (status: EntryStatus): boolean => status.kind === 'done'

export function newEntry(id: string, day: PlanDay, workout: PlannedWorkout, origin: PlanOrigin | null = null): PlanEntry {
  return origin === null ? { id, day, workout, rideId: null, deletedAt: null } : { id, day, workout, rideId: null, deletedAt: null, origin }
}

// MARK: Reading a plan

/** The entries the rider sees, by day (same-day entries in the order they were added). */
export function liveEntries(plan: Plan): PlanEntry[] {
  return plan
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => !isDeleted(entry))
    .sort((a, b) => (a.entry.day < b.entry.day ? -1 : a.entry.day > b.entry.day ? 1 : a.index - b.index))
    .map(({ entry }) => entry)
}

export function findEntry(plan: Plan, id: string): PlanEntry | undefined {
  return plan.find((entry) => entry.id === id)
}

/** The live entries of the week (Monday to Sunday) that holds `day`. */
export function weekEntries(plan: Plan, day: PlanDay): PlanEntry[] {
  const start = weekStartOf(day)
  const end = addDays(start, 7)
  return liveEntries(plan).filter((entry) => entry.day >= start && entry.day < end)
}

/** The live entries on `day`. */
export const entriesOn = (plan: Plan, day: PlanDay): PlanEntry[] => liveEntries(plan).filter((entry) => entry.day === day)

/** Nothing is planned on `day`. */
export const isFree = (plan: Plan, day: PlanDay): boolean => entriesOn(plan, day).length === 0

/** The first day from `today` on, within a year, with nothing planned. */
export function firstFreeDay(plan: Plan, today: PlanDay): PlanDay | null {
  const taken = new Set(liveEntries(plan).map((entry) => entry.day))
  for (let offset = 0; offset < 366; offset += 1) {
    const day = addDays(today, offset)
    if (!taken.has(day)) return day
  }
  return null
}

/** The first entry after `today` that is still to ride, no more than `within` days ahead: what Today names as "Tomorrow" (or the day it falls on). */
export function nextEntry(plan: Plan, today: PlanDay, deletedRides: ReadonlySet<string> = new Set(), within = 7): PlanEntry | undefined {
  const last = addDays(today, within)
  return liveEntries(plan).find((entry) => entry.day > today && entry.day <= last && statusOf(entry, today, deletedRides).kind === 'upcoming')
}

// MARK: Editing

function replaceAt(plan: Plan, id: string, edit: (entry: PlanEntry) => PlanEntry): PlanEntry[] {
  const index = plan.findIndex((entry) => entry.id === id)
  const entry = plan[index]
  if (entry === undefined) throw new PlanError('unknownEntry')
  if (isDeleted(entry)) throw new PlanError('removedEntry')
  return plan.map((item, at) => (at === index ? edit(item) : item))
}

/** Puts a workout on a day. */
export function addToPlan(plan: Plan, workout: PlannedWorkout, day: PlanDay, id: string, origin: PlanOrigin | null = null): { plan: Plan; entry: PlanEntry } {
  const entry = newEntry(id, day, workout, origin)
  return { plan: [...plan, entry], entry }
}

/** Moves an entry to another day; a ridden entry keeps its ride. */
export function moveEntry(plan: Plan, id: string, day: PlanDay): Plan {
  if (findEntry(plan, id)?.madeBy === 'intervals') throw new PlanError('ownedByIntervals')
  return replaceAt(plan, id, (entry) => ({ ...entry, day }))
}

/** What dropping an entry on a day did. */
export type DropResult =
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'moved' }
  | { readonly kind: 'swapped'; readonly with: string }

/**
 * Drops an entry on `day`, as dragging it on the Plan page does. The day's first workout still to ride
 * (not Done) swaps places with it; a rest day, or a day whose workouts are all Done, just takes it. A
 * ridden entry can't be dragged: it stays on the day it was ridden for.
 */
export function dropEntry(plan: Plan, id: string, day: PlanDay, deletedRides: ReadonlySet<string> = new Set()): { plan: Plan; result: DropResult } {
  const entry = findEntry(plan, id)
  if (entry === undefined) throw new PlanError('unknownEntry')
  if (isDeleted(entry)) throw new PlanError('removedEntry')
  if (isRidden(entry, deletedRides)) throw new PlanError('riddenEntry')
  if (entry.madeBy === 'intervals') throw new PlanError('ownedByIntervals')
  if (day === entry.day) return { plan, result: { kind: 'unchanged' } }
  const other = liveEntries(plan).find((item) => item.day === day && item.id !== id && !isRidden(item, deletedRides) && item.madeBy !== 'intervals')
  const moved = moveEntry(plan, id, day)
  if (other === undefined) return { plan: moved, result: { kind: 'moved' } }
  return { plan: moveEntry(moved, other.id, entry.day), result: { kind: 'swapped', with: other.id } }
}

/** Puts a removed entry back, for Undo: a new entry with the same day, workout and ride, so a Done entry is Done again. The removal itself stays. */
export function reinstateEntry(plan: Plan, removed: PlanEntry, id: string): { plan: Plan; entry: PlanEntry } {
  const entry: PlanEntry = { id, day: removed.day, workout: removed.workout, rideId: removed.rideId, deletedAt: null, ...(removed.origin == null ? {} : { origin: removed.origin }) }
  return { plan: [...plan, entry], entry }
}

/** Swaps the workout an entry stands for. The entry is no longer the custom collection's item it came from, so it loses its origin. */
export function replaceWorkout(plan: Plan, id: string, workout: PlannedWorkout): Plan {
  return replaceAt(plan, id, ({ origin: _origin, ...entry }) => ({ ...entry, workout }))
}

/** Removes an entry (Delete). Its ride, if any, stays in History. Removing a removed entry does nothing. */
export function removeEntry(plan: Plan, id: string, when: string): Plan {
  const index = plan.findIndex((entry) => entry.id === id)
  if (index === -1) throw new PlanError('unknownEntry')
  if (plan[index]!.madeBy === 'intervals') throw new PlanError('ownedByIntervals')
  return plan.map((entry, position) => (position === index && entry.deletedAt === null ? { ...entry, deletedAt: when } : entry))
}

/**
 * Copy last week: puts every entry of the week starting at `source`'s Monday on the same weekday of the
 * week starting at `target`'s Monday, as new entries that are not ridden yet. Copies only into an empty
 * week, so doing it twice adds nothing.
 */
export function copyWeek(plan: Plan, source: PlanDay, target: PlanDay, newId: () => string): { plan: Plan; copies: PlanEntry[] } {
  const offset = daysBetween(weekStartOf(source), weekStartOf(target))
  if (offset === 0 || weekEntries(plan, target).length > 0) return { plan, copies: [] }
  const copies = weekEntries(plan, source).map((entry) => newEntry(newId(), addDays(entry.day, offset), entry.workout, entry.origin ?? null))
  return { plan: [...plan, ...copies], copies }
}

/** Copies the week before `week`'s into it. */
export function copyLastWeek(plan: Plan, week: PlanDay, newId: () => string): { plan: Plan; copies: PlanEntry[] } {
  return copyWeek(plan, addDays(weekStartOf(week), -7), week, newId)
}

/** Whether Copy last week has anything to copy into the week starting on `monday`. */
export function canCopyLastWeek(plan: Plan, monday: PlanDay): boolean {
  return copyLastWeek(plan, monday, () => 'preview').copies.length > 0
}

/** Puts a workout on a day with nothing planned (one workout a day, for a collection's workout). Throws `dayTaken` otherwise. */
export function addOnFreeDay(plan: Plan, workout: PlannedWorkout, day: PlanDay, id: string, origin: PlanOrigin | null = null): { plan: Plan; entry: PlanEntry } {
  if (!isFree(plan, day)) throw new PlanError('dayTaken')
  return addToPlan(plan, workout, day, id, origin)
}

// MARK: Joining two devices' versions

/** What sync compares to tell whether an entry changed since the device and the cloud last agreed on it. */
export interface Fingerprint {
  readonly day: PlanDay
  readonly workout: string
  readonly rideId: string | null
  readonly deleted: boolean
  /** The collection the entry came from: an entry with an origin the account hasn't been told of yet differs from what was agreed, so the next sync sends it. */
  readonly origin: PlanOrigin | null
}

export function fingerprintOf(entry: PlanEntry): Fingerprint {
  return { day: entry.day, workout: plannedKey(entry.workout), rideId: entry.rideId, deleted: isDeleted(entry), origin: entry.origin ?? null }
}

export function sameFingerprint(a: Fingerprint, b: Fingerprint): boolean {
  return a.day === b.day && a.workout === b.workout && a.rideId === b.rideId && a.deleted === b.deleted && sameOrigin(a.origin, b.origin)
}

/**
 * Joins this device's version of an entry with the cloud's, both changed since `base` (the version they
 * last agreed on; null when they never did, and then everything set here counts as changed here):
 *
 * - Removed on either side: removed. Nothing brings a removed entry back.
 * - Day, workout: the side that changed it; changed on both, this device's (the later writer).
 * - Ride: the side that linked one; linked on both, the cloud's, so an entry is linked to the ride that
 *   reached the account first and never swaps rides back and forth.
 */
export function mergeEntries(base: Fingerprint | null, local: PlanEntry, remote: PlanEntry): PlanEntry {
  const joined = joinEntries(base, local, remote)
  // A version without an origin is an app that doesn't know them: this device's stays with the same workout.
  if (joined.origin == null && plannedKey(joined.workout) === plannedKey(local.workout) && local.origin != null) return { ...joined, origin: local.origin }
  return joined
}

function joinEntries(base: Fingerprint | null, local: PlanEntry, remote: PlanEntry): PlanEntry {
  if (base !== null && sameFingerprint(base, fingerprintOf(local))) return remote
  let merged = remote
  if (base === null || base.day !== local.day) merged = { ...merged, day: local.day }
  if (base === null || base.workout !== plannedKey(local.workout)) {
    // The origin travels with the workout it was set for.
    const { origin: _origin, ...rest } = merged
    merged = { ...rest, workout: local.workout, ...(local.origin == null ? {} : { origin: local.origin }) }
  }
  const remoteLinked = base === null ? remote.rideId !== null : base.rideId !== remote.rideId
  const localLinked = base === null ? local.rideId !== null : base.rideId !== local.rideId
  if (localLinked && !remoteLinked) merged = { ...merged, rideId: local.rideId }
  return { ...merged, deletedAt: remote.deletedAt ?? local.deletedAt }
}
