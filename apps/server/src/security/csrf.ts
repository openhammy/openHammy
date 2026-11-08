import type { Context, MiddlewareHandler } from 'hono'
import type { Config } from '../config'
import { ApiError } from '../errors'
import { isTrustedProxy, peerAddress } from './clientIp'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * The origin the browser reached the server at: the scheme and host of the request, with the scheme
 * a trusted reverse proxy reports (the proxy ends the HTTPS, so the server itself only sees HTTP).
 */
export function ownOrigin(c: Context, config: Pick<Config, 'trustedProxies'>): string {
  const url = new URL(c.req.url)
  const forwarded = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase()
  const protocol = forwarded !== undefined && isTrustedProxy(peerAddress(c), config.trustedProxies) && (forwarded === 'http' || forwarded === 'https') ? forwarded : url.protocol.slice(0, -1)
  return `${protocol}://${url.host}`
}

/**
 * Every write (anything but GET, HEAD, OPTIONS) must come from this site's own pages: the browser
 * says `Sec-Fetch-Site: same-origin`, or its `Origin` header is exactly this server's origin.
 * Anything else is refused. `ts.net` is a public suffix, so another machine on the same tailnet is
 * "same-site" but not "same-origin", and `SameSite=Lax` cookies alone would not stop it.
 */
export function csrf(config: Pick<Config, 'trustedProxies' | 'allowedOrigins'>): MiddlewareHandler {
  return async (c, next) => {
    if (SAFE_METHODS.has(c.req.method)) return next()
    if (c.req.header('sec-fetch-site') === 'same-origin') return next()
    const origin = c.req.header('origin')
    if (origin !== undefined && (origin === ownOrigin(c, config) || config.allowedOrigins.includes(origin))) return next()
    throw new ApiError(403, 'cross_site_request')
  }
}
