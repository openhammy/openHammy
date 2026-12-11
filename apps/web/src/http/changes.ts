import type { HttpClient } from './client'

// The server's rows as the changes feed sends them (snake_case, documents as real JSON).

export interface WireWorkout {
  readonly id: string
  readonly revision: number
  readonly name: string
  readonly focus: string
  readonly detail: string
  readonly document: unknown
  /** 'ai' when an AI app created it through the AI connection; absent on a server that does not say. */
  readonly made_by?: 'ai' | null
  readonly created_at: string
  readonly deleted_at: string | null
}

export interface WirePlanEntry {
  readonly id: string
  readonly revision: number
  readonly day: string
  readonly workout_source: string
  readonly workout_id: string
  readonly name: string
  readonly focus: string
  readonly detail: string
  readonly document: unknown
  readonly ride_id: string | null
  readonly schema_version: number
  readonly collection_id: string | null
  readonly collection_item_id: string | null
  /** 'ai' when an AI app created it through the AI connection; absent on a server that does not say. */
  readonly made_by?: 'ai' | 'intervals' | null
  readonly created_at: string
  readonly deleted_at: string | null
}

export interface WireCollection {
  readonly id: string
  readonly revision: number
  readonly name: string
  readonly goal: string | null
  readonly document: unknown
  /** 'ai' when an AI app created it through the AI connection; absent on a server that does not say. */
  readonly made_by?: 'ai' | null
  readonly created_at: string
  readonly deleted_at: string | null
}

export interface WireFtpEntry {
  readonly id: string
  readonly entry_date: string
  readonly watts: number
}

export interface WireDecision {
  readonly ride_id: string
  readonly choice: 'accepted' | 'dismissed'
  readonly watts: number
  readonly decided_at: string
  readonly entry_id: string | null
}

/** An FTP an AI app suggested, waiting for the rider; its answer is a `ftp_test_decision` whose `ride_id` is this id. */
export interface WireAiFtpSuggestion {
  readonly id: string
  readonly watts: number
  readonly reason: string
  readonly created_at: string
}

/**
 * A `ride` change: the ride's row as `parseRideDetail` reads it, or a tombstone (`id` and `deleted_at`
 * only). It has more fields than these two, which the reader checks.
 */
export interface WireRide {
  readonly id: string
  readonly deleted_at: string | null
  readonly [field: string]: unknown
}

/** A `profile_details` change, which `detailsFromRow` reads. */
export type WireDetails = Record<string, unknown>

interface Page {
  readonly changes: readonly ({ seq: number; kind: string } & Record<string, unknown>)[]
  readonly cursor: number
  readonly has_more: boolean
  readonly head: number
}

/** One profile's rows as of its last pull. */
export class Snapshot {
  details: WireDetails | null = null
  readonly ftpEntries = new Map<string, WireFtpEntry>()
  readonly decisions = new Map<string, WireDecision>()
  readonly aiFtpSuggestions = new Map<string, WireAiFtpSuggestion>()
  readonly workouts = new Map<string, WireWorkout>()
  readonly planEntries = new Map<string, WirePlanEntry>()
  readonly collections = new Map<string, WireCollection>()
  readonly rides = new Map<string, WireRide>()
  cursor = 0

  /** Takes one change in. A kind this version doesn't know is skipped (the cursor still moves past it). */
  apply(change: Page['changes'][number]): void {
    switch (change.kind) {
      case 'profile_details':
        this.details = change
        break
      case 'ftp_entry':
        this.ftpEntries.set(String(change['id']), change as unknown as WireFtpEntry)
        break
      case 'ftp_test_decision':
        this.decisions.set(String(change['ride_id']), change as unknown as WireDecision)
        break
      case 'ftp_suggestion':
        this.aiFtpSuggestions.set(String(change['id']), change as unknown as WireAiFtpSuggestion)
        break
      case 'workout':
        this.workouts.set(String(change['id']), change as unknown as WireWorkout)
        break
      case 'plan_entry':
        this.planEntries.set(String(change['id']), change as unknown as WirePlanEntry)
        break
      case 'collection':
        this.collections.set(String(change['id']), change as unknown as WireCollection)
        break
      case 'ride':
        this.rides.set(String(change['id']), change as unknown as WireRide)
        break
    }
  }
}

const PAGE_SIZE = 100

/**
 * What the browser knows of each profile, kept up to date from `GET /api/profiles/:p/changes`. A pull
 * asks for everything after the last seq it saw, page by page, so an idle pull is one small request.
 * Every adapter reads through here, so the feed is the one way data comes in; writes go to their own
 * endpoints and show up in the next pull.
 *
 * Starting over (a pull from the beginning): after `reset()` (the session changed), and when the
 * server's `head` is behind the cursor, which means it was restored from an older backup.
 */
export class ChangesCache {
  private readonly snapshots = new Map<string, Snapshot>()
  /** Pulls of one profile run one after the other, so a pull made after a write always starts after it. */
  private readonly chains = new Map<string, Promise<unknown>>()
  private generation = 0

  constructor(private readonly client: HttpClient) {}

  /** Forgets everything: another household or another sign-in must not see what this one held. */
  reset(): void {
    this.generation += 1
    this.snapshots.clear()
    this.chains.clear()
  }

  /** Pulls what changed and returns the profile's rows. */
  sync(profileId: string): Promise<Snapshot> {
    const previous = this.chains.get(profileId) ?? Promise.resolve()
    const generation = this.generation
    const run = previous.then(
      () => this.pull(profileId, generation),
      () => this.pull(profileId, generation),
    )
    this.chains.set(profileId, run.catch(() => undefined))
    return run
  }

  private async pull(profileId: string, generation: number): Promise<Snapshot> {
    let restarts = 0
    for (;;) {
      let snapshot = this.snapshots.get(profileId)
      if (snapshot === undefined || generation !== this.generation) {
        snapshot = new Snapshot()
        if (generation === this.generation) this.snapshots.set(profileId, snapshot)
      }
      let restart = false
      for (;;) {
        const before = snapshot.cursor
        const { body } = await this.client.get<Page>(`/api/profiles/${encodeURIComponent(profileId)}/changes?after=${before}&limit=${PAGE_SIZE}`)
        if (body.head < before && restarts < 2) {
          restart = true
          break
        }
        for (const change of body.changes) snapshot.apply(change)
        snapshot.cursor = Math.max(body.cursor, before)
        if (!body.has_more) return snapshot
      }
      if (restart) {
        restarts += 1
        this.snapshots.delete(profileId)
      }
    }
  }
}
