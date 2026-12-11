import type { PlanOrigin, PlannedWorkout } from '@openhammy/domain'

/** One row of the account's `plan_entries` table as the app syncs it. */
export interface CloudPlanEntry {
  readonly id: string
  /** The server's revision: 1 on insert, +1 on every accepted change. */
  readonly revision: number
  /** The calendar day, "YYYY-MM-DD". */
  readonly day: string
  readonly workoutSource: string
  readonly workoutId: string
  readonly name: string
  readonly focus: string
  readonly detail: string
  /** The portable workout document, exactly as stored; read with `parseWorkout`. */
  readonly document: unknown
  readonly rideId: string | null
  readonly schemaVersion: number
  /** The custom collection and item the entry was added from; null for any other entry. */
  readonly collectionId?: string | null
  readonly collectionItemId?: string | null
  /** 'ai' for an entry an AI app created through the AI connection, 'intervals' for one read from the rider's intervals.icu calendar. */
  readonly madeBy?: 'ai' | 'intervals' | null
  readonly deletedAt: string | null
}

/** What `push` takes: the whole entry each time, a removal included. */
export interface PlanPush {
  readonly id: string
  /** The revision this client last saw (0 for an entry it created). */
  readonly baseRevision: number
  readonly day: string
  readonly workout: PlannedWorkout
  readonly rideId: string | null
  readonly deleted: boolean
  /** The collection the entry came from. Always sent, so an entry without one clears what the account holds. */
  readonly origin?: PlanOrigin | null
}

/** The answer of `push_plan_entry`: applied at a revision, or refused because someone changed the row first (with the row as it is now). */
export type PlanPushResult =
  | { readonly status: 'ok'; readonly revision: number }
  | { readonly status: 'conflict'; readonly current: CloudPlanEntry }

/**
 * What the Plan and Today need from the server, so they can be tested without a network. The plan is
 * written only through `push`, a compare-and-set against the revision last seen, so the server assigns
 * every revision and the web can never overwrite a change it hasn't seen. The app runs on `HttpPlan`;
 * `FakePlan` is for tests.
 */
export interface PlanBackend {
  /** The rider's live plan entries, oldest first (the order the app keeps them in). */
  fetchEntries(profileId: string): Promise<CloudPlanEntry[]>
  push(profileId: string, push: PlanPush): Promise<PlanPushResult>
  /** Which of these rides were deleted (they are tombstones in `rides`): an entry linked to one is no longer Done. */
  deletedRides(profileId: string, rideIds: readonly string[]): Promise<string[]>
  /** The goals the rider chose in the app (`profile_details.goals`); empty when none. */
  fetchGoals(profileId: string): Promise<string[]>
}
