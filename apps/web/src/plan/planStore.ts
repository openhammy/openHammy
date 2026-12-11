import { BackendError } from '../auth/backend'
import type { HistoryBackend } from '../history/backend'
import {
  type CollectionPlacement,
  type CollectionWorkout,
  type CustomCollection,
  type ClashResolution,
  type DropResult,
  type Fingerprint,
  type Plan,
  type PlanAddition,
  type PlanDay,
  type PlanEntry,
  type PlanOrigin,
  type PlanRide,
  type PlannedWorkout,
  type WorkoutCollection,
  PlanError,
  addPlacements,
  addSlotOnFreeDay,
  addToPlan,
  copyLastWeek,
  dropEntry,
  findEntry,
  fingerprintOf,
  isDeleted,
  mergeEntries,
  moveEntry,
  parseWorkout,
  plannedWorkout,
  reinstateEntry,
  removeEntry,
  removeUpcoming,
  removeUpcomingCustom,
  sameFingerprint,
  undoAddition,
  EDIT_ON_INTERVALS,
} from '@openhammy/domain'
import type { RideListItem } from '@openhammy/domain/rideRows'
import type { CloudPlanEntry, PlanBackend } from './backend'

export interface PlanState {
  readonly status: 'idle' | 'loading' | 'ready' | 'failed'
  /** The rider's plan: every live entry, and the removals made since it was loaded (which every screen ignores). */
  readonly plan: Plan
  /** The rider's saved rides as the plan counts them. */
  readonly rides: readonly PlanRide[]
  /** The same rides as History lists them, newest first. */
  readonly rideItems: readonly RideListItem[]
  /** Rides the rider deleted that an entry is still linked to: those entries are no longer Done. */
  readonly deletedRides: ReadonlySet<string>
  /** What the rider is training for. */
  readonly goals: readonly string[]
  /** Plan entries this version of openHammy can't show (a newer format). */
  readonly hidden: number
  readonly error: string | null
}

const idleState: PlanState = { status: 'idle', plan: [], rides: [], rideItems: [], deletedRides: new Set(), goals: [], hidden: 0, error: null }

export type PlanOutcome<T> = { readonly kind: 'ok'; readonly value: T } | { readonly kind: 'failed'; readonly message: string }

const planErrorWords: Record<PlanError['code'], string> = {
  unknownEntry: "That plan entry doesn't exist.",
  removedEntry: 'That plan entry was removed.',
  invalidWorkout: "That workout can't be planned.",
  riddenEntry: 'A ridden workout stays on its day.',
  dayTaken: 'That day already has a workout.',
  ownedByIntervals: EDIT_ON_INTERVALS,
}

export function planMessage(error: unknown): string {
  if (error instanceof PlanError) return planErrorWords[error.code]
  if (error instanceof BackendError && error.code === 'network') return "Can't reach openHammy. Check your connection and try again."
  return 'Something went wrong on our side. Try again in a moment.'
}

export interface PlanStoreDeps {
  readonly backend: PlanBackend
  /** Where the rides come from: the plan counts them for its load. */
  readonly history: HistoryBackend
  /** The rider whose plan this is. */
  readonly profileId: string
  readonly newId?: () => string
  readonly now?: () => Date
}

/** The most times an entry is joined with the cloud's version before the write is given up. */
const maximumJoins = 5

/**
 * The rider's plan, read and written the way the iPhone app does. A change shows at once and is sent
 * through `push_plan_entry` against the revision last seen, one entry at a time and in order. An entry
 * another device changed first is joined with this one by the app's rules (`PlanEntry.merged`) and sent
 * again; a removal is a tombstone nothing brings back. A write that fails shows why and loads the plan
 * again, so the screen never keeps a change the account doesn't have. One store serves one rider;
 * switching rider makes a new one.
 */
export class PlanStore {
  private state: PlanState = idleState
  private readonly listeners = new Set<() => void>()
  private readonly backend: PlanBackend
  private readonly history: HistoryBackend
  private readonly profileId: string
  private readonly newId: () => string
  private readonly now: () => Date
  /** Every entry this store holds, removed ones included until the next load. */
  private entries: PlanEntry[] = []
  /** Per entry: the cloud's revision and the version both sides last agreed on. */
  private known = new Map<string, { revision: number; agreed: Fingerprint }>()
  private queue: string[] = []
  private running: Promise<void> | null = null
  private loadCount = 0
  private writeCount = 0
  private failures = 0

  constructor(deps: PlanStoreDeps) {
    this.backend = deps.backend
    this.history = deps.history
    this.profileId = deps.profileId
    this.newId = deps.newId ?? (() => crypto.randomUUID())
    this.now = deps.now ?? (() => new Date())
  }

  getState = (): PlanState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private set(patch: Partial<PlanState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of [...this.listeners]) listener()
  }

  dismissError(): void {
    if (this.state.error !== null) this.set({ error: null })
  }

  // MARK: Reading

  /** Loads the plan, the rides and the goals. A reload keeps what is shown while it runs. */
  async load(): Promise<void> {
    const mine = (this.loadCount += 1)
    if (this.state.status !== 'ready') this.set({ status: 'loading', error: null })
    for (;;) {
      await this.flush()
      if (mine !== this.loadCount) return
      if (await this.fetchAll(mine)) break
    }
  }

  private entryFrom(row: CloudPlanEntry): PlanEntry | null {
    if (row.schemaVersion > 1 || (row.workoutSource !== 'library' && row.workoutSource !== 'mine')) return null
    try {
      const workout = plannedWorkout({ source: row.workoutSource, id: row.workoutId, name: row.name, focus: row.focus, detail: row.detail, workout: parseWorkout(row.document) })
      const origin = row.collectionId == null ? null : { collectionId: row.collectionId, itemId: row.collectionItemId ?? null }
      return { id: row.id, day: row.day, workout, rideId: row.rideId, deletedAt: row.deletedAt, ...(origin === null ? {} : { origin }), ...(row.madeBy === 'ai' || row.madeBy === 'intervals' ? { madeBy: row.madeBy } : {}) }
    } catch {
      return null
    }
  }

  /** Reads the plan and shows it; false when a write made meanwhile may not be in what was read, so nothing was shown. */
  private async fetchAll(mine: number): Promise<boolean> {
    const writes = this.writeCount
    const [rows, rides, goals] = await Promise.allSettled([this.backend.fetchEntries(this.profileId), this.history.listRides(this.profileId), this.backend.fetchGoals(this.profileId)])
    if (mine !== this.loadCount) return true
    const failed = (reason: unknown): true => {
      // A failed refresh keeps the plan already shown.
      this.set(this.state.status === 'ready' ? { error: planMessage(reason) } : { status: 'failed', error: planMessage(reason) })
      return true
    }
    if (rows.status === 'rejected') return failed(rows.reason)
    if (rides.status === 'rejected') return failed(rides.reason)
    const parsed = rows.value.map((row) => ({ row, entry: this.entryFrom(row) }))
    const entries = parsed.flatMap(({ entry }) => (entry === null ? [] : [entry]))
    const liveRides = new Set(rides.value.rides.map((ride) => ride.id))
    const linked = [...new Set(entries.flatMap((entry) => (entry.rideId !== null && !liveRides.has(entry.rideId) ? [entry.rideId] : [])))]
    let deleted: string[] = []
    if (linked.length > 0) {
      try {
        deleted = await this.backend.deletedRides(this.profileId, linked)
      } catch (error) {
        return mine === this.loadCount ? failed(error) : true
      }
    }
    if (mine !== this.loadCount) return true
    if (writes !== this.writeCount) return false
    this.entries = entries
    this.known = new Map(parsed.flatMap(({ row, entry }) => (entry === null ? [] : [[row.id, { revision: row.revision, agreed: fingerprintOf(entry) }] as const])))
    this.set({
      status: 'ready',
      error: null,
      plan: entries,
      rides: rides.value.rides.map((ride) => ({ id: ride.id, startedAt: ride.startedAt, trainingStress: ride.summary.trainingStressScore })),
      rideItems: rides.value.rides,
      deletedRides: new Set(deleted),
      goals: goals.status === 'fulfilled' ? goals.value : this.state.goals,
      hidden: parsed.filter(({ entry }) => entry === null).length,
    })
    return true
  }

  // MARK: Writing

  /** Applies `change` to the plan, shows the result at once and waits until the account has it. */
  private async edit<T>(change: (plan: Plan) => { plan: Plan; value: T }): Promise<PlanOutcome<T>> {
    if (this.state.status !== 'ready') return { kind: 'failed', message: "The plan isn't loaded yet." }
    const failures = this.failures
    let result: { plan: Plan; value: T }
    try {
      result = change(this.entries)
    } catch (error) {
      return { kind: 'failed', message: planMessage(error) }
    }
    this.commit(result.plan)
    await this.flush()
    if (this.failures !== failures) return { kind: 'failed', message: this.state.error ?? planMessage(null) }
    return { kind: 'ok', value: result.value }
  }

  private commit(next: Plan): void {
    const before = new Map(this.entries.map((entry) => [entry.id, entry]))
    const changed = next.filter((entry) => before.get(entry.id) !== entry).map((entry) => entry.id)
    this.entries = [...next]
    this.writeCount += 1
    this.set({ plan: this.entries, error: null })
    this.queue.push(...changed)
    this.pump()
  }

  private pump(): void {
    if (this.running === null) {
      this.running = this.drain().finally(() => {
        this.running = null
      })
    }
  }

  /** Resolves once everything made so far has reached the account (or failed). */
  async flush(): Promise<void> {
    while (this.running !== null) await this.running
  }

  private async drain(): Promise<void> {
    let reload = false
    for (;;) {
      while (this.queue.length > 0) {
        const id = this.queue.shift()!
        // The later write of the same entry sends the latest version.
        if (this.queue.includes(id)) continue
        try {
          await this.pushEntry(id)
        } catch (error) {
          this.failures += 1
          this.queue = []
          reload = true
          this.set({ error: planMessage(error) })
        }
      }
      if (!reload) return
      const mine = (this.loadCount += 1)
      const message = this.state.error
      reload = !(await this.fetchAll(mine))
      // The reload clears the message; the rider still needs to know the change wasn't kept.
      if (message !== null && this.state.error === null) this.set({ error: message })
    }
  }

  /** Sends one entry as this device has it; an entry another device changed first is joined with it and sent again. */
  private async pushEntry(id: string): Promise<boolean> {
    for (let join = 0; join < maximumJoins; join += 1) {
      const local = this.entries.find((entry) => entry.id === id)
      if (local === undefined) return false
      const known = this.known.get(id)
      const sent = fingerprintOf(local)
      if (known !== undefined && sameFingerprint(known.agreed, sent)) return false
      // Removed before the cloud ever had it.
      if (known === undefined && isDeleted(local)) return false
      const result = await this.backend.push(this.profileId, {
        id,
        baseRevision: known?.revision ?? 0,
        day: local.day,
        workout: local.workout,
        rideId: local.rideId,
        deleted: isDeleted(local),
        origin: local.origin ?? null,
      })
      if (result.status === 'ok') {
        this.known.set(id, { revision: result.revision, agreed: sent })
        return true
      }
      const current = this.entryFrom(result.current)
      if (current === null) throw new BackendError('plan_push_failed')
      // A server behind what this device remembers (restored from a backup) is met as if for the first time.
      if (result.current.revision <= (known?.revision ?? 0)) this.known.delete(id)
      const merged = mergeEntries(this.known.get(id)?.agreed ?? null, local, current)
      this.known.set(id, { revision: result.current.revision, agreed: fingerprintOf(current) })
      this.entries = this.entries.map((entry) => (entry.id === id ? merged : entry))
      this.set({ plan: this.entries })
    }
    throw new BackendError('plan_push_failed')
  }

  /** Puts a workout on a day, with the custom collection and item it comes from, if any. */
  add(workout: PlannedWorkout, day: PlanDay, origin: PlanOrigin | null = null): Promise<PlanOutcome<PlanEntry>> {
    return this.edit((plan) => {
      const added = addToPlan(plan, plannedWorkout(workout), day, this.newId(), origin)
      return { plan: added.plan, value: added.entry }
    })
  }

  /** Moves an entry to another day, leaving whatever is there. */
  move(id: string, day: PlanDay): Promise<PlanOutcome<void>> {
    return this.edit((plan) => ({ plan: moveEntry(plan, id, day), value: undefined }))
  }

  /** Drops an entry on a day, as dragging it does: it swaps with the day's first workout still to ride. */
  drop(id: string, day: PlanDay): Promise<PlanOutcome<DropResult>> {
    return this.edit((plan) => {
      const dropped = dropEntry(plan, id, day, this.state.deletedRides)
      return { plan: dropped.plan, value: dropped.result }
    })
  }

  /** Removes an entry (a tombstone); the value is the entry as it was, for Undo. */
  remove(id: string): Promise<PlanOutcome<PlanEntry>> {
    return this.edit((plan) => {
      const entry = findEntry(plan, id)
      if (entry === undefined) throw new PlanError('unknownEntry')
      return { plan: removeEntry(plan, id, this.now().toISOString()), value: entry }
    })
  }

  /** Puts a removed entry back, for Undo: a new entry with the same day, workout and ride. */
  reinstate(removed: PlanEntry): Promise<PlanOutcome<PlanEntry>> {
    return this.edit((plan) => {
      const back = reinstateEntry(plan, removed, this.newId())
      return { plan: back.plan, value: back.entry }
    })
  }

  /** Copy last week into the empty week starting on `monday`. */
  copyLastWeek(monday: PlanDay): Promise<PlanOutcome<PlanEntry[]>> {
    return this.edit((plan) => {
      const copied = copyLastWeek(plan, monday, this.newId)
      return { plan: copied.plan, value: copied.copies }
    })
  }

  /** Puts a collection's placements on the Plan with the rider's choices for clashing days. */
  addPlacements(placements: readonly CollectionPlacement[], resolutions: Readonly<Record<PlanDay, ClashResolution>>): Promise<PlanOutcome<PlanAddition>> {
    return this.edit((plan) => {
      const added = addPlacements(plan, placements, { resolutions, deletedRides: this.state.deletedRides, newId: this.newId, at: this.now().toISOString() })
      return { plan: added.plan, value: added.addition }
    })
  }

  /** Puts one collection workout on a day with nothing planned. */
  addSlot(item: CollectionWorkout, day: PlanDay): Promise<PlanOutcome<PlanAddition>> {
    return this.edit((plan) => {
      const added = addSlotOnFreeDay(plan, item, day, this.newId())
      return { plan: added.plan, value: added.addition }
    })
  }

  /** Remove from Plan: takes the collection's upcoming workouts off the Plan. */
  removeUpcoming(collection: WorkoutCollection, today: PlanDay): Promise<PlanOutcome<PlanAddition>> {
    return this.edit((plan) => {
      const removed = removeUpcoming(collection, plan, today, { deletedRides: this.state.deletedRides, at: this.now().toISOString() })
      return { plan: removed.plan, value: removed.addition }
    })
  }

  /** Remove from Plan for a custom collection: takes the workouts added from it off the Plan, found by their origin. */
  removeUpcomingCustom(collection: CustomCollection, today: PlanDay): Promise<PlanOutcome<PlanAddition>> {
    return this.edit((plan) => {
      const removed = removeUpcomingCustom(collection, plan, today, { deletedRides: this.state.deletedRides, at: this.now().toISOString() })
      return { plan: removed.plan, value: removed.addition }
    })
  }

  /** Takes an addition (or a removal) back. */
  undo(addition: PlanAddition): Promise<PlanOutcome<void>> {
    return this.edit((plan) => ({ plan: undoAddition(plan, addition, { at: this.now().toISOString(), newId: this.newId }), value: undefined }))
  }
}
