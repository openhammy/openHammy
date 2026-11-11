import type { Hono } from 'hono'
import type { AppEnv, Services } from '../app'
import { ApiError, badRequest } from '../errors'
import { clientAddress } from '../security/clientIp'
import { readObject } from '../validate'
import { clearSessionCookie, readSession, setSessionCookie } from './context'
import { checkNewPassword, createHousehold, readHousehold, replacePassword } from './household'
import { verifyPassword } from './password'
import { revokeAllTokens } from '../ai/tokens'
import { createSession, endSession, endSessions } from './sessions'

/** The guess limit: 5 attempts a minute for one address, over sign-in, first-run creation and the password check of a change. */
function limitAttempts(c: Parameters<typeof clientAddress>[0], services: Services): void {
  const wait = services.limiter.hit(clientAddress(c, services.config.trustedProxies))
  if (wait > 0) throw new ApiError(429, 'over_request_rate_limit', { 'Retry-After': String(wait) })
}

function signIn(c: Parameters<typeof setSessionCookie>[0], services: Services): void {
  const token = createSession(services.db, services.clock(), c.req.header('user-agent') ?? null)
  setSessionCookie(c, token)
}

/**
 * /api/session and /api/auth/*. These answer without a sign-in: they are how a browser gets one.
 * `GET /api/session` says whether the household password exists yet (the first-run screen) and
 * whether this browser is signed in.
 */
export function registerAuthRoutes(api: Hono<AppEnv>, services: Services): void {
  api.get('/session', (c) => {
    const household = readHousehold(services.db)
    const session = household === null ? null : readSession(c, services)
    return c.json({
      household_exists: household !== null,
      signed_in: session !== null,
      household: session !== null && household !== null ? { id: household.id } : null,
    })
  })

  // First run: set the household password and sign in.
  api.post('/auth/household', async (c) => {
    const body = await readObject(c)
    const password = checkNewPassword(body['password'])
    limitAttempts(c, services)
    const household = await createHousehold(services.db, password, services.config.scryptCost, services.clock())
    signIn(c, services)
    return c.json({ household: { id: household.id } }, 201)
  })

  api.post('/auth/sign-in', async (c) => {
    const body = await readObject(c)
    const password = body['password']
    if (typeof password !== 'string' || password === '' || Buffer.byteLength(password) > 1024) throw badRequest('invalid_password')
    limitAttempts(c, services)
    const household = readHousehold(services.db)
    if (household === null) throw new ApiError(409, 'household_missing')
    if (!(await verifyPassword(password, household.passwordHash))) throw new ApiError(401, 'invalid_credentials')
    signIn(c, services)
    return c.json({ household: { id: household.id } })
  })

  // The routes below act on the current session.
  api.post('/auth/sign-out', (c) => {
    const session = readSession(c, services)
    if (session !== null) endSession(services.db, session.id)
    clearSessionCookie(c)
    return c.json({ ok: true })
  })

  api.post('/auth/sign-out-everywhere', (c) => {
    const session = readSession(c, services)
    if (session === null) throw new ApiError(401, 'not_signed_in')
    endSessions(services.db)
    clearSessionCookie(c)
    return c.json({ ok: true })
  })

  api.post('/auth/password', async (c) => {
    const session = readSession(c, services)
    if (session === null) throw new ApiError(401, 'not_signed_in')
    const body = await readObject(c)
    const current = body['current']
    if (typeof current !== 'string' || current === '' || Buffer.byteLength(current) > 1024) throw badRequest('invalid_password')
    const next = checkNewPassword(body['next'])
    limitAttempts(c, services)
    const household = readHousehold(services.db)
    if (household === null) throw new ApiError(409, 'household_missing')
    if (!(await verifyPassword(current, household.passwordHash))) throw new ApiError(403, 'wrong_current_password')
    if (next === current) throw badRequest('same_password')
    await replacePassword(services.db, next, services.config.scryptCost, services.clock())
    // Every other browser has to sign in again with the new password.
    endSessions(services.db, session.id)
    // The tokens AI apps hold were made with the old password's sign-in: they go too.
    revokeAllTokens(services.db)
    return c.json({ ok: true })
  })
}
