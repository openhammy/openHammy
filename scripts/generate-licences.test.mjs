// node --test scripts/generate-licences.test.mjs
//
// The Licences page lists the libraries openHammy runs on. This fails when that list (licences.json) is
// not what package-lock.json and the installed packages give, so a dependency change cannot merge
// with a stale list: run `node scripts/generate-licences.mjs` and commit the file.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { OUTPUT, buildLicences, productionPackages, serialise } from './generate-licences.mjs'

const lock = {
  packages: {
    '': {},
    'apps/web': { dependencies: { react: '1', '@openhammy/domain': '0' }, devDependencies: { vite: '1' } },
    'apps/server': { dependencies: { hono: '1', '@openhammy/ride': '0' } },
    'packages/ride': { dependencies: { '@openhammy/domain': '0', tiny: '1' } },
    'packages/domain': {},
    'node_modules/@openhammy/domain': { resolved: 'packages/domain', link: true },
    'node_modules/@openhammy/ride': { resolved: 'packages/ride', link: true },
    'node_modules/react': { version: '1', dependencies: { scheduler: '1' } },
    'node_modules/scheduler': { version: '1' },
    'node_modules/hono': { version: '1', dependencies: { shared: '2' }, optionalDependencies: { native: '1' } },
    'node_modules/shared': { version: '1' },
    'node_modules/hono/node_modules/shared': { version: '2' },
    'node_modules/native': { version: '1' },
    'node_modules/tiny': { version: '1' },
    'node_modules/vite': { version: '1', dev: true, dependencies: { rollup: '1' } },
    'node_modules/rollup': { version: '1', dev: true },
  },
}

test('lists what the web app and the server run on, and what that pulls in, and nothing else', () => {
  assert.deepEqual(productionPackages(lock), [
    'node_modules/hono',
    'node_modules/hono/node_modules/shared',
    'node_modules/native',
    'node_modules/react',
    'node_modules/scheduler',
    'node_modules/tiny',
  ])
})

test('the list on disk is the one the lock file and the installed packages give', () => {
  assert.equal(readFileSync(OUTPUT, 'utf8'), serialise(buildLicences()), 'run `node scripts/generate-licences.mjs` and commit apps/web/src/profile/licences.json')
})

test('every library has its version, a licence and the licence text', () => {
  const { entries } = buildLicences()
  assert.ok(entries.length >= 5)
  for (const entry of entries) {
    assert.match(entry.version, /^\d+\.\d+\.\d+/u, entry.name)
    assert.ok(entry.license.length > 0, entry.name)
    assert.ok(entry.text.length > 100, `${entry.name} has its licence text`)
  }
  assert.deepEqual(entries.map((entry) => entry.name), [...entries.map((entry) => entry.name)].sort())
})
