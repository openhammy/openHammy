import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { type Plugin } from 'vite'
import { type ViteUserConfig, defineConfig } from 'vitest/config'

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

/**
 * Keeps an import of a CSS module that uses none of its class names. Vite drops such an import as free of side
 * effects, so the stylesheet would move to wherever its classes are first used: src/styles/screenStyles.ts
 * imports the lazy screens' stylesheets this way to put them ahead of app.css.
 */
function keepStylesheetOrder(): Plugin {
  return {
    name: 'openhammy-keep-stylesheet-order',
    apply: 'build',
    enforce: 'post',
    transform(_code, id) {
      return /\.module\.css$/u.test(id) ? { moduleSideEffects: 'no-treeshake' } : null
    },
  }
}

/**
 * The demo build (`vite build --mode demo`, see `npm run build:demo`): `demo.html` becomes the folder's
 * `index.html`, so any static host can serve the folder as it is.
 */
function demoIndex(): Plugin {
  let outDir = ''
  return {
    name: 'openhammy-demo-index',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      renameSync(join(outDir, 'demo.html'), join(outDir, 'index.html'))
    },
  }
}

/** This build's version: `version` in apps/web/package.json, which a release build stamps with the tag's number (see docker/Dockerfile) and a local build keeps as it is. */
const appVersion = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version

export default defineConfig(({ mode }) => {
  const shared: ViteUserConfig = {
    define: { __APP_VERSION__: JSON.stringify(appVersion) },
    // The ride fixtures' sample files (.gz) are imported as assets by the development-only screens page.
    assetsInclude: ['**/*.gz'],
    test: {
      environment: 'node',
      // Component tests opt in to jsdom with a `// @vitest-environment jsdom` comment on their first line.
      include: ['src/**/*.test.{ts,tsx}', 'sw/**/*.test.ts'],
    },
  }
  if (mode === 'demo') {
    // The demo is a static folder with no server, no service worker and no security-headers file. It can be
    // served from a sub-path: `DEMO_BASE=/openHammy/ npm run build:demo` (default: the root of the host).
    const base = (process.env['DEMO_BASE'] ?? '/').replace(/\/*$/u, '/')
    return {
      ...shared,
      base,
      plugins: [react(), keepStylesheetOrder(), demoIndex()],
      build: {
        target: 'es2022',
        sourcemap: false,
        cssCodeSplit: false,
        outDir: 'dist-demo',
        emptyOutDir: true,
        rollupOptions: { input: fileURLToPath(new URL('./demo.html', import.meta.url)) },
      },
      preview: { host: '127.0.0.1', port: 4174, strictPort: true },
    }
  }
  return {
    ...shared,
    plugins: [react(), keepStylesheetOrder(), serviceWorker(), securityHeadersFile()],
    // `npm run dev` serves the page itself; the API is the server started with `npm run dev` in apps/server.
    server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy: { '/api': 'http://127.0.0.1:8080' } },
    preview: { host: '127.0.0.1', port: 4173, strictPort: true },
    // One stylesheet, loaded with the page. The scripts are split by screen, but the styles are not: a split
    // stylesheet that fails to fetch once is never asked for again by Vite's loader, so its screen would be drawn
    // unstyled for the rest of the visit (Completion at the end of a ride on a weak link, for one).
    build: { target: 'es2022', sourcemap: false, cssCodeSplit: false },
  }
})
