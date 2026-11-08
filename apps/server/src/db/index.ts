import Database from 'better-sqlite3'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { MIGRATIONS, type Migration } from './migrations'

export type Db = Database.Database

export const DATABASE_FILE = 'openhammy.sqlite'

export interface OpenOptions {
  readonly migrations?: readonly Migration[]
  /** A file name suffix for the copy taken before a migration runs on existing data. */
  readonly now?: () => Date
}

/**
 * Opens the household's database (creating the data folder and the file on first run) and brings
 * its schema up to date. When a step is about to run on a database that already has data, a copy of
 * it is kept first in backups/.
 */
export function openDatabase(dataDir: string, options: OpenOptions = {}): Db {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  return open(join(dataDir, DATABASE_FILE), dataDir, options)
}

/** An in-memory database with the schema, for tests. */
export function openMemoryDatabase(migrations: readonly Migration[] = MIGRATIONS): Db {
  return open(':memory:', null, { migrations })
}

function open(file: string, dataDir: string | null, options: OpenOptions): Db {
  const db = new Database(file)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')
  db.pragma('synchronous = NORMAL')
  migrate(db, dataDir, options.migrations ?? MIGRATIONS, options.now ?? (() => new Date()))
  return db
}

function migrate(db: Db, dataDir: string | null, migrations: readonly Migration[], now: () => Date): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL) STRICT')
  const applied = new Set((db.prepare('SELECT id FROM schema_migrations').all() as { id: string }[]).map((row) => row.id))
  const pending = migrations.filter((migration) => !applied.has(migration.id))
  if (pending.length === 0) return
  if (applied.size > 0 && dataDir !== null) backupBeforeMigrating(db, dataDir, pending[0]!.id, now())
  for (const migration of pending) {
    db.transaction(() => {
      db.exec(migration.sql)
      db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(migration.id, now().toISOString())
    }).immediate()
  }
}

function backupBeforeMigrating(db: Db, dataDir: string, nextId: string, now: Date): void {
  const backups = join(dataDir, 'backups')
  mkdirSync(backups, { recursive: true, mode: 0o700 })
  const target = join(backups, `openhammy-before-${nextId}-${now.toISOString().slice(0, 10)}.sqlite`)
  if (existsSync(target)) return
  db.prepare('VACUUM INTO ?').run(target)
}

/** The latest step the database has been brought to. */
export function schemaVersion(db: Db): string {
  const row = db.prepare('SELECT id FROM schema_migrations ORDER BY id DESC LIMIT 1').get() as { id: string } | undefined
  return row?.id ?? ''
}

/** Hands out the next number of the global write counter. Call it inside the write's transaction. */
export function nextSeq(db: Db): number {
  const row = db.prepare("UPDATE counters SET value = value + 1 WHERE name = 'seq' RETURNING value").get() as { value: number }
  return row.value
}

/** The counter's current value: the seq of the latest write. */
export function headSeq(db: Db): number {
  const row = db.prepare("SELECT value FROM counters WHERE name = 'seq'").get() as { value: number }
  return row.value
}
