// Writes a Brotli (`name.br`) and a gzip (`name.gz`) copy of every text file in dist, beside the file.
// The server hands a browser the copy it accepts (apps/server/src/static.ts), so nothing is compressed
// while a request waits and the best level is affordable. A file that does not shrink is left alone.
// Runs after `vite build` (see the build script in package.json).
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const TEXT = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.txt', '.svg', '.map', '.ico'])
/** Below this a file is not worth the round trip of a second encoding. */
const MINIMUM_BYTES = 256

/** Every file under `directory`. */
function filesUnder(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(join(directory, entry.name)) : [join(directory, entry.name)]))
}

export function precompress(directory) {
  const written = []
  for (const path of filesUnder(directory)) {
    if (!TEXT.has(extname(path).toLowerCase()) || basename(path) === '_headers') continue
    const source = readFileSync(path)
    if (source.length < MINIMUM_BYTES) continue
    const brotli = brotliCompressSync(source, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: source.length },
    })
    const gzip = gzipSync(source, { level: 9 })
    for (const [suffix, bytes] of [['.br', brotli], ['.gz', gzip]]) {
      if (bytes.length >= source.length) continue
      writeFileSync(path + suffix, bytes)
      written.push({ file: path.slice(directory.length + 1) + suffix, bytes: bytes.length })
    }
  }
  return written
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const directory = fileURLToPath(new URL('../dist', import.meta.url))
  const written = precompress(directory)
  console.log(`precompressed ${written.length} files in dist`)
}
