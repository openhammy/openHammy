// Bundles the server into one file, dist/openhammy.mjs. better-sqlite3 stays outside because it is
// a native module that has to be installed next to it. The same file is the `openhammy` command.
import { chmodSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const outfile = fileURLToPath(new URL('../dist/openhammy.mjs', import.meta.url))

await build({
  entryPoints: [fileURLToPath(new URL('../src/cli.ts', import.meta.url))],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['better-sqlite3'],
  banner: { js: '#!/usr/bin/env node' },
  legalComments: 'none',
  logLevel: 'info',
})
chmodSync(outfile, 0o755)
