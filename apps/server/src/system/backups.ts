import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Db } from '../db'
import type { Clock } from '../time'
import { timestamp } from '../time'
import { deleteSetting, readSetting, writeSetting } from './settings'

/** The copies kept; older ones are deleted when a new one is made. */
export const BACKUPS_KEPT = 14
/** The hour of the night (server time) a copy is made. */
export const BACKUP_HOUR = 3
export const BACKUPS_FOLDER = 'backups'

const ENABLED = 'backups_nightly'
const SINCE = 'backups_since'
const LAST_AT = 'backups_last_at'
const LAST_FILE = 'backups_last_file'
const FAILED_AT = 'backups_failed_at'
/** After a failed copy the next try waits this long. */
const RETRY_MILLISECONDS = 60 * 60 * 1000
/** How often the clock is looked at. */
const TICK_MILLISECONDS = 60 * 1000

/** "openhammy-2026-11-09.sqlite": the nightly copies, and only those: the copy before a schema change has another name and stays. */
const NIGHTLY_COPY = /^openhammy-\d{4}-\d{2}-\d{2}\.sqlite$/u

export interface BackupStatus {
  readonly enabled: boolean
  /** When the last nightly copy was made, or null when none has been. */
  readonly lastAt: string | null
  readonly lastFile: string | null
  /** Nightly copies in the folder now. */
  readonly count: number
  /** When the next copy is due, or null while the nightly copy is off. */
  readonly nextAt: string | null
  /** The last attempt failed and no copy has been made since. */
  readonly failed: boolean
}

export interface BackupOptions {
  readonly db: Db
  /** The data folder; copies go in its backups/ folder. */
  readonly dataDir: string
  readonly clock: Clock
  /** Where trouble is reported to (the server's log). */
  readonly log?: (line: string) => void
}

/** The local calendar day of `at` as YYYY-MM-DD. */
function localDay(at: Date): string {
  return `${String(at.getFullYear()).padStart(4, '0')}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
}

/** The 03:00 (server time) at or before `at`. */
export function lastBoundary(at: Date): Date {
  const boundary = new Date(at.getTime())
  boundary.setHours(BACKUP_HOUR, 0, 0, 0)
  if (boundary.getTime() > at.getTime()) boundary.setDate(boundary.getDate() - 1)
  return boundary
}

/** The next 03:00 (server time) after `at`. */
export function nextBoundary(at: Date): Date {
  const boundary = lastBoundary(at)
  boundary.setDate(boundary.getDate() + 1)
  return boundary
}

/**
 * The optional nightly copy of the database: when it is on, one consistent copy (`VACUUM INTO`) is
 * made each night at 03:00 server time, named for that day, and the newest 14 are kept. If the server
 * was off at 03:00 the copy is made when it is next running. The household turns it on in Settings.
 */
export class BackupService {
  private readonly db: Db
  private readonly folder: string
  private readonly clock: Clock
  private readonly log: (line: string) => void
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(options: BackupOptions) {
    this.db = options.db
    this.folder = join(options.dataDir, BACKUPS_FOLDER)
    this.clock = options.clock
    this.log = options.log ?? ((line) => console.error(line))
  }

  private nightlyCopies(): string[] {
    try {
      return readdirSync(this.folder).filter((name) => NIGHTLY_COPY.test(name)).sort()
    } catch {
      return []
    }
  }

  enabled(): boolean {
    return readSetting(this.db, ENABLED) === '1'
  }

  status(): BackupStatus {
    const enabled = this.enabled()
    const failedAt = readSetting(this.db, FAILED_AT)
    const lastAt = readSetting(this.db, LAST_AT) ?? null
    return {
      enabled,
      lastAt,
      lastFile: readSetting(this.db, LAST_FILE) ?? null,
      count: this.nightlyCopies().length,
      nextAt: enabled ? timestamp(nextBoundary(this.clock())) : null,
      failed: failedAt !== undefined && (lastAt === null || failedAt > lastAt),
    }
  }

  /** Turns the nightly copy on or off. Turning it on does not copy at once: the first copy is the coming 03:00's. */
  setEnabled(on: boolean): void {
    if (on === this.enabled()) return
    const now = this.clock()
    writeSetting(this.db, ENABLED, on ? '1' : '0', now)
    if (on) {
      writeSetting(this.db, SINCE, timestamp(now), now)
      deleteSetting(this.db, FAILED_AT)
    }
  }

  /** Whether a copy is due: on, a 03:00 has passed since the last copy (or since it was turned on), and the last try did not just fail. */
  isDue(): boolean {
    if (!this.enabled()) return false
    const now = this.clock()
    // With neither a last copy nor a turning-on time (a database edited by hand) the first copy is due at once.
    const lastAt = readSetting(this.db, LAST_AT) ?? ''
    const turnedOnAt = readSetting(this.db, SINCE) ?? ''
    const since = lastAt > turnedOnAt ? lastAt : turnedOnAt
    if (timestamp(lastBoundary(now)) <= since) return false
    const failedAt = readSetting(this.db, FAILED_AT)
    return failedAt === undefined || Date.parse(failedAt) + RETRY_MILLISECONDS <= now.getTime()
  }

  /** Makes the copy if one is due. Returns the file's name when it did. */
  runIfDue(): string | null {
    if (!this.isDue()) return null
    try {
      return this.copyNow()
    } catch (error) {
      writeSetting(this.db, FAILED_AT, timestamp(this.clock()), this.clock())
      this.log(`openHammy: the nightly backup failed: ${error instanceof Error ? error.message : 'unknown error'}`)
      return null
    }
  }

  /** Copies the database to backups/openhammy-<today>.sqlite (replacing today's earlier copy) and trims the folder to the newest 14. */
  copyNow(): string {
    const now = this.clock()
    mkdirSync(this.folder, { recursive: true, mode: 0o700 })
    const name = `openhammy-${localDay(now)}.sqlite`
    const target = join(this.folder, name)
    const partial = `${target}.partial`
    // The copy is written under another name and moved into place, so a copy that is cut short is never taken for a good one.
    rmSync(partial, { force: true })
    try {
      this.db.prepare('VACUUM INTO ?').run(partial)
      renameSync(partial, target)
    } catch (error) {
      rmSync(partial, { force: true })
      throw error
    }
    writeSetting(this.db, LAST_AT, timestamp(now), now)
    writeSetting(this.db, LAST_FILE, name, now)
    deleteSetting(this.db, FAILED_AT)
    for (const old of this.nightlyCopies().slice(0, -BACKUPS_KEPT)) rmSync(join(this.folder, old), { force: true })
    return name
  }

  start(): void {
    if (this.timer !== null) return
    this.runIfDue()
    this.timer = setInterval(() => this.runIfDue(), TICK_MILLISECONDS)
    this.timer.unref()
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }
}
