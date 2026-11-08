import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { Services } from '../app'
import { SESSION_COOKIE, SESSION_SECONDS, type Session, findSession, shouldMarkSeen, shouldRenew, touchSession } from './sessions'

/** Puts the sign-in cookie on the response: HttpOnly, Secure, SameSite=Lax, a year long. */
export function setSessionCookie(c: Context, token: string): void {
  setCookie(c, SESSION_COOKIE, token, { httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: SESSION_SECONDS })
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: true })
}

/**
 * The session behind the request's cookie, or null. A session in use is renewed: the database row
 * and the cookie both run a year from now again, so a browser used now and then stays signed in.
 */
export function readSession(c: Context, services: Pick<Services, 'db' | 'clock'>): Session | null {
  const token = getCookie(c, SESSION_COOKIE)
  if (token === undefined || token === '') return null
  const now = services.clock()
  const session = findSession(services.db, token, now)
  if (session === null) return null
  const renew = shouldRenew(session, now)
  if (renew || shouldMarkSeen(session, now)) touchSession(services.db, session.id, now, renew)
  if (renew) setSessionCookie(c, token)
  return session
}
