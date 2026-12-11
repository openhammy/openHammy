// Rows as stored and as sent. On the wire every field is snake_case, as the sync rules document
// them; documents are real JSON, not strings. The same shapes serve the changes feed, a conflict's
// `current` and the profile list.

export interface ProfileDb {
  id: string
  slot: number
  name: string
  name_key: string
  created_at: string
  seq: number
}

export interface DetailsDb {
  profile_id: string
  revision: number
  schema_version: number
  unit: string | null
  age: number | null
  goals: string
  weights: string
  onboarding_step: string | null
  onboarded_at: string | null
  heart_rate_consent: number | null
  heart_rate_consent_at: string | null
  heart_rate_erased_through: string | null
  updated_at: string
  seq: number
}

export interface FtpEntryDb {
  profile_id: string
  id: string
  entry_date: string
  watts: number
  created_at: string
  seq: number
}

export interface DecisionDb {
  profile_id: string
  ride_id: string
  choice: string
  watts: number
  decided_at: string
  entry_id: string | null
  seq: number
}

export interface WorkoutDb {
  profile_id: string
  id: string
  revision: number
  name: string
  focus: string
  detail: string
  document: string
  /** 'ai' for a workout an AI app created through /mcp. */
  made_by: string | null
  created_at: string
  updated_at: string
  deleted_at: string | null
  seq: number
}

export interface PlanEntryDb {
  profile_id: string
  id: string
  revision: number
  day: string
  workout_source: string
  workout_id: string
  name: string
  focus: string
  detail: string
  document: string
  ride_id: string | null
  schema_version: number
  collection_id: string | null
  collection_item_id: string | null
  /** 'ai' for an entry an AI app created through /mcp. */
  made_by: string | null
  created_at: string
  updated_at: string
  deleted_at: string | null
  seq: number
}

export interface CollectionDb {
  profile_id: string
  id: string
  revision: number
  name: string
  goal: string | null
  document: string
  /** 'ai' for a collection an AI app created through /mcp. */
  made_by: string | null
  created_at: string
  updated_at: string
  deleted_at: string | null
  seq: number
}

export interface RideDb {
  profile_id: string
  id: string
  started_at: string | null
  ftp_watts: number | null
  workout_id: string | null
  workout_name: string | null
  source: string | null
  planned_seconds: number | null
  tolerance: number | null
  ending: string | null
  duration_seconds: number | null
  summary: string | null
  step_results: string | null
  events: string | null
  sample_count: number | null
  samples_sha256: string | null
  samples_bytes: number | null
  schema_version: number | null
  calc_version: number | null
  created_at: string
  deleted_at: string | null
  seq: number
}

export const wireProfile = (row: ProfileDb) => ({ id: row.id, slot: row.slot, name: row.name, created_at: row.created_at })

export const wireDetails = (row: DetailsDb) => ({
  revision: row.revision,
  schema_version: row.schema_version,
  unit: row.unit,
  age: row.age,
  goals: JSON.parse(row.goals) as string[],
  weights: JSON.parse(row.weights) as unknown[],
  onboarding_step: row.onboarding_step,
  onboarded_at: row.onboarded_at,
  heart_rate_consent: row.heart_rate_consent === null ? null : row.heart_rate_consent === 1,
  heart_rate_consent_at: row.heart_rate_consent_at,
  heart_rate_erased_through: row.heart_rate_erased_through,
  updated_at: row.updated_at,
})

export const wireFtpEntry = (row: FtpEntryDb) => ({ id: row.id, entry_date: row.entry_date, watts: row.watts })

export const wireDecision = (row: DecisionDb) => ({
  ride_id: row.ride_id,
  choice: row.choice,
  watts: row.watts,
  decided_at: row.decided_at,
  entry_id: row.entry_id,
})

export const wireWorkout = (row: WorkoutDb) => ({
  id: row.id,
  revision: row.revision,
  name: row.name,
  focus: row.focus,
  detail: row.detail,
  document: JSON.parse(row.document) as unknown,
  made_by: row.made_by === 'ai' ? 'ai' : null,
  created_at: row.created_at,
  deleted_at: row.deleted_at,
})

export const wirePlanEntry = (row: PlanEntryDb) => ({
  id: row.id,
  revision: row.revision,
  day: row.day,
  workout_source: row.workout_source,
  workout_id: row.workout_id,
  name: row.name,
  focus: row.focus,
  detail: row.detail,
  document: JSON.parse(row.document) as unknown,
  ride_id: row.ride_id,
  schema_version: row.schema_version,
  collection_id: row.collection_id,
  collection_item_id: row.collection_item_id,
  made_by: row.made_by === 'ai' || row.made_by === 'intervals' ? row.made_by : null,
  created_at: row.created_at,
  deleted_at: row.deleted_at,
})

export const wireCollection = (row: CollectionDb) => ({
  id: row.id,
  revision: row.revision,
  name: row.name,
  goal: row.goal,
  document: JSON.parse(row.document) as unknown,
  made_by: row.made_by === 'ai' ? 'ai' : null,
  created_at: row.created_at,
  deleted_at: row.deleted_at,
})

/** Where a ride's samples are fetched from: the row names the object by this path. */
export const samplesPath = (profileId: string, rideId: string): string => `/api/profiles/${encodeURIComponent(profileId)}/rides/${encodeURIComponent(rideId)}/samples`

/**
 * A ride as the web reads it: the same columns the hosted service's `rides` table has, with documents
 * as real JSON and `samples_path` naming the samples. A tombstone is only its id and the time of the delete.
 */
export const wireRide = (row: RideDb) =>
  row.deleted_at !== null
    ? { id: row.id, deleted_at: row.deleted_at }
    : {
        id: row.id,
        started_at: row.started_at,
        ftp_watts: row.ftp_watts,
        workout_id: row.workout_id,
        workout_name: row.workout_name,
        source: row.source,
        planned_seconds: row.planned_seconds,
        tolerance: row.tolerance,
        ending: row.ending,
        duration_seconds: row.duration_seconds,
        summary: JSON.parse(row.summary ?? 'null') as unknown,
        step_results: JSON.parse(row.step_results ?? 'null') as unknown,
        events: JSON.parse(row.events ?? 'null') as unknown,
        sample_count: row.sample_count,
        samples_path: (row.sample_count ?? 0) > 0 ? samplesPath(row.profile_id, row.id) : null,
        samples_sha256: row.samples_sha256,
        samples_bytes: row.samples_bytes,
        schema_version: row.schema_version,
        calc_version: row.calc_version,
        created_at: row.created_at,
        deleted_at: null,
      }

/** The answer to a compare-and-set write: applied at a revision, or refused with the row as it is now. */
export type PushOutcome<Wire> = { readonly status: 'ok'; readonly revision: number } | { readonly status: 'conflict'; readonly current: Wire }
