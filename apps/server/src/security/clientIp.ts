import { getConnInfo } from '@hono/node-server/conninfo'
import type { Context } from 'hono'

const LOOPBACK = new Set(['127.0.0.1', '::1'])

/** An address without the IPv4-in-IPv6 wrapper ("::ffff:127.0.0.1" is "127.0.0.1"). */
function plain(address: string): string {
  return address.startsWith('::ffff:') ? address.slice(7) : address
}

/** The address the connection came from: the browser, or the reverse proxy in front of the server. */
export function peerAddress(c: Context): string {
  try {
    const address = getConnInfo(c).remote.address
    return address === undefined ? 'unknown' : plain(address)
  } catch {
    return 'unknown'
  }
}

/** Whether the connection comes from a reverse proxy the settings trust ("loopback", or addresses). */
export function isTrustedProxy(peer: string, trusted: readonly string[]): boolean {
  return trusted.some((entry) => (entry === 'loopback' ? LOOPBACK.has(peer) : plain(entry) === peer))
}

/**
 * The browser's address, for the sign-in limit. Behind Tailscale Serve every request reaches the
 * server from the proxy on loopback, so for a trusted proxy the address it appended to
 * X-Forwarded-For (the last one) is used; from anywhere else the header is ignored, because a
 * client could write whatever it likes in it.
 */
export function clientAddress(c: Context, trusted: readonly string[]): string {
  const peer = peerAddress(c)
  if (!isTrustedProxy(peer, trusted)) return peer
  const forwarded = c.req.header('x-forwarded-for')
  const last = forwarded?.split(',').at(-1)?.trim()
  return last === undefined || last === '' ? peer : plain(last)
}
