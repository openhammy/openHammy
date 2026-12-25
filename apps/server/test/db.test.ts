import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MIGRATIONS } from '../src/db/migrations'
import { DATABASE_FILE, headSeq, nextSeq, openDatabase, openMemoryDatabase, schemaVersion } from '../src/db'

const tables = (db: ReturnType<typeof openMemoryDatabase>): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map((row) => row.name)

describe('the database', () => {
  it('has a table for everything', () => {
    const db = openMemoryDatabase()
    expect(tables(db)).toEqual(
      ['access_tokens', 'ai_audit', 'ai_changes', 'ai_ftp_suggestions', 'collections', 'counters', 'ftp_entries', 'ftp_test_decisions', 'household', 'intervals_connection', 'intervals_dropped', 'intervals_events', 'intervals_skipped', 'intervals_uploads', 'plan_entries', 'profile_details', 'profiles', 'ride_sample_uploads', 'ride_samples', 'rides', 'schema_migrations', 'sessions', 'settings', 'strava_connection', 'strava_dropped', 'strava_oauth_states', 'strava_uploads', 'workouts'].sort(),
    )
    expect(schemaVersion(db)).toBe('0010_strava_dropped')
  })

  it('creates the data folder and the file on first run, in WAL mode with foreign keys on', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'openhammy-data-')), 'nested', 'data')
    const db = openDatabase(dir)
    expect(existsSync(join(dir, DATABASE_FILE))).toBe(true)
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal')
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
    db.close()
  })

  it('opens an existing database again without touching it or copying it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'openhammy-data-'))
    openDatabase(dir).close()
    const again = openDatabase(dir)
    expect(again.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get()).toEqual({ n: MIGRATIONS.length })
    again.close()
    expect(existsSync(join(dir, 'backups'))).toBe(false)
  })

  it('keeps a copy in backups/ before a new step runs on a database that has data, then runs it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'openhammy-data-'))
    const first = openDatabase(dir)
    first.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('kept', 'yes', 'now')").run()
    first.close()

    const next = { id: '0011_later', sql: 'CREATE TABLE later (id TEXT PRIMARY KEY) STRICT;' }
    const upgraded = openDatabase(dir, { migrations: [...MIGRATIONS, next], now: () => new Date('2026-12-01T10:00:00Z') })
    expect(schemaVersion(upgraded)).toBe('0011_later')
    expect(tables(upgraded)).toContain('later')
    upgraded.close()

    const copies = readdirSync(join(dir, 'backups'))
    expect(copies).toEqual(['openhammy-before-0011_later-2026-12-01.sqlite'])
  })

  it('a failed step leaves no half-applied schema', () => {
    const dir = mkdtempSync(join(tmpdir(), 'openhammy-data-'))
    openDatabase(dir).close()
    const broken = { id: '0005_broken', sql: 'CREATE TABLE half (id TEXT); THIS IS NOT SQL;' }
    expect(() => openDatabase(dir, { migrations: [...MIGRATIONS, broken] })).toThrow()
    const db = openDatabase(dir)
    expect(tables(db)).not.toContain('half')
    expect(schemaVersion(db)).toBe('0010_strava_dropped')
    db.close()
  })

  it('hands out one counter to every write', () => {
    const db = openMemoryDatabase()
    expect(headSeq(db)).toBe(0)
    expect([nextSeq(db), nextSeq(db), nextSeq(db)]).toEqual([1, 2, 3])
    expect(headSeq(db)).toBe(3)
  })

  it('removes a rider’s data with the rider', () => {
    const db = openMemoryDatabase()
    db.prepare("INSERT INTO profiles (id, slot, name, name_key, created_at, seq) VALUES ('p', 1, 'Anna', 'anna', 'now', 1)").run()
    db.prepare("INSERT INTO ftp_entries (profile_id, id, entry_date, watts, created_at, seq) VALUES ('p', 'e', 'now', 250, 'now', 2)").run()
    db.prepare("INSERT INTO workouts (profile_id, id, revision, name, focus, detail, document, created_at, updated_at, seq) VALUES ('p', 'w', 1, 'n', 'f', 'd', '{}', 'now', 'now', 3)").run()
    db.prepare("INSERT INTO rides (profile_id, id, created_at, deleted_at, seq) VALUES ('p', 'r', 'now', 'now', 4)").run()
    db.prepare("INSERT INTO ride_samples (profile_id, ride_id, sha256, sample_count, data, created_at) VALUES ('p', 's', ?, 1, x'00', 'now')").run('a'.repeat(64))
    db.prepare("DELETE FROM profiles WHERE id = 'p'").run()
    expect(db.prepare('SELECT COUNT(*) AS n FROM ftp_entries').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT COUNT(*) AS n FROM workouts').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT COUNT(*) AS n FROM rides').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT COUNT(*) AS n FROM ride_samples').get()).toEqual({ n: 0 })
  })

  it('refuses data that breaks the schema’s own checks', () => {
    const db = openMemoryDatabase()
    const insert = (slot: number, key: string) => () =>
      db.prepare("INSERT INTO profiles (id, slot, name, name_key, created_at, seq) VALUES (?, ?, 'x', ?, 'now', 1)").run(`id-${slot}-${key}`, slot, key)
    expect(insert(1, 'a')).not.toThrow()
    expect(insert(1, 'b')).toThrow() // slot taken
    expect(insert(2, 'a')).toThrow() // name taken
    expect(insert(0, 'c')).toThrow() // no slot 0
    expect(() => db.prepare("INSERT INTO ftp_entries (profile_id, id, entry_date, watts, created_at, seq) VALUES ('id-1-a', 'e', 'now', 49, 'now', 1)").run()).toThrow() // watts under 50
  })
})
