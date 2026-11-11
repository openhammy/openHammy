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
  /** 'ai' for a workout an AI app created through the AI connection. */
  readonly madeBy?: 'ai' | null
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

/** One row of the account's `collections` table as the app syncs it. */
export interface CloudCollection {
  readonly id: string
  /** The server's revision: 1 on insert, +1 on every accepted change. */
  readonly revision: number
  readonly name: string
  readonly goal: string | null
  /** The collection's description and items, exactly as stored; read with `collectionFromRow`. */
  readonly document: unknown
  /** 'ai' for a collection an AI app created through the AI connection. */
  readonly madeBy?: 'ai' | null
  readonly createdAt: string
  readonly deletedAt: string | null
}

/** What a collection push takes for a change. */
export interface CollectionContent {
  readonly name: string
  readonly goal: string | null
  readonly document: Record<string, unknown>
}

/** The answer of the collection push: applied at a revision, or refused because someone changed the row first. */
export type CollectionPushResult =
  | { readonly status: 'ok'; readonly revision: number }
  | { readonly status: 'conflict'; readonly current: CloudCollection }

/** What the Library needs from the server, so the store can be tested without a network. The app runs on `HttpLibrary`; `FakeLibrary` is for tests. */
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
  /** The rider's live custom collections, oldest first (the order the app keeps them in). */
  fetchCollections(profileId: string): Promise<CloudCollection[]>
  /** Writes one collection through the same compare-and-set as a workout; a delete sends no content and is a tombstone. */
  pushCollection(profileId: string, id: string, baseRevision: number, content: CollectionContent | null): Promise<CollectionPushResult>
}
