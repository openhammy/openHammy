import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { type Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

/** Every file under `public/`, by the URL it is served at, with its path on disk. Vite copies these after the bundle is generated, so they are not in it. */
function publicFiles(directory = fileURLToPath(new URL('./public', import.meta.url)), prefix = ''): [url: string, path: string][] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry): [string, string][] =>
    entry.isDirectory()
      ? publicFiles(join(directory, entry.name), `${prefix}${entry.name}/`)
      : [[`/${prefix}${entry.name}`, join(directory, entry.name)]],
  )
}

/** Emits `sw.js` at build time: the worker in `sw/sw.js` with the list of built files to precache and a version that changes with their contents. */
function serviceWorker(): Plugin {
  const source = readFileSync(new URL('./sw/sw.js', import.meta.url), 'utf8')
  return {
    name: 'openhammy-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const contents = new Map<string, string | Uint8Array>([
        ...Object.values(bundle)
          .filter((output) => output.fileName !== '_headers')
          .map((output): [string, string | Uint8Array] => [`/${output.fileName}`, output.type === 'chunk' ? output.code : output.source]),
        ...publicFiles().map(([url, path]): [string, Uint8Array] => [url, readFileSync(path)]),
      ])
      const hash = createHash('sha256')
      for (const [url, content] of [...contents].sort(([a], [b]) => (a < b ? -1 : 1))) hash.update(`${url}\n`).update(content).update('\n')
      const version = hash.digest('hex').slice(0, 12)
      const files = [...contents.keys()].filter((file) => file !== '/index.html').sort()
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: source
          .replace('/*__PRECACHE__*/ []', JSON.stringify(files))
          .replace('__BUILD_VERSION__', version),
      })
    },
  }
}

/**
 * Emits `_headers` into dist from headers/security-headers.txt. The server reads it from the web
 * folder and sends those headers (the CSP and the rest) with every response. It is the server's own
 * file: it is never served, and never precached by the service worker (listed after that plugin, and
 * left out of its list on purpose).
 */
function securityHeadersFile(): Plugin {
  return {
    name: 'openhammy-security-headers',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: '_headers', source: readFileSync(new URL('./headers/security-headers.txt', import.meta.url), 'utf8') })
    },
  }
}

export default defineConfig({
  plugins: [react(), serviceWorker(), securityHeadersFile()],
  // The ride fixtures' sample files (.gz) are imported as assets by the development-only screens page.
  assetsInclude: ['**/*.gz'],
  // `npm run dev` serves the page itself; the API is the server started with `npm run dev` in apps/server.
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy: { '/api': 'http://127.0.0.1:8080' } },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
  build: { target: 'es2022', sourcemap: false },
  test: {
    environment: 'node',
    // Component tests opt in to jsdom with a `// @vitest-environment jsdom` comment on their first line.
    include: ['src/**/*.test.{ts,tsx}', 'sw/**/*.test.ts'],
  },
})
