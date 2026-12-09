import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { registerAccessTokenRoutes } from './ai/routes'
import { RateLimiter } from './auth/rateLimit'
import { gzipJson } from './compression'
import { registerAuthRoutes } from './auth/routes'
import { type Session } from './auth/sessions'
import { readSession } from './auth/context'
import type { Config } from './config'
import { type Db, headSeq } from './db'
import { ApiError } from './errors'
import { registerMcpRoute } from './mcp/route'
import { csrf } from './security/csrf'
import { registerIntervalsRoutes } from './intervals/routes'
import { IntervalsService } from './intervals/service'
import { registerStravaRoutes } from './strava/routes'
import { StravaService } from './strava/service'
import { type HeaderRule, loadHeaderRules, securityHeaders } from './security/headers'
import { serveWebApp } from './static'
import { MAXIMUM_SAMPLES_BYTES } from './sync/rides'
import { registerProfileRoutes } from './sync/routes'
import { BackupService } from './system/backups'
import { registerSystemRoutes } from './system/routes'
import { UpdateChecker } from './system/updates'
import { VERSION } from './version'
import type { Clock } from './time'

export interface AppEnv {
  Variables: { session: Session }
}

/** What every route works with. */
export interface Services {
  readonly db: Db
  readonly config: Config
  readonly clock: Clock
  /** The sign-in guess limit: 5 attempts a minute per address. */
  readonly limiter: RateLimiter
  readonly newId: () => string
  /** The household's Strava app, each rider's connection and the upload queue. */
  readonly strava: StravaService
  /** Each rider's intervals.icu connection (their own API key), the upload queue and the FTP and weight sync. */
  readonly intervals: IntervalsService
  /** The optional nightly copy of the database. */
  readonly backups: BackupService
  /** The once-a-day look for a newer release. */
  readonly updates: UpdateChecker
  /** What an AI app may ask through /mcp: 600 calls a minute for each access token, which stops a loop that has run away and not a real piece of work. */
  readonly aiLimiter: RateLimiter
  /** The tries at /mcp with no valid token: 20 a minute for each address, apart from the sign-in limit. */
  readonly badTokenLimiter: RateLimiter
}

export interface AppOptions {
  readonly db: Db
  readonly config: Config
  readonly clock?: Clock
  readonly limiter?: RateLimiter
  /** The Strava service; the server hands in the one whose worker it starts, and tests one that talks to a stand-in. */
  readonly strava?: StravaService
  /** The intervals.icu service; the server hands in the one whose worker it starts, and tests one that talks to a stand-in. */
  readonly intervals?: IntervalsService
  /** The nightly backups and the update check; the server hands in the ones whose timers it starts. */
  readonly backups?: BackupService
  readonly updates?: UpdateChecker
  /** Header rules for the web app; read from the web folder's _headers when left out. */
  readonly headerRules?: readonly HeaderRule[]
}

/** The largest JSON body the API takes: a 1 MB document plus its envelope. */
const MAXIMUM_BODY_BYTES = 1_500_000
/** A ride's row carries three documents of up to 1 MB each. */
const MAXIMUM_RIDE_BODY_BYTES = 3_500_000
const tooLarge = () => new Response(JSON.stringify({ error: { code: 'body_too_large' } }), { status: 413, headers: { 'Content-Type': 'application/json' } })
const SAMPLES_UPLOAD = /^\/api\/profiles\/[^/]+\/rides\/[^/]+\/samples$/u
const RIDE_UPLOAD = /^\/api\/profiles\/[^/]+\/rides\/[^/]+$/u

export function createApp(options: AppOptions): Hono<AppEnv> {
  const clock = options.clock ?? (() => new Date())
  const services: Services = {
    db: options.db,
    config: options.config,
    clock,
    limiter: options.limiter ?? new RateLimiter(5, 60_000),
    newId: randomUUID,
    strava: options.strava ?? new StravaService({ db: options.db, clock, url: options.config.stravaUrl }),
    intervals: options.intervals ?? new IntervalsService({ db: options.db, clock, url: options.config.intervalsUrl }),
    backups: options.backups ?? new BackupService({ db: options.db, dataDir: options.config.dataDir, clock }),
    updates: options.updates ?? new UpdateChecker({ db: options.db, clock, current: VERSION }),
    aiLimiter: new RateLimiter(600, 60_000, () => clock().getTime()),
    badTokenLimiter: new RateLimiter(20, 60_000, () => clock().getTime()),
  }
  const hasWebApp = existsSync(join(options.config.webDir, 'index.html'))
  const rules = options.headerRules ?? loadHeaderRules(options.config.webDir)
  // The security headers (CSP and the rest) travel with the built web app. Serving it without them would be a quiet downgrade.
  if (hasWebApp && rules === null) throw new Error(`${join(options.config.webDir, '_headers')} is missing: build apps/web again.`)
  const app = new Hono<AppEnv>()

  app.use('*', securityHeaders(rules ?? []))

  const api = new Hono<AppEnv>()
  api.use('*', gzipJson())
  api.use('*', async (c, next) => {
    await next()
    c.res.headers.set('Cache-Control', 'no-store')
  })
  api.use('*', csrf(services.config))
  const jsonLimit = bodyLimit({ maxSize: MAXIMUM_BODY_BYTES, onError: tooLarge })
  const rideLimit = bodyLimit({ maxSize: MAXIMUM_RIDE_BODY_BYTES, onError: tooLarge })
  const samplesLimit = bodyLimit({ maxSize: MAXIMUM_SAMPLES_BYTES, onError: tooLarge })
  api.use('*', (c, next) => {
    if (c.req.method === 'PUT' && SAMPLES_UPLOAD.test(c.req.path)) return samplesLimit(c, next)
    if (c.req.method === 'PUT' && RIDE_UPLOAD.test(c.req.path)) return rideLimit(c, next)
    return jsonLimit(c, next)
  })

  // Reachable by anyone who can reach the server, signed in or not.
  api.get('/health', (c) => {
    try {
      headSeq(services.db)
    } catch {
      throw new ApiError(503, 'database_unavailable')
    }
    return c.json({ ok: true })
  })
  registerAuthRoutes(api, services)

  // Everything below needs the household's sign-in. Until the password exists, nothing is reachable.
  api.use('*', async (c, next) => {
    const session = readSession(c, services)
    if (session === null) {
      const exists = services.db.prepare('SELECT 1 FROM household').get() !== undefined
      throw new ApiError(401, exists ? 'not_signed_in' : 'household_required')
    }
    c.set('session', session)
    await next()
  })

  registerSystemRoutes(api, services)
  registerProfileRoutes(api, services)
  registerAccessTokenRoutes(api, services)
  registerStravaRoutes(api, services)
  registerIntervalsRoutes(api, services)
  api.all('*', () => {
    throw new ApiError(404, 'not_found')
  })

  app.route('/api', api)

  // The AI connection point has its own sign-in (an access token), so it sits outside the cookie gate and the CSRF check.
  registerMcpRoute(app, services)
  // An AI app that is refused looks here for OAuth metadata. There is none: say so rather than show it the web app.
  app.all('/.well-known/*', (c) => c.json({ error: { code: 'not_found' } }, 404))

  // Strava sends the rider's browser back here with a one-time code. It is a page address, not an API call:
  // the server trades the code for tokens itself and sends the browser on to the app.
  app.get('/strava/callback', async (c) => {
    c.header('Cache-Control', 'no-store')
    const session = readSession(c, services)
    if (session === null) return c.redirect('/', 303)
    const outcome = await services.strava.completeAuthorize(
      { state: c.req.query('state'), code: c.req.query('code'), scope: c.req.query('scope'), error: c.req.query('error') },
      session.id,
    )
    return c.redirect(`/profile/strava?strava=${outcome}`, 303)
  })

  if (hasWebApp) app.get('*', serveWebApp(options.config.webDir))
  else app.get('*', (c) => c.text('openHammy has no web app to show: build apps/web first.', 404))

  app.onError((error, c) => {
    if (error instanceof ApiError) {
      for (const [name, value] of Object.entries(error.headers)) c.header(name, value)
      return c.json({ error: { code: error.code } }, error.status)
    }
    console.error('openHammy: unexpected error', error instanceof Error ? error.message : 'unknown')
    return c.json({ error: { code: 'internal_error' } }, 500)
  })
  app.notFound((c) => c.json({ error: { code: 'not_found' } }, 404))
  return app
}
