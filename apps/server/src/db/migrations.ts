// The schema, as numbered steps. A step that has run is never edited: change the schema with a new
// step at the end. Phase 2 adds `rides` and `ride_samples`, Phase 4 the Strava tables, as steps 0002
// and later; nothing here has to change for them.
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
]
