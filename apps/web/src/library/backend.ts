import type { Workout } from '@openhammy/domain'

/** One row of the account's `workouts` table as the app syncs it. */
export interface CloudWorkout {
  readonly id: string
  /** The server's revision: 1 on insert, +1 on every accepted change. */
  readonly revision: number
  readonly name: string
  readonly focus: string
  readonly detail: string
  /** The portable workout document, exactly as stored; read with `parseWorkout`. */
  readonly document: unknown
  readonly createdAt: string
  readonly deletedAt: string | null
}

/** What `push_workout` takes for a change. */
export interface WorkoutContent {
  readonly name: string
  readonly focus: string
  readonly detail: string
  readonly document: Workout
}

/** The answer of `push_workout`: applied at a revision, or refused because someone changed the row first. */
export type PushResult =
  | { readonly status: 'ok'; readonly revision: number }
  | { readonly status: 'conflict'; readonly current: CloudWorkout }

/** What the Library needs from the server, so the store can be tested without a network. Until the server exists (Phase 1B) the app runs on `FakeLibrary`. */
export interface LibraryBackend {
  /** The rider's live saved workouts, oldest first (the order the app keeps them in). */
  fetchWorkouts(profileId: string): Promise<CloudWorkout[]>
  /**
   * Writes one workout through the app's compare-and-set: `baseRevision` is the revision this client
   * last saw (0 for a workout it created). A delete sends no content.
   */
  pushWorkout(profileId: string, id: string, baseRevision: number, content: WorkoutContent | null): Promise<PushResult>
  /** The rider's current FTP in watts, or null when none was entered. */
  fetchFtp(profileId: string): Promise<number | null>
}
