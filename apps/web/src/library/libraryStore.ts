import { BackendError } from '../auth/backend'
import {
  type EditMode,
  type LibraryWorkout,
  type Step,
  customFocus,
  isEditable,
  makeWorkout,
  newWorkoutDetail,
  parseWorkout,
  workoutToJSON,
} from '@openhammy/domain'
import type { CloudWorkout, LibraryBackend, PushResult, WorkoutContent } from './backend'

/** A workout of the rider's own, with the revision the server last gave it. */
export interface SavedWorkout {
  readonly workout: LibraryWorkout
  readonly revision: number
}

export interface LibraryState {
  readonly status: 'idle' | 'loading' | 'ready' | 'failed'
  /** The rider's current FTP in watts, or null when none was entered. */
  readonly ftpWatts: number | null
  /** The rider's own workouts, oldest first (the Library lists newest first). */
  readonly saved: readonly SavedWorkout[]
  /** Cloud workouts this version of openHammy can't show (a newer format). */
  readonly hidden: number
  readonly error: string | null
}

export interface SaveRequest {
  /** The id a workout this save adds gets (new, copy or conflict copy): one per editor session, so retrying a save adds it once. */
  readonly id: string
  readonly mode: EditMode
  /** The workout the editor opened: the curated one, the rider's own, or the "New workout" draft. */
  readonly source: LibraryWorkout
  readonly name: string
  readonly steps: readonly Step[]
}

export type SaveOutcome =
  | { readonly kind: 'saved'; readonly workout: LibraryWorkout; readonly notice: string | null }
  | { readonly kind: 'failed'; readonly message: string }

export type RemoveOutcome =
  | { readonly kind: 'removed' }
  | { readonly kind: 'kept'; readonly message: string }
  | { readonly kind: 'failed'; readonly message: string }

export function libraryMessage(error: unknown): string {
  if (error instanceof BackendError && error.code === 'network') return "Can't reach openHammy. Check your connection and try again."
  return 'Something went wrong on our side. Try again in a moment.'
}

const conflictName = (name: string): string => `${name} (conflict copy)`

/** Whether the cloud row already holds this content, as the app's sync compares a local and an incoming workout. */
function holds(row: CloudWorkout, content: WorkoutContent): boolean {
  if (row.deletedAt !== null || row.name !== content.name || row.focus !== content.focus || row.detail !== content.detail) return false
  try {
    return JSON.stringify(workoutToJSON(parseWorkout(row.document))) === JSON.stringify(workoutToJSON(content.document))
  } catch {
    return false
  }
}

const idleState: LibraryState = { status: 'idle', ftpWatts: null, saved: [], hidden: 0, error: null }

/** Reads a cloud row as the app does: it needs a name and a relative workout the editor can open; anything else is skipped, not shown broken. */
function savedFrom(row: CloudWorkout): SavedWorkout | null {
  try {
    const document = parseWorkout(row.document)
    if (row.name.trim() === '' || document.structure.targetMode !== 'relative' || !isEditable(document.structure.steps)) return null
    return {
      revision: row.revision,
      workout: { id: row.id, name: row.name, focus: row.focus, detail: row.detail, document, test: null, openEnded: false, curated: false, ...(row.madeBy === 'ai' ? { madeBy: 'ai' as const } : {}) },
    }
  } catch {
    return null
  }
}

export interface LibraryStoreDeps {
  readonly backend: LibraryBackend
  /** The rider whose workouts these are. */
  readonly profileId: string
}

/**
 * The rider's own workouts and FTP, read and written the way the iPhone app does: a workout is a
 * `workouts` row changed only through `push_workout` against the revision last seen, a delete is a
 * tombstone, and a change made on another device first keeps both versions (a "conflict copy"). One
 * store serves one rider; switching rider makes a new one.
 */
export class LibraryStore {
  private state: LibraryState = idleState
  private readonly listeners = new Set<() => void>()
  private readonly backend: LibraryBackend
  private readonly profileId: string
  private loadCount = 0
  private writeCount = 0
  /** Everything this store has sent under a new workout's id, which its answer may not have confirmed. */
  private readonly sent = new Map<string, readonly WorkoutContent[]>()

  constructor(deps: LibraryStoreDeps) {
    this.backend = deps.backend
    this.profileId = deps.profileId
  }

  getState = (): LibraryState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Puts one saved workout in the list, in place of the one with its id. */
  private put(item: SavedWorkout): void {
    const at = this.state.saved.findIndex((saved) => saved.workout.id === item.workout.id)
    this.set({ saved: at === -1 ? [...this.state.saved, item] : this.state.saved.map((saved, index) => (index === at ? item : saved)), error: null })
  }

  private async push(id: string, baseRevision: number, content: WorkoutContent | null): Promise<PushResult> {
    const result = await this.backend.pushWorkout(this.profileId, id, baseRevision, content)
    this.writeCount += 1
    return result
  }

  private set(patch: Partial<LibraryState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of [...this.listeners]) listener()
  }

  /** The rider's own workout with this id, if it is saved. */
  find(id: string): SavedWorkout | undefined {
    return this.state.saved.find((item) => item.workout.id === id)
  }

  // MARK: Reading

  /** Loads the workouts and the FTP. A reload keeps what is shown while it runs. */
  async load(): Promise<void> {
    const mine = (this.loadCount += 1)
    const writes = this.writeCount
    if (this.state.status !== 'ready') this.set({ status: 'loading', error: null })
    const [workouts, ftp] = await Promise.allSettled([this.backend.fetchWorkouts(this.profileId), this.backend.fetchFtp(this.profileId)])
    if (mine !== this.loadCount) return
    // A write that finished meanwhile may not be in what was read.
    if (writes !== this.writeCount) return this.load()
    if (workouts.status === 'rejected') {
      // A failed refresh keeps the list already shown.
      this.set(this.state.status === 'ready' ? { error: libraryMessage(workouts.reason) } : { status: 'failed', error: libraryMessage(workouts.reason) })
      return
    }
    const rows = workouts.value.map((row) => ({ row, saved: savedFrom(row) }))
    this.set({
      status: 'ready',
      error: null,
      saved: rows.flatMap(({ saved }) => (saved === null ? [] : [saved])),
      hidden: rows.filter(({ saved }) => saved === null).length,
      ftpWatts: ftp.status === 'fulfilled' ? ftp.value : this.state.ftpWatts,
    })
  }

  // MARK: Writing

  /** Saves what the editor made, following the app's rules for each way into the editor. */
  async save(request: SaveRequest): Promise<SaveOutcome> {
    const name = request.name.trim()
    if (name === '') return { kind: 'failed', message: 'A name is needed to save.' }
    if (!isEditable(request.steps)) return { kind: 'failed', message: "These steps can't be saved. Check the durations and targets." }
    try {
      return request.mode === 'edit' ? await this.update(request.id, request.source, name, request.steps) : await this.addCopy(request, name)
    } catch (error) {
      return { kind: 'failed', message: libraryMessage(error) }
    }
  }

  /** A new workout, or a copy: the rider's own keeps its whole document (target mode, tolerance), anything else starts from the defaults. */
  private async addCopy(request: SaveRequest, name: string): Promise<SaveOutcome> {
    const own = this.find(request.source.id)
    const document =
      own === undefined
        ? makeWorkout(request.steps)
        : makeWorkout(request.steps, own.workout.document.structure.targetMode, own.workout.document.structure.tolerance)
    const { focus, detail } = request.mode === 'new' ? { focus: customFocus, detail: newWorkoutDetail } : request.source
    return this.add(request.id, { name, focus, detail, document })
  }

  private async add(id: string, content: WorkoutContent): Promise<SaveOutcome> {
    const earlier = this.sent.get(id) ?? []
    this.sent.set(id, [...earlier, content])
    let result = await this.push(id, 0, content)
    // The id is this editor session's, so a row already under it comes from an earlier save of this
    // session whose answer was lost. Still as that save left it, this save goes over it; changed or
    // deleted elsewhere since, both are kept and this save is a conflict copy, as the app's sync does.
    if (result.status === 'conflict' && !holds(result.current, content)) {
      const current = result.current
      if (!earlier.some((sent) => holds(current, sent))) return this.add(crypto.randomUUID(), { ...content, name: conflictName(content.name) })
      result = await this.push(id, current.revision, content)
    }
    if (result.status === 'conflict' && !holds(result.current, content)) {
      await this.load()
      return { kind: 'failed', message: 'This workout could not be added. Try again.' }
    }
    const workout: LibraryWorkout = { id, ...content, test: null, openEnded: false, curated: false }
    this.put({ workout, revision: result.status === 'ok' ? result.revision : result.current.revision })
    return { kind: 'saved', workout, notice: null }
  }

  /** Saves the rider's own workout in place: the same id, focus and description, with the new name and steps. */
  private async update(copyId: string, source: LibraryWorkout, name: string, steps: readonly Step[]): Promise<SaveOutcome> {
    const own = this.find(source.id)
    if (own === undefined) return { kind: 'failed', message: 'Workout wasn\'t saved: it is no longer in My workouts.' }
    const { targetMode, tolerance } = own.workout.document.structure
    const content = { name, focus: own.workout.focus, detail: own.workout.detail, document: makeWorkout(steps, targetMode, tolerance) }
    const result = await this.push(own.workout.id, own.revision, content)
    if (result.status === 'ok' || holds(result.current, content)) {
      const workout: LibraryWorkout = { ...own.workout, ...content }
      this.put({ workout, revision: result.status === 'ok' ? result.revision : result.current.revision })
      return { kind: 'saved', workout, notice: null }
    }
    // Someone changed it first (or deleted it): both are kept. The cloud's version keeps the id and
    // the edit becomes a new workout, as the app's sync does.
    const copy = await this.add(copyId, { ...content, name: conflictName(name) })
    await this.load()
    if (copy.kind !== 'saved') return copy
    return {
      kind: 'saved',
      workout: copy.workout,
      notice: `This workout was changed on another device first, so your edit is saved as '${copy.workout.name}'.`,
    }
  }

  /** Deletes one of the rider's workouts (a tombstone, so every device learns of it). */
  async remove(id: string): Promise<RemoveOutcome> {
    const own = this.find(id)
    if (own === undefined) return { kind: 'removed' }
    try {
      const result = await this.push(id, own.revision, null)
      if (result.status === 'conflict' && result.current.deletedAt === null) {
        // Edited elsewhere meanwhile: the edit wins and the workout stays.
        await this.load()
        return { kind: 'kept', message: `'${own.workout.name}' was changed on another device, so it was kept.` }
      }
      this.set({ saved: this.state.saved.filter((item) => item.workout.id !== id), error: null })
      return { kind: 'removed' }
    } catch (error) {
      return { kind: 'failed', message: libraryMessage(error) }
    }
  }
}
