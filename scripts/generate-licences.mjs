// Writes the list of open-source libraries openHammy runs on, with each one's licence, for the Licences
// page in Settings (About openHammy).
//
//   node scripts/generate-licences.mjs          writes apps/web/src/profile/licences.json
//   node scripts/generate-licences.mjs --check  fails when the file on disk is not what this would write
//
// The libraries are the production dependencies of the web app and the server and what those pull in
// (read from package-lock.json); development tools such as Vite and Vitest are not part of what runs, so
// they are not listed. Each entry is the library's name and version, its licence as the lock file names
// it, and the licence and NOTICE text as its authors wrote them, read from node_modules.
//
// After a dependency is added, removed or updated, run it and commit the file. `npm test` fails (see
// scripts/generate-licences.test.mjs) until that is done, so a dependency change cannot merge with a
// stale list. Needs the packages installed (`npm ci`).
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
export const OUTPUT = join(root, 'apps/web/src/profile/licences.json')

/** What runs: the web app and the server. Their own workspace packages are openHammy's, not a library. */
const ROOTS = ['apps/web', 'apps/server']

const INTRO = 'openHammy is built with the open-source libraries below. Each is listed with the version this build ships, its licence, and its copyright notice and licence text as its authors wrote them.'

/** The lock file entry a dependency `name` of the package at `from` resolves to: the nearest node_modules up the tree, as Node does. */
function resolve(lock, from, name) {
  let base = from
  for (;;) {
    const candidate = base === '' ? `node_modules/${name}` : `${base}/node_modules/${name}`
    if (lock.packages[candidate] !== undefined) return candidate
    const cut = base.lastIndexOf('/node_modules/')
    if (base === '') return undefined
    base = cut < 0 ? '' : base.slice(0, cut)
  }
}

/** The lock keys of every package the roots need to run, by walking dependencies (and optional ones, which install when they can). */
export function productionPackages(lock) {
  const seen = new Set()
  const walk = (key) => {
    const entry = lock.packages[key]
    if (entry === undefined) return
    for (const name of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies })) {
      const found = resolve(lock, key, name)
      if (found === undefined || seen.has(found)) continue
      seen.add(found)
      walk(found)
    }
  }
  for (const workspace of ROOTS) walk(workspace)
  // A workspace package (a link to packages/*) is openHammy's own code: what it needs is walked, it is not listed.
  const workspaces = (key) => lock.packages[key]?.link === true || lock.packages[key]?.resolved?.startsWith('packages/') === true
  const own = [...seen].filter(workspaces)
  for (const key of own) {
    const target = lock.packages[key].resolved
    if (target !== undefined) walk(target)
  }
  return [...seen].filter((key) => !workspaces(key)).sort()
}

const LICENCE_FILE = /^(licen[cs]e|copying|unlicen[cs]e)(\.|-|$)/iu
const NOTICE_FILE = /^notice(\.|$)/iu

function readText(path) {
  return readFileSync(path, 'utf8').replace(/\r\n/gu, '\n').trim()
}

export function buildLicences() {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'))
  const entries = productionPackages(lock).map((key) => {
    const directory = join(root, key)
    if (!existsSync(join(directory, 'package.json'))) throw new Error(`${key} is in package-lock.json but not installed: run npm ci`)
    const info = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
    const files = readdirSync(directory, { withFileTypes: true })
      .filter((file) => file.isFile() && (LICENCE_FILE.test(file.name) || NOTICE_FILE.test(file.name)))
      .map((file) => file.name)
      .sort()
    const text = files.map((file) => (files.length > 1 ? `${file}\n\n${readText(join(directory, file))}` : readText(join(directory, file)))).join('\n\n---\n\n')
    const repository = typeof info.repository === 'string' ? info.repository : info.repository?.url
    return {
      name: info.name,
      version: info.version,
      license: lock.packages[key].license ?? (typeof info.license === 'string' ? info.license : 'See its licence text'),
      source: typeof repository === 'string' ? repository.replace(/^git\+/u, '').replace(/\.git$/u, '').replace(/^git:\/\//u, 'https://') : (info.homepage ?? null),
      text: text === '' ? 'No licence file ships with this version; the licence above is what its package.json declares.' : text,
    }
  })
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return { intro: INTRO, entries }
}

export const serialise = (licences) => `${JSON.stringify(licences, null, 2)}\n`

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const next = serialise(buildLicences())
  if (process.argv.includes('--check')) {
    const current = existsSync(OUTPUT) ? readFileSync(OUTPUT, 'utf8') : ''
    if (current !== next) {
      console.error('apps/web/src/profile/licences.json is out of step with package-lock.json: run `node scripts/generate-licences.mjs` and commit it.')
      process.exit(1)
    }
    console.log('licences.json is current.')
  } else {
    writeFileSync(OUTPUT, next)
    console.log(`Wrote ${OUTPUT}`)
  }
}
