import { RELEASES_URL_PREFIX } from '@openhammy/domain'
import type { Db } from '../db'
import type { Clock } from '../time'
import { timestamp } from '../time'
import { readSetting, writeSetting } from './settings'

/** The one address openHammy asks about new versions. */
export const LATEST_RELEASE_URL = 'https://api.github.com/repos/openhammy/openHammy/releases/latest'

const ENABLED = 'update_check'
const VERSION_KEY = 'update_latest_version'
const URL_KEY = 'update_latest_url'
const CHECKED_AT = 'update_checked_at'
const ATTEMPT_AT = 'update_attempt_at'
const ATTEMPT_OK = 'update_attempt_ok'
const DAY_MILLISECONDS = 24 * 60 * 60 * 1000
/** After a check that failed, the next try waits this long. */
const RETRY_MILLISECONDS = 60 * 60 * 1000
const TICK_MILLISECONDS = 60 * 60 * 1000
const TIMEOUT_MILLISECONDS = 10_000
const MAXIMUM_ANSWER_BYTES = 2_000_000

export interface UpdateStatus {
  readonly enabled: boolean
  /** The newest version seen on GitHub, or null when none has been seen. */
  readonly latestVersion: string | null
  /** Where that version is described: GitHub's own release page. */
  readonly releaseUrl: string | null
  /** The newest version is newer than the one running. */
  readonly available: boolean
  readonly checkedAt: string | null
}

export interface UpdateOptions {
  readonly db: Db
  readonly clock: Clock
  /** The version running. */
  readonly current: string
  /** The `fetch` the call goes through; tests hand in a stand-in for GitHub. */
  readonly send?: typeof fetch
  readonly log?: (line: string) => void
}

type Triple = readonly [number, number, number]

/** "1.3.0" or "v1.3.0" as numbers; anything else (a pre-release, a word) is not a version this compares. */
export function parseVersion(text: unknown): Triple | null {
  if (typeof text !== 'string') return null
  const match = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/u.exec(text.trim())
  return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function isNewer(candidate: Triple, current: Triple): boolean {
  for (let index = 0; index < 3; index += 1) {
    if (candidate[index]! !== current[index]!) return candidate[index]! > current[index]!
  }
  return false
}

/** `page` if it is an address on this project's GitHub page, as the browser would read it; otherwise null. */
function ownReleasePage(page: unknown): string | null {
  if (typeof page !== 'string' || !URL.canParse(page)) return null
  const url = new URL(page)
  return url.href.startsWith(RELEASES_URL_PREFIX) && url.search === '' && url.hash === '' ? url.href : null
}

const versionText = (version: Triple): string => version.join('.')

/**
 * The update check: once a day the server asks GitHub for the newest release and keeps its number, for
 * Settings to show. It is the only call openHammy makes besides the household's own Strava app and each rider's own intervals.icu account. Nothing about
 * the household is sent; the browser never makes the call. The household can turn it off in Settings.
 */
export class UpdateChecker {
  private readonly db: Db
  private readonly clock: Clock
  private readonly current: string
  private readonly send: typeof fetch
  private readonly log: (line: string) => void
  private timer: ReturnType<typeof setInterval> | null = null
  private checking = false

  constructor(options: UpdateOptions) {
    this.db = options.db
    this.clock = options.clock
    this.current = options.current
    this.send = options.send ?? ((input, init) => fetch(input, init))
    this.log = options.log ?? ((line) => console.error(line))
  }

  enabled(): boolean {
    return readSetting(this.db, ENABLED) !== '0'
  }

  setEnabled(on: boolean): void {
    if (on !== this.enabled()) writeSetting(this.db, ENABLED, on ? '1' : '0', this.clock())
  }

  status(): UpdateStatus {
    const latest = parseVersion(readSetting(this.db, VERSION_KEY))
    const running = parseVersion(this.current)
    return {
      enabled: this.enabled(),
      latestVersion: latest === null ? null : versionText(latest),
      releaseUrl: latest === null ? null : (readSetting(this.db, URL_KEY) ?? null),
      available: latest !== null && running !== null && isNewer(latest, running),
      checkedAt: readSetting(this.db, CHECKED_AT) ?? null,
    }
  }

  /** Whether a check is due: on, nobody is waiting on a check already, and the last try was a day ago (an hour, if it failed). */
  isDue(): boolean {
    if (!this.enabled()) return false
    // The first check waits for the household to exist: until then nobody has been able to see or turn off the setting.
    if (this.db.prepare('SELECT 1 FROM household').get() === undefined) return false
    const attempt = readSetting(this.db, ATTEMPT_AT)
    if (attempt === undefined) return true
    const wait = readSetting(this.db, ATTEMPT_OK) === '1' ? DAY_MILLISECONDS : RETRY_MILLISECONDS
    return Date.parse(attempt) + wait <= this.clock().getTime()
  }

  /** Asks GitHub if a check is due. Returns whether it asked. */
  async checkIfDue(): Promise<boolean> {
    if (this.checking || !this.isDue()) return false
    this.checking = true
    try {
      await this.check()
    } finally {
      this.checking = false
    }
    return true
  }

  private async check(): Promise<void> {
    const at = this.clock()
    writeSetting(this.db, ATTEMPT_AT, timestamp(at), at)
    writeSetting(this.db, ATTEMPT_OK, '0', at)
    try {
      const response = await this.send(LATEST_RELEASE_URL, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': `openHammy/${this.current}`, 'X-GitHub-Api-Version': '2022-11-28' },
        signal: AbortSignal.timeout(TIMEOUT_MILLISECONDS),
      })
      if (response.status === 404) {
        // GitHub answers 404 while the project has published no release at all. That is not a failure: say nothing,
        // remember the answer, and ask again tomorrow instead of every hour.
        writeSetting(this.db, ATTEMPT_OK, '1', at)
        return
      }
      if (!response.ok) throw new Error(`GitHub answered ${response.status}`)
      const bytes = await response.arrayBuffer()
      if (bytes.byteLength > MAXIMUM_ANSWER_BYTES) throw new Error('the answer was too large')
      const release = JSON.parse(new TextDecoder().decode(bytes)) as unknown
      if (typeof release !== 'object' || release === null) throw new Error('the answer was not a release')
      const { tag_name: tag, html_url: page, draft, prerelease } = release as Record<string, unknown>
      const version = parseVersion(tag)
      if (version === null || draft === true || prerelease === true) throw new Error('the newest release has no version number openHammy reads')
      // GitHub's page for the release, only if it really is one of this project's; otherwise the list of releases.
      const url = ownReleasePage(page) ?? `${RELEASES_URL_PREFIX}releases/tag/v${versionText(version)}`
      const now = this.clock()
      writeSetting(this.db, VERSION_KEY, versionText(version), now)
      writeSetting(this.db, URL_KEY, url, now)
      writeSetting(this.db, CHECKED_AT, timestamp(now), now)
      writeSetting(this.db, ATTEMPT_OK, '1', now)
    } catch (error) {
      this.log(`openHammy: could not check for a new version: ${error instanceof Error ? error.message : 'unknown error'}`)
    }
  }

  start(): void {
    if (this.timer !== null) return
    void this.checkIfDue()
    this.timer = setInterval(() => void this.checkIfDue(), TICK_MILLISECONDS)
    this.timer.unref()
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }
}
