import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, join, normalize, relative, sep } from 'node:path'
import { Readable } from 'node:stream'
import type { Handler } from 'hono'
import { acceptedEncodings } from './compression'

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

/** The kinds of file that shrink well. Precompressed copies (`name.br`, `name.gz`) of these sit beside them after `npm run build`. */
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.txt', '.svg', '.map', '.ico'])

/** The encodings the server has copies for, best first. */
const ENCODINGS = [
  { name: 'br', suffix: '.br' },
  { name: 'gzip', suffix: '.gz' },
] as const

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

/** A file's path inside the web folder, as a URL path (`/assets/index-abc.js`). */
function relativeOf(path: string, webDir: string): string {
  return `/${relative(webDir, path).split(sep).join('/')}`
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
    const extension = extname(file.path).toLowerCase()
    const compressible = COMPRESSIBLE.has(extension)
    // A compressible file goes out as the build's precompressed copy when the browser accepts one.
    let body: { path: string; size: number } = file
    let encoding: string | null = null
    if (compressible) {
      const accepted = acceptedEncodings(c.req.header('accept-encoding'), ENCODINGS.map(({ name }) => name))
      for (const candidate of ENCODINGS) {
        if (!accepted.has(candidate.name)) continue
        const copy = await fileAt(webDir, `${relativeOf(file.path, webDir)}${candidate.suffix}`)
        if (copy === null) continue
        body = copy
        encoding = candidate.name
        break
      }
    }
    const etag = `W/"${file.size.toString(16)}-${Math.floor(file.modified).toString(16)}${encoding === null ? '' : `-${encoding}`}"`
    const headers: Record<string, string> = {
      'Content-Type': TYPES[extension] ?? 'application/octet-stream',
      'Content-Length': String(body.size),
      ETag: etag,
      'Cache-Control': 'no-cache',
      ...(compressible ? { Vary: 'Accept-Encoding' } : {}),
      ...(encoding === null ? {} : { 'Content-Encoding': encoding }),
    }
    if (c.req.header('if-none-match') === etag) return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': 'no-cache', ...(compressible ? { Vary: 'Accept-Encoding' } : {}) } })
    if (c.req.method === 'HEAD') return new Response(null, { status: 200, headers })
    return new Response(Readable.toWeb(createReadStream(body.path)) as ReadableStream, { status: 200, headers })
  }
}
