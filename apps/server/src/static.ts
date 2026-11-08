import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'
import { Readable } from 'node:stream'
import type { Handler } from 'hono'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
}

/** Files in the web folder that are the server's own and never served. */
const PRIVATE = new Set(['_headers'])

async function fileAt(webDir: string, urlPath: string): Promise<{ path: string; size: number; modified: number } | null> {
  let decoded: string
  try {
    decoded = decodeURIComponent(urlPath)
  } catch {
    return null
  }
  if (decoded.includes('\0')) return null
  const relative = normalize(decoded).replace(/^[/\\]+/u, '')
  if (relative.split(sep).includes('..') || PRIVATE.has(relative)) return null
  const path = join(webDir, relative)
  try {
    const info = await stat(path)
    return info.isFile() ? { path, size: info.size, modified: info.mtimeMs } : null
  } catch {
    return null
  }
}

/**
 * Serves the built web app: the file the path names, or index.html for a path that is a page of the
 * app (no file extension), so a reload on /plan or a link into the app opens it. A missing file with
 * an extension is a plain 404. Files are revalidated with an ETag unless the header rules say otherwise.
 */
export function serveWebApp(webDir: string): Handler {
  return async (c) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return c.text('Method not allowed', 405)
    const path = new URL(c.req.url).pathname
    let file = await fileAt(webDir, path)
    if (file === null && extname(path) === '') file = await fileAt(webDir, '/index.html')
    if (file === null) return c.text('Not found', 404)
    const etag = `W/"${file.size.toString(16)}-${Math.floor(file.modified).toString(16)}"`
    const headers: Record<string, string> = {
      'Content-Type': TYPES[extname(file.path).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': String(file.size),
      ETag: etag,
      'Cache-Control': 'no-cache',
    }
    if (c.req.header('if-none-match') === etag) return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': 'no-cache' } })
    if (c.req.method === 'HEAD') return new Response(null, { status: 200, headers })
    return new Response(Readable.toWeb(createReadStream(file.path)) as ReadableStream, { status: 200, headers })
  }
}
