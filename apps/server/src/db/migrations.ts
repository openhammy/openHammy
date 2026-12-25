// The schema, as numbered steps. A step that has run is never edited: change the schema with a new
// step at the end. 0002 adds `rides` and `ride_samples`; 0003 adds the Strava tables; 0004 adds the
// personal access tokens of the AI connection and the log of what they did; 0005 marks the
// workouts and plan entries an AI app created, and lets the log say what a call created; 0007 keeps what an
// AI app changed in its own items (so the rider can undo it) and the FTP values it suggested.
//
// Every table that sync reads has a `seq` column. One counter (`counters.seq`) hands out the next
// number to every write in the house, so a pull can say "everything after seq N" for one profile.

export interface Migration {
  readonly id: string
  readonly sql: string
}

export const MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_foundation',
    sql: `
      CREATE TABLE counters (
        name  TEXT PRIMARY KEY,
        value INTEGER NOT NULL
      ) STRICT;
      INSERT INTO counters (name, value) VALUES ('seq', 0);

      -- One row: the household's password. No row means the password was never set.
      CREATE TABLE household (
        id            INTEGER PRIMARY KEY CHECK (id = 1),
        household_id  TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at    TEXT NOT NULL,
        updated_at    TEXT NOT NULL
      ) STRICT;

      -- A browser's sign-in. The id is the SHA-256 of the cookie's token, so a copy of the database
      -- can't be used to sign in.
      CREATE TABLE sessions (
        id           TEXT PRIMARY KEY,
        created_at   TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        renewed_at   TEXT NOT NULL,
        expires_at   TEXT NOT NULL,
        user_agent   TEXT
      ) STRICT;
      CREATE INDEX sessions_expires ON sessions (expires_at);

      CREATE TABLE settings (
        key        TEXT PRIMARY KEY,
        value      TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE profiles (
        id         TEXT PRIMARY KEY,
        slot       INTEGER NOT NULL UNIQUE CHECK (slot >= 1),
        name       TEXT NOT NULL,
        name_key   TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        seq        INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE profile_details (
        profile_id                TEXT PRIMARY KEY REFERENCES profiles (id) ON DELETE CASCADE,
        revision                  INTEGER NOT NULL,
        schema_version            INTEGER NOT NULL DEFAULT 1,
        unit                      TEXT CHECK (unit IN ('metric', 'imperial')),
        age                       INTEGER CHECK (age BETWEEN 13 AND 100),
        goals                     TEXT NOT NULL DEFAULT '[]',
        weights                   TEXT NOT NULL DEFAULT '[]',
        onboarding_step           TEXT,
        onboarded_at              TEXT,
        heart_rate_consent        INTEGER CHECK (heart_rate_consent IN (0, 1)),
        heart_rate_consent_at     TEXT,
        heart_rate_erased_through TEXT,
        updated_at                TEXT NOT NULL,
        seq                       INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX profile_details_seq ON profile_details (profile_id, seq);

      -- Append only: the app adds entries and never edits one.
      CREATE TABLE ftp_entries (
        profile_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
        id         TEXT NOT NULL,
        entry_date TEXT NOT NULL,
        watts      INTEGER NOT NULL CHECK (watts BETWEEN 50 AND 2000),
        created_at TEXT NOT NULL,
        seq        INTEGER NOT NULL,
        PRIMARY KEY (profile_id, id)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX ftp_entries_seq ON ftp_entries (profile_id, seq);

      -- The first answer to an FTP test ride wins; only a missing entry_id is filled in later.
      CREATE TABLE ftp_test_decisions (
        profile_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
        ride_id    TEXT NOT NULL,
        choice     TEXT NOT NULL CHECK (choice IN ('accepted', 'dismissed')),
        watts      INTEGER NOT NULL CHECK (watts BETWEEN 50 AND 2000),
        decided_at TEXT NOT NULL,
        entry_id   TEXT,
        seq        INTEGER NOT NULL,
        PRIMARY KEY (profile_id, ride_id)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX ftp_test_decisions_seq ON ftp_test_decisions (profile_id, seq);

      CREATE TABLE workouts (
        profile_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
        id         TEXT NOT NULL,
        revision   INTEGER NOT NULL,
        name       TEXT NOT NULL,
        focus      TEXT NOT NULL,
        detail     TEXT NOT NULL,
        document   TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        seq        INTEGER NOT NULL,
        PRIMARY KEY (profile_id, id)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX workouts_seq ON workouts (profile_id, seq);

      CREATE TABLE plan_entries (
        profile_id         TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
        id                 TEXT NOT NULL,
        revision           INTEGER NOT NULL,
        day                TEXT NOT NULL,
        workout_source     TEXT NOT NULL CHECK (workout_source IN ('library', 'mine')),
        workout_id         TEXT NOT NULL,
        name               TEXT NOT NULL,
        focus              TEXT NOT NULL,
        detail             TEXT NOT NULL,
        document           TEXT NOT NULL,
        ride_id            TEXT,
        schema_version     INTEGER NOT NULL DEFAULT 1,
        collection_id      TEXT,
        collection_item_id TEXT,
        created_at         TEXT NOT NULL,
        updated_at         TEXT NOT NULL,
        deleted_at         TEXT,
        seq                INTEGER NOT NULL,
        PRIMARY KEY (profile_id, id)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX plan_entries_seq ON plan_entries (profile_id, seq);
      -- A ride rides at most one live entry.
      CREATE UNIQUE INDEX plan_entries_one_per_ride ON plan_entries (profile_id, ride_id) WHERE ride_id IS NOT NULL AND deleted_at IS NULL;

      CREATE TABLE collections (
        profile_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
        id         TEXT NOT NULL,
        revision   INTEGER NOT NULL,
        name       TEXT NOT NULL,
        goal       TEXT,
        document   TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        seq        INTEGER NOT NULL,
        PRIMARY KEY (profile_id, id)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX collections_seq ON collections (profile_id, seq);
    `,
  },
  {
    id: '0002_rides',
    sql: `
      -- A finished ride never changes. Its row is the figures the rider's browser worked out; a delete
      -- turns it into a tombstone (the id and the time of the delete, every other field emptied) that
      -- stays, so a device that missed the delete can't bring the ride back.
      CREATE TABLE rides (
        profile_id      TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
        id              TEXT NOT NULL,
        started_at      TEXT,
        ftp_watts       INTEGER CHECK (ftp_watts IS NULL OR ftp_watts BETWEEN 50 AND 2000),
        workout_id      TEXT,
        workout_name    TEXT,
        source          TEXT CHECK (source IS NULL OR source IN ('trainer', 'simulated')),
        planned_seconds REAL,
        tolerance       REAL,
        ending          TEXT CHECK (ending IS NULL OR ending IN ('completed', 'ended_early', 'interrupted')),
        duration_seconds REAL,
        summary         TEXT,
        step_results    TEXT,
        events          TEXT,
        sample_count    INTEGER CHECK (sample_count IS NULL OR sample_count >= 0),
        samples_sha256  TEXT,
        samples_bytes   INTEGER,
        schema_version  INTEGER,
        calc_version    INTEGER,
        created_at      TEXT NOT NULL,
        deleted_at      TEXT,
        seq             INTEGER NOT NULL,
        PRIMARY KEY (profile_id, id),
        CHECK (
          (deleted_at IS NULL AND started_at IS NOT NULL AND ending IS NOT NULL AND duration_seconds IS NOT NULL
            AND summary IS NOT NULL AND step_results IS NOT NULL AND events IS NOT NULL AND sample_count IS NOT NULL
            AND schema_version IS NOT NULL AND calc_version IS NOT NULL
            AND ((sample_count > 0) = (samples_sha256 IS NOT NULL)))
          OR
          (deleted_at IS NOT NULL AND started_at IS NULL AND ftp_watts IS NULL AND workout_id IS NULL AND workout_name IS NULL
            AND source IS NULL AND planned_seconds IS NULL AND tolerance IS NULL AND ending IS NULL AND duration_seconds IS NULL
            AND summary IS NULL AND step_results IS NULL AND events IS NULL AND sample_count IS NULL AND samples_sha256 IS NULL
            AND samples_bytes IS NULL AND schema_version IS NULL AND calc_version IS NULL)
        )
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX rides_seq ON rides (profile_id, seq);
      CREATE INDEX rides_created ON rides (created_at);

      -- One gzip object of the 1 Hz samples per ride, in the columnar format the browser writes. It is
      -- stored before the ride's row, so a row never names samples the server doesn't have.
      CREATE TABLE ride_samples (
        profile_id   TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
        ride_id      TEXT NOT NULL,
        sha256       TEXT NOT NULL CHECK (length(sha256) = 64),
        sample_count INTEGER NOT NULL CHECK (sample_count >= 0),
        data         BLOB NOT NULL,
        created_at   TEXT NOT NULL,
        PRIMARY KEY (profile_id, ride_id)
      ) STRICT;

      -- Every samples object the server accepted as new, kept after the object is deleted so deleting
      -- and uploading again can't get around the daily limit. Trimmed when it is two days old.
      CREATE TABLE ride_sample_uploads (
        profile_id  TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
        ride_id     TEXT NOT NULL,
        sha256      TEXT NOT NULL,
        uploaded_at TEXT NOT NULL,
        PRIMARY KEY (profile_id, ride_id, sha256)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX ride_sample_uploads_at ON ride_sample_uploads (uploaded_at);
    `,
  },
  {
    id: '0003_strava',
    sql: `
      -- A rider's Strava connection. The tokens are the rider's key to their Strava account and live only
      -- here: the browser never sees them. One Strava athlete belongs to one rider.
      CREATE TABLE strava_connection (
        profile_id    TEXT PRIMARY KEY REFERENCES profiles (id) ON DELETE CASCADE,
        athlete_id    INTEGER NOT NULL UNIQUE,
        athlete_name  TEXT NOT NULL,
        access_token  TEXT NOT NULL,
        refresh_token TEXT NOT NULL,
        expires_at    INTEGER NOT NULL,
        time_zone     TEXT,
        connected_at  TEXT NOT NULL,
        updated_at    TEXT NOT NULL
      ) STRICT;

      -- The queue and the receipts in one table: a ride's row says where its upload stands. A row that is
      -- waiting or processing has a next_attempt_at; one that is done or held has none.
      CREATE TABLE strava_uploads (
        profile_id      TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
        ride_id         TEXT NOT NULL,
        state           TEXT NOT NULL CHECK (state IN ('queued', 'processing', 'uploaded', 'failed', 'reconnect')),
        upload_id       INTEGER,
        activity_id     INTEGER,
        attempts        INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TEXT,
        detail          TEXT,
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL,
        PRIMARY KEY (profile_id, ride_id)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX strava_uploads_due ON strava_uploads (next_attempt_at) WHERE next_attempt_at IS NOT NULL;

      -- A sign-in to Strava that has started and not come back. The id is the SHA-256 of the random state
      -- the browser carries to Strava and back; it is good once, for ten minutes, and only for the browser
      -- session that started it.
      CREATE TABLE strava_oauth_states (
        state_hash TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
        session_id TEXT NOT NULL,
        time_zone  TEXT,
        expires_at TEXT NOT NULL
      ) STRICT;
    `,
  },
  {
    id: '0004_ai_access',
    sql: `
      -- A personal access token for an AI app the household runs on its own computer. Only the SHA-256
      -- of the token is stored, so a copy of the database can't be used to connect.
      CREATE TABLE access_tokens (
        id           TEXT PRIMARY KEY,
        token_hash   TEXT NOT NULL UNIQUE,
        name         TEXT NOT NULL,
        created_at   TEXT NOT NULL,
        last_used_at TEXT
      ) STRICT;

      -- One row for each tool call an AI app made with a token. It goes with the token when that is revoked.
      CREATE TABLE ai_audit (
        id       INTEGER PRIMARY KEY AUTOINCREMENT,
        token_id TEXT NOT NULL REFERENCES access_tokens (id) ON DELETE CASCADE,
        at       TEXT NOT NULL,
        tool     TEXT NOT NULL,
        rider_id TEXT,
        outcome  TEXT NOT NULL CHECK (outcome IN ('ok', 'error'))
      ) STRICT;
      CREATE INDEX ai_audit_token ON ai_audit (token_id, id);
      CREATE INDEX ai_audit_at ON ai_audit (at);
    `,
  },
  {
    id: '0005_ai_created',
    sql: `
      -- 'ai' on a workout or plan entry an AI app created through /mcp; null on everything a person made.
      -- Only the AI connection writes it, and an edit by the rider keeps it: it says where the row began.
      ALTER TABLE workouts ADD COLUMN made_by TEXT;
      ALTER TABLE plan_entries ADD COLUMN made_by TEXT;

      -- What a call that created something made, in a few words, for the activity list.
      ALTER TABLE ai_audit ADD COLUMN detail TEXT;
    `,
  },
  {
    id: '0006_ai_collections',
    sql: `
      -- 'ai' on a custom collection an AI app created through /mcp; null on everything a person made.
      -- Like workouts and plan entries: only the AI connection writes it, and the rider's edits keep it.
      ALTER TABLE collections ADD COLUMN made_by TEXT;
    `,
  },
  {
    id: '0007_ai_edits',
    sql: `
      -- One row for each change an AI app made to an item it created (a workout, a plan entry, a collection):
      -- what the item was before, so the rider can undo it. It goes with the token when that is revoked.
      CREATE TABLE ai_changes (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        token_id        TEXT NOT NULL REFERENCES access_tokens (id) ON DELETE CASCADE,
        at              TEXT NOT NULL,
        tool            TEXT NOT NULL,
        profile_id      TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
        kind            TEXT NOT NULL CHECK (kind IN ('workout', 'plan_entry', 'collection')),
        action          TEXT NOT NULL CHECK (action IN ('update', 'move', 'remove')),
        item_id         TEXT NOT NULL,
        summary         TEXT NOT NULL,
        previous        TEXT NOT NULL,
        revision_before INTEGER NOT NULL,
        revision_after  INTEGER NOT NULL,
        undone_at       TEXT,
        restored_id     TEXT
      ) STRICT;
      CREATE INDEX ai_changes_token ON ai_changes (token_id, id);
      CREATE INDEX ai_changes_at ON ai_changes (at);

      -- An FTP an AI app suggests for a rider. It is answered like an FTP test's suggestion: the rider's accept
      -- or dismiss is a row in ftp_test_decisions whose ride_id is this id. Nothing here changes an FTP.
      CREATE TABLE ai_ftp_suggestions (
        profile_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
        id         TEXT NOT NULL,
        watts      INTEGER NOT NULL CHECK (watts BETWEEN 50 AND 2000),
        reason     TEXT NOT NULL,
        created_at TEXT NOT NULL,
        seq        INTEGER NOT NULL,
        PRIMARY KEY (profile_id, id)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX ai_ftp_suggestions_seq ON ai_ftp_suggestions (profile_id, seq);
    `,
  },
  {
    id: '0008_intervals',
    sql: `
      -- A rider's intervals.icu connection. The API key is the rider's key to their intervals.icu account and
      -- lives only here: the browser never sees it. One intervals.icu athlete belongs to one rider.
      -- sent_ftp and sent_weight record what was last sent, so an unchanged value is not sent again;
      -- body_next_at says when the FTP and weight are next compared with it.
      CREATE TABLE intervals_connection (
        profile_id    TEXT PRIMARY KEY REFERENCES profiles (id) ON DELETE CASCADE,
        athlete_id    TEXT NOT NULL UNIQUE,
        athlete_name  TEXT NOT NULL,
        api_key       TEXT NOT NULL,
        time_zone     TEXT,
        sent_ftp      INTEGER,
        sent_weight   TEXT,
        body_next_at  TEXT,
        body_attempts INTEGER NOT NULL DEFAULT 0,
        connected_at  TEXT NOT NULL,
        updated_at    TEXT NOT NULL
      ) STRICT;

      -- A rider whose key intervals.icu refused and who has not connected again. It outlives the connection
      -- so the rider is asked to reconnect even when no ride was waiting.
      CREATE TABLE intervals_dropped (
        profile_id TEXT PRIMARY KEY REFERENCES profiles (id) ON DELETE CASCADE,
        dropped_at TEXT NOT NULL,
        -- When the refused connection was made: rides after it are the ones that were to go up by themselves.
        connected_at TEXT NOT NULL
      ) STRICT;

      -- The queue and the receipts in one table, as for Strava: a ride's row says where its upload stands.
      -- A row that is waiting has a next_attempt_at; one that is done or held has none.
      CREATE TABLE intervals_uploads (
        profile_id      TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
        ride_id         TEXT NOT NULL,
        state           TEXT NOT NULL CHECK (state IN ('queued', 'uploaded', 'failed', 'reconnect')),
        activity_id     TEXT,
        attempts        INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TEXT,
        detail          TEXT,
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL,
        PRIMARY KEY (profile_id, ride_id)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX intervals_uploads_due ON intervals_uploads (next_attempt_at) WHERE next_attempt_at IS NOT NULL;
    `,
  },
  {
    id: '0009_intervals_plan',
    sql: `
      -- When a rider's planned workouts are next compared with their intervals.icu calendar, and how many
      -- tries in a row failed.
      ALTER TABLE intervals_connection ADD COLUMN plan_next_at TEXT;
      ALTER TABLE intervals_connection ADD COLUMN plan_attempts INTEGER NOT NULL DEFAULT 0;

      -- Which intervals.icu event stands for which Plan entry. origin 'push': openHammy made the event from its
      -- entry; 'pull': an event from intervals.icu became the entry. sent_key says what was last put in place
      -- (the day and workout), so an unchanged entry is not sent again. state: 'synced'; 'detached' (the event
      -- was deleted on intervals.icu: openHammy keeps its entry and sends no more for it); 'failed' (the entry
      -- could not be sent as it is: it is tried again when it changes).
      CREATE TABLE intervals_events (
        profile_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
        entry_id   TEXT NOT NULL,
        event_id   TEXT,
        origin     TEXT NOT NULL CHECK (origin IN ('push', 'pull')),
        state      TEXT NOT NULL CHECK (state IN ('synced', 'detached', 'failed')),
        sent_key   TEXT,
        detail     TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (profile_id, entry_id)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX intervals_events_event ON intervals_events (profile_id, event_id);

      -- Events on the calendar that openHammy read and could not ride, with the reason, for the list in Plan.
      CREATE TABLE intervals_skipped (
        profile_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
        event_id   TEXT NOT NULL,
        day        TEXT NOT NULL,
        name       TEXT NOT NULL,
        reason     TEXT NOT NULL,
        PRIMARY KEY (profile_id, event_id)
      ) STRICT, WITHOUT ROWID;
    `,
  },
  {
    id: '0010_strava_dropped',
    sql: `
      -- A rider whose connection Strava stopped accepting and who has not connected again or
      -- disconnected. It outlives the connection so the reconnect notice stays and rides ridden
      -- after the original connect are held until the rider reconnects.
      CREATE TABLE strava_dropped (
        profile_id   TEXT PRIMARY KEY REFERENCES profiles (id) ON DELETE CASCADE,
        dropped_at   TEXT NOT NULL,
        connected_at TEXT NOT NULL
      ) STRICT;
    `,
  },
]
