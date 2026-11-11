import { gzip } from 'node:zlib'
import { promisify } from 'node:util'
import type { MiddlewareHandler } from 'hono'

const gzipAsync = promisify(gzip)

/**
 * The encodings an Accept-Encoding header allows out of `offered`. `q=0` refuses one, `*` stands for
 * the offered ones not named, and no header at all accepts nothing but the file itself.
 */
export function acceptedEncodings(header: string | undefined, offered: readonly string[]): Set<string> {
  const accepted = new Set<string>()
  if (header === undefined) return accepted
  const named = new Set<string>()
  let wildcard = false
  for (const part of header.split(',')) {
    const [token, ...parameters] = part.trim().split(';')
    const name = token?.trim().toLowerCase() ?? ''
    if (name === '') continue
    const q = parameters.map((parameter) => /^\s*q\s*=\s*([\d.]+)\s*$/iu.exec(parameter)?.[1]).find((value) => value !== undefined)
    const allowed = q === undefined || Number(q) > 0
    if (name === '*') wildcard = allowed
    else {
      named.add(name)
      if (allowed) accepted.add(name)
    }
  }
  if (wildcard) for (const name of offered) if (!named.has(name)) accepted.add(name)
  return accepted
}

/** Below this a JSON answer is not worth compressing: gzip's own header would make it no smaller. */
export const JSON_GZIP_THRESHOLD = 1024

/**
 * Gzips a JSON answer of 1 KB or more for a browser that accepts gzip. The changes feed is the big one:
 * it repeats the same keys in every row, so it shrinks to a tenth. Other types (a ride's samples are
 * gzip already, an export is a zip) are left as they are. No body holds a token (the session is an
 * HttpOnly cookie), so there is no secret for the length of an answer to give away.
 */
export function gzipJson(): MiddlewareHandler {
  return async (c, next) => {
    await next()
    const response = c.res
    if (c.req.method === 'HEAD' || response.body === null || response.headers.has('Content-Encoding')) return
    if (!/^application\/json/iu.test(response.headers.get('Content-Type') ?? '')) return
    const bytes = new Uint8Array(await response.arrayBuffer())
    const headers = new Headers(response.headers)
    headers.append('Vary', 'Accept-Encoding')
    if (bytes.length < JSON_GZIP_THRESHOLD || !acceptedEncodings(c.req.header('Accept-Encoding'), ['gzip']).has('gzip')) {
      headers.set('Content-Length', String(bytes.length))
      c.res = new Response(bytes, { status: response.status, statusText: response.statusText, headers })
      return
    }
    const packed = await gzipAsync(bytes)
    headers.set('Content-Encoding', 'gzip')
    headers.set('Content-Length', String(packed.length))
    c.res = new Response(new Uint8Array(packed), { status: response.status, statusText: response.statusText, headers })
  }
}
