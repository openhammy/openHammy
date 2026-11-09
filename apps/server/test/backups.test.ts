import Database from 'better-sqlite3'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BACKUPS_KEPT, BackupService, lastBoundary, nextBoundary } from '../src/system/backups'
import { openDatabase } from '../src/db'
import { MIGRATIONS } from '../src/db/migrations'
import { signedInHarness } from './helpers'

/** Server time, as the machine's own clock reads it (the tests do not depend on the machine's zone). */
const at = (month: number, day: number, hour = 0, minute = 0, second = 0): Date => new Date(2026, month - 1, day, hour, minute, second)

async function setup(start: Date = at(11, 8, 14, 0)) {
  const h = await signedInHarness()
  h.clock.now = start
  const folder = join(h.config.dataDir, 'backups')
  const files = (): string[] => (existsSync(folder) ? readdirSync(folder).sort() : [])
  const set = (date: Date): void => {
    h.clock.now = date
  }
  return { h, folder, files, set }
}

describe('the 03:00 boundaries', () => {
  it('are the last and the next 03:00 of server time', () => {
    expect(lastBoundary(at(11, 8, 14, 0))).toEqual(at(11, 8, 3, 0))
    expect(lastBoundary(at(11, 8, 2, 59, 59))).toEqual(at(11, 7, 3, 0))
    expect(lastBoundary(at(11, 8, 3, 0))).toEqual(at(11, 8, 3, 0))
    expect(nextBoundary(at(11, 8, 14, 0))).toEqual(at(11, 9, 3, 0))
    expect(nextBoundary(at(11, 8, 3, 0))).toEqual(at(11, 9, 3, 0))
    expect(nextBoundary(at(11, 8, 1, 0))).toEqual(at(11, 8, 3, 0))
  })
})

describe('the nightly copy', () => {
  it('is off by default and makes no copy', async () => {
    const { h, files, set } = await setup()
    expect(h.backups.status()).toMatchObject({ enabled: false, lastAt: null, count: 0, nextAt: null, failed: false })
    set(at(11, 9, 3, 30))
    expect(h.backups.runIfDue()).toBeNull()
    expect(files()).toEqual([])
  })

  it('is turned on by the household, and does not copy until the coming 03:00', async () => {
    const { h, files, set } = await setup()
    const reply = await h.as('PATCH', '/api/system', { nightly_backups: true })
    expect(reply.status).toBe(200)
    expect(reply.body.backups).toMatchObject({ enabled: true, last_at: null, count: 0, failed: false })
    expect(Date.parse(reply.body.backups.next_at)).toBe(at(11, 9, 3, 0).getTime())
    set(at(11, 9, 2, 59))
    expect(h.backups.runIfDue()).toBeNull()
    expect(files()).toEqual([])
    set(at(11, 9, 3, 0))
    expect(h.backups.runIfDue()).toBe('openhammy-2026-11-09.sqlite')
    expect(files()).toEqual(['openhammy-2026-11-09.sqlite'])
  })

  it('copies the whole database, readable on its own, and says when', async () => {
    const { h, folder, set } = await setup()
    await h.rider('Anna')
    h.backups.setEnabled(true)
    set(at(11, 9, 3, 0, 20))
    h.backups.runIfDue()
    const copy = new Database(join(folder, 'openhammy-2026-11-09.sqlite'), { readonly: true })
    expect(copy.prepare('SELECT name FROM profiles').all()).toEqual([{ name: 'Anna' }])
    expect(copy.prepare('SELECT COUNT(*) AS n FROM household').get()).toEqual({ n: 1 })
    copy.close()
    const status = (await h.as('GET', '/api/system')).body.backups
    expect(status).toMatchObject({ enabled: true, last_file: 'openhammy-2026-11-09.sqlite', count: 1 })
    expect(Date.parse(status.last_at)).toBe(at(11, 9, 3, 0, 20).getTime())
    expect(Date.parse(status.next_at)).toBe(at(11, 10, 3, 0).getTime())
  })

  it('makes one copy a night, however often it looks', async () => {
    const { h, files, set } = await setup()
    h.backups.setEnabled(true)
    set(at(11, 9, 3, 0))
    expect(h.backups.runIfDue()).not.toBeNull()
    for (const [hour, minute] of [[3, 1], [9, 0], [23, 59]] as const) {
      set(at(11, 9, hour, minute))
      expect(h.backups.runIfDue()).toBeNull()
    }
    set(at(11, 10, 3, 0))
    expect(h.backups.runIfDue()).toBe('openhammy-2026-11-10.sqlite')
    expect(files()).toEqual(['openhammy-2026-11-09.sqlite', 'openhammy-2026-11-10.sqlite'])
  })

  it('catches up when the server was off at 03:00, with one copy and not one per missed night', async () => {
    const { h, files, set } = await setup()
    h.backups.setEnabled(true)
    set(at(11, 9, 3, 0))
    h.backups.runIfDue()
    set(at(11, 13, 8, 15))
    expect(h.backups.runIfDue()).toBe('openhammy-2026-11-13.sqlite')
    expect(files()).toEqual(['openhammy-2026-11-09.sqlite', 'openhammy-2026-11-13.sqlite'])
  })

  it('keeps the newest 14 copies and deletes older ones', async () => {
    const { h, files, set } = await setup(at(10, 1, 12, 0))
    h.backups.setEnabled(true)
    for (let night = 0; night < 20; night += 1) {
      set(at(10, 2 + night, 3, 0))
      h.backups.runIfDue()
    }
    const kept = files()
    expect(kept).toHaveLength(BACKUPS_KEPT)
    expect(kept[0]).toBe('openhammy-2026-10-08.sqlite')
    expect(kept.at(-1)).toBe('openhammy-2026-10-21.sqlite')
    expect(h.backups.status().count).toBe(BACKUPS_KEPT)
  })

  it('leaves the copy made before a schema change alone when it trims', async () => {
    const { h, folder, files, set } = await setup(at(10, 1, 12, 0))
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'openhammy-before-0004_later-2026-09-01.sqlite'), 'x')
    h.backups.setEnabled(true)
    for (let night = 0; night < 16; night += 1) {
      set(at(10, 2 + night, 3, 0))
      h.backups.runIfDue()
    }
    expect(files()).toContain('openhammy-before-0004_later-2026-09-01.sqlite')
    expect(files().filter((name) => !name.includes('before'))).toHaveLength(BACKUPS_KEPT)
  })

  it('replaces the same day’s copy when asked for another, and leaves no half-written file', async () => {
    const { h, files, set } = await setup()
    h.backups.setEnabled(true)
    set(at(11, 9, 5, 0))
    h.backups.copyNow()
    await h.rider('Anna')
    h.backups.copyNow()
    expect(files()).toEqual(['openhammy-2026-11-09.sqlite'])
  })

  it('stops when turned off, and starts counting again from the turning on', async () => {
    const { h, files, set } = await setup()
    h.backups.setEnabled(true)
    expect((await h.as('PATCH', '/api/system', { nightly_backups: false })).body.backups).toMatchObject({ enabled: false, next_at: null })
    set(at(11, 9, 3, 30))
    expect(h.backups.runIfDue()).toBeNull()
    h.backups.setEnabled(true)
    set(at(11, 9, 18, 0))
    expect(h.backups.runIfDue()).toBeNull()
    set(at(11, 10, 3, 0))
    expect(h.backups.runIfDue()).not.toBeNull()
    expect(files()).toHaveLength(1)
  })

  it('does not copy at once when turned back on after an earlier copy, but waits for the coming 03:00', async () => {
    const { h, files, set } = await setup(at(10, 31, 14, 0))
    h.backups.setEnabled(true)
    set(at(11, 1, 3, 0))
    expect(h.backups.runIfDue()).toBe('openhammy-2026-11-01.sqlite')
    set(at(11, 2, 12, 0))
    h.backups.setEnabled(false)
    set(at(11, 9, 14, 0))
    h.backups.setEnabled(true)
    expect(h.backups.runIfDue()).toBeNull()
    set(at(11, 9, 14, 1))
    expect(h.backups.runIfDue()).toBeNull()
    set(at(11, 10, 2, 59))
    expect(h.backups.runIfDue()).toBeNull()
    set(at(11, 10, 3, 0))
    expect(h.backups.runIfDue()).toBe('openhammy-2026-11-10.sqlite')
    expect(files()).toEqual(['openhammy-2026-11-01.sqlite', 'openhammy-2026-11-10.sqlite'])
  })

  it('reports a failed copy, tries again an hour later and says so when it works', async () => {
    const { h, folder, files, set } = await setup()
    h.backups.setEnabled(true)
    // A file where the folder should be makes the copy impossible.
    writeFileSync(join(h.config.dataDir, 'backups'), 'in the way')
    set(at(11, 9, 3, 0))
    expect(h.backups.runIfDue()).toBeNull()
    expect(h.backups.status()).toMatchObject({ failed: true, count: 0 })
    set(at(11, 9, 3, 30))
    expect(h.backups.isDue()).toBe(false)
    rmSync(folder, { force: true })
    set(at(11, 9, 4, 1))
    expect(h.backups.isDue()).toBe(true)
    expect(h.backups.runIfDue()).toBe('openhammy-2026-11-09.sqlite')
    expect(h.backups.status()).toMatchObject({ failed: false, count: 1 })
    expect(files()).toEqual(['openhammy-2026-11-09.sqlite'])
  })

  it('takes only booleans from the household, and something to change', async () => {
    const { h } = await setup()
    for (const body of [{}, { nightly_backups: 'yes' }, { update_check: 1 }, { unknown: true }]) {
      expect((await h.as('PATCH', '/api/system', body)).status).toBe(400)
    }
    expect(h.backups.enabled()).toBe(false)
    expect((await h.call('PATCH', '/api/system', { body: { nightly_backups: true } })).status).toBe(401)
  })

  it('copies at once when it was switched on with no time recorded, as in a database edited by hand', async () => {
    const { h, files, set } = await setup()
    h.db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('backups_nightly', '1', 'x')").run()
    set(at(11, 9, 5, 0))
    expect(h.backups.runIfDue()).toBe('openhammy-2026-11-09.sqlite')
    expect(files()).toEqual(['openhammy-2026-11-09.sqlite'])
  })

  it('does nothing to the database it copies', async () => {
    const { h, set } = await setup()
    h.backups.setEnabled(true)
    const before = h.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()
    set(at(11, 9, 3, 0))
    h.backups.runIfDue()
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual(before)
  })
})

describe('the copy before a schema change', () => {
  it('is kept in backups/ before any step runs on a database that has data, and the nightly service leaves it be', () => {
    const dir = mkdtempSync(join(tmpdir(), 'openhammy-data-'))
    const first = openDatabase(dir, { migrations: MIGRATIONS.slice(0, 1), now: () => new Date('2026-12-01T12:00:00Z') })
    first.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('k', 'v', 'now')").run()
    first.close()
    const second = openDatabase(dir, { now: () => new Date('2026-12-02T12:00:00Z') })
    expect(readdirSync(join(dir, 'backups'))).toEqual(['openhammy-before-0002_rides-2026-12-02.sqlite'])
    const copy = new Database(join(dir, 'backups', 'openhammy-before-0002_rides-2026-12-02.sqlite'), { readonly: true })
    expect(copy.prepare("SELECT value FROM settings WHERE key = 'k'").get()).toEqual({ value: 'v' })
    expect(copy.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get()).toEqual({ n: 1 })
    copy.close()
    const service = new BackupService({ db: second, dataDir: dir, clock: () => new Date(2026, 11, 3, 3, 0), log: () => undefined })
    service.setEnabled(true)
    expect(service.status().count).toBe(0)
    second.close()
  })
})
