import { workoutToJSON, makeWorkout, steady } from '@openhammy/domain'
import type { Hono } from 'hono'
import { type AppEnv, createApp } from '../src/app'
import { RateLimiter } from '../src/auth/rateLimit'
import { SESSION_COOKIE } from '../src/auth/sessions'
import type { Config } from '../src/config'
import { type Db, openMemoryDatabase } from '../src/db'
import { IntervalsService } from '../src/intervals/service'
import { StravaService } from '../src/strava/service'
import { BackupService } from '../src/system/backups'
import { UpdateChecker } from '../src/system/updates'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FakeGithub } from './fakeGithub'
import { FakeIntervals } from './fakeIntervals'
import { FakeStrava } from './fakeStrava'

export const PASSWORD = 'correct horse battery'

export class TestClock {
  now = new Date('2026-11-08T10:00:00.000Z')
  readonly read = (): Date => new Date(this.now.getTime())
  advance(milliseconds: number): void {
    this.now = new Date(this.now.getTime() + milliseconds)
  }
}

export interface Harness {
  readonly app: Hono<AppEnv>
  readonly db: Db
  readonly clock: TestClock
  readonly config: Config
  /** The Strava service, talking to `strava` below instead of to Strava. */
  readonly stravaService: StravaService
  /** The stand-in for Strava the server's calls go to. */
  readonly strava: FakeStrava
  /** The intervals.icu service, talking to `intervals` below instead of to intervals.icu. */
  readonly intervalsService: IntervalsService
  /** The stand-in for intervals.icu the server's calls go to. */
  readonly intervals: FakeIntervals
  /** The nightly backups, working in `config.dataDir` (a folder of its own). */
  readonly backups: BackupService
  /** The update check, talking to `github` below instead of to GitHub. */
  readonly updates: UpdateChecker
  readonly github: FakeGithub
  /** What the update check wrote to the server log. */
  readonly logged: string[]
  /** Sends a request as a same-origin page would (Sec-Fetch-Site: same-origin) unless `headers` say otherwise. */
  readonly call: (method: string, path: string, options?: CallOptions) => Promise<Reply>
  /** Creates the household and returns the signed-in cookie. */
  readonly signedUp: () => Promise<string>
  /** Signs in with the household password and returns a new cookie. */
  readonly signIn: (address?: string) => Promise<string>
}

export interface CallOptions {
  readonly body?: unknown
  readonly cookie?: string
  readonly headers?: Record<string, string>
  /** The socket address of the connection. */
  readonly peer?: string
  /** A body of bytes, sent as they are (a ride's samples). */
  readonly bytes?: Uint8Array
  /** Leave Sec-Fetch-Site and Origin out, as a script or a foreign page would. */
  readonly bare?: boolean
}

export interface Reply {
  readonly status: number
  readonly body: any
  /** The body as it came. */
  readonly bytes: Uint8Array
  readonly headers: Headers
  readonly setCookies: string[]
}

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    dataDir: '/nonexistent',
    webDir: '/nonexistent',
    host: '127.0.0.1',
    port: 0,
    localPort: 8080,
    allowedOrigins: [],
    trustedProxies: ['loopback'],
    // A tiny cost keeps the tests fast; the format carries its own cost.
    scryptCost: 16,
    stravaUrl: 'https://strava.test',
    intervalsUrl: 'https://intervals.test',
    tls: null,
    ...overrides,
  }
}

export function harness(options: { config?: Partial<Config>; headerRules?: Parameters<typeof createApp>[0]['headerRules'] } = {}): Harness {
  const db = openMemoryDatabase()
  const clock = new TestClock()
  const config = testConfig({ dataDir: mkdtempSync(join(tmpdir(), 'openhammy-test-')), ...options.config })
  const strava = new FakeStrava({ now: () => Math.floor(clock.now.getTime() / 1000) })
  const stravaService = new StravaService({ db, clock: clock.read, url: config.stravaUrl, send: strava.fetch })
  const intervals = new FakeIntervals()
  const intervalsService = new IntervalsService({ db, clock: clock.read, url: config.intervalsUrl, send: intervals.fetch })
  const github = new FakeGithub()
  const backups = new BackupService({ db, dataDir: config.dataDir, clock: clock.read, log: () => undefined })
  const logged: string[] = []
  const updates = new UpdateChecker({ db, clock: clock.read, current: '1.2.0', send: github.fetch, log: (line) => logged.push(line) })
  const app = createApp({
    db,
    config,
    clock: clock.read,
    strava: stravaService,
    intervals: intervalsService,
    backups,
    updates,
    limiter: new RateLimiter(5, 60_000, () => clock.now.getTime()),
    headerRules: options.headerRules ?? [],
  })

  const call: Harness['call'] = async (method, path, callOptions = {}) => {
    const headers = new Headers(callOptions.headers)
    if (!callOptions.bare && !headers.has('sec-fetch-site') && !headers.has('origin')) headers.set('sec-fetch-site', 'same-origin')
    if (callOptions.cookie !== undefined) headers.set('cookie', callOptions.cookie)
    let body: string | ArrayBuffer | undefined
    if (callOptions.bytes !== undefined) {
      body = callOptions.bytes.buffer.slice(callOptions.bytes.byteOffset, callOptions.bytes.byteOffset + callOptions.bytes.byteLength) as ArrayBuffer
    } else if (callOptions.body !== undefined) {
      body = JSON.stringify(callOptions.body)
      headers.set('content-type', 'application/json')
    }
    const env = { incoming: { socket: { remoteAddress: callOptions.peer ?? '198.51.100.7' } } }
    const response = await app.request(`http://openhammy.test${path}`, { method, headers, ...(body === undefined ? {} : { body }) }, env)
    const bytes = new Uint8Array(await response.arrayBuffer())
    const text = new TextDecoder().decode(bytes)
    let parsed: unknown = text
    try {
      parsed = text === '' ? null : JSON.parse(text)
    } catch {
      // not JSON
    }
    return { status: response.status, body: parsed, bytes, headers: response.headers, setCookies: response.headers.getSetCookie() }
  }

  const cookieOf = (reply: Reply): string => {
    const set = reply.setCookies.find((line) => line.startsWith(`${SESSION_COOKIE}=`))
    if (set === undefined) throw new Error(`no session cookie in reply (${reply.status} ${JSON.stringify(reply.body)})`)
    return set.split(';')[0]!
  }

  return {
    app,
    db,
    clock,
    config,
    stravaService,
    strava,
    intervalsService,
    intervals,
    backups,
    updates,
    github,
    logged,
    call,
    signedUp: async () => cookieOf(await call('POST', '/api/auth/household', { body: { password: PASSWORD } })),
    signIn: async (address) => cookieOf(await call('POST', '/api/auth/sign-in', { body: { password: PASSWORD }, ...(address === undefined ? {} : { peer: address }) })),
  }
}

/** A harness whose household exists, with one signed-in browser and a helper that sends its cookie. */
export interface SignedIn extends Harness {
  readonly cookie: string
  /** A request from the signed-in browser. */
  readonly as: (method: string, path: string, body?: unknown) => Promise<Reply>
  /** Adds a rider and returns its id. */
  readonly rider: (name?: string) => Promise<string>
}

export async function signedInHarness(options: Parameters<typeof harness>[0] = {}): Promise<SignedIn> {
  const h = harness(options)
  const cookie = await h.signedUp()
  const as: SignedIn['as'] = (method, path, body) => h.call(method, path, { cookie, ...(body === undefined ? {} : { body }) })
  return {
    ...h,
    cookie,
    as,
    rider: async (name = 'Anna') => {
      const id = crypto.randomUUID()
      const reply = await as('POST', '/api/profiles', { id, name })
      if (reply.status !== 201) throw new Error(`could not add a rider: ${reply.status} ${JSON.stringify(reply.body)}`)
      return id
    },
  }
}

/** A workout document the server accepts. */
export const workoutDocument = (seconds = 600): unknown => workoutToJSON(makeWorkout([steady(seconds, 0.6)], 'relative'))
