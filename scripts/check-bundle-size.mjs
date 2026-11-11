// Fails when the built web app is heavier than its budget (scripts/bundle-budget.json).
//
//   node scripts/check-bundle-size.mjs          reads apps/web/dist, so run `npm run build` first
//
// What a phone must download before the first screen is "initial": the entry script, the scripts it
// preloads and the stylesheets index.html links, as Brotli (what the server sends). "Lazy" is every
// other script and stylesheet (the other sections, the ride's screens, the catalog), which the app
// fetches after the first screen. A budget is a ceiling, set a little above the current size: when a
// change needs more, raise it in the same pull request and say why.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const brotli = (bytes) => brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } }).length

/** The files index.html makes the browser fetch before the first screen, as paths under dist (`assets/index-abc.js`). */
export function initialFiles(html) {
  const files = new Set()
  for (const tag of html.match(/<(?:script|link)\b[^>]*>/giu) ?? []) {
    const isScript = /^<script\b/iu.test(tag) && /\btype="module"/iu.test(tag)
    const isPreload = /\brel="modulepreload"/iu.test(tag)
    const isStyle = /\brel="stylesheet"/iu.test(tag)
    if (!isScript && !isPreload && !isStyle) continue
    const href = /\b(?:src|href)="([^"]+)"/iu.exec(tag)?.[1]
    if (href !== undefined && href.startsWith('/')) files.add(href.slice(1))
  }
  return files
}

function filesUnder(directory, prefix = '') {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(join(directory, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`],
  )
}

/** The sizes of a built web app: initial and lazy scripts and stylesheets, in bytes, raw, gzip and Brotli. */
export function measure(dist) {
  const initial = initialFiles(readFileSync(join(dist, 'index.html'), 'utf8'))
  const total = () => ({ raw: 0, gzip: 0, brotli: 0, files: 0 })
  const sizes = { initialJs: total(), initialCss: total(), lazyJs: total(), lazyCss: total() }
  const largest = { file: '', brotli: 0 }
  for (const file of filesUnder(dist)) {
    const kind = extname(file)
    if (kind !== '.js' && kind !== '.css') continue
    if (file === 'sw.js') continue
    const bytes = readFileSync(join(dist, file))
    const packed = brotli(bytes)
    const bucket = sizes[`${initial.has(file) ? 'initial' : 'lazy'}${kind === '.js' ? 'Js' : 'Css'}`]
    bucket.raw += bytes.length
    bucket.gzip += gzipSync(bytes, { level: 9 }).length
    bucket.brotli += packed
    bucket.files += 1
    if (!initial.has(file) && packed > largest.brotli) Object.assign(largest, { file, brotli: packed })
  }
  return { ...sizes, largestLazy: largest }
}

/** The ways `sizes` is over `budget` (empty when it is within it). */
export function overBudget(sizes, budget) {
  const checks = [
    ['initial scripts (Brotli)', sizes.initialJs.brotli, budget.initialJsBrotli],
    ['initial stylesheets (Brotli)', sizes.initialCss.brotli, budget.initialCssBrotli],
    ['all scripts and stylesheets (Brotli)', sizes.initialJs.brotli + sizes.initialCss.brotli + sizes.lazyJs.brotli + sizes.lazyCss.brotli, budget.totalBrotli],
    [`largest lazy file ${sizes.largestLazy.file} (Brotli)`, sizes.largestLazy.brotli, budget.largestLazyBrotli],
  ]
  return checks.filter(([, size, limit]) => size > limit).map(([name, size, limit]) => `${name}: ${size} bytes, budget ${limit}`)
}

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} kB`

export function report(sizes) {
  const rows = [
    ['initial scripts', sizes.initialJs],
    ['initial stylesheets', sizes.initialCss],
    ['lazy scripts', sizes.lazyJs],
    ['lazy stylesheets', sizes.lazyCss],
  ]
  return [
    'bundle                 files      raw     gzip   brotli',
    ...rows.map(([name, size]) => `${name.padEnd(22)} ${String(size.files).padStart(5)} ${kb(size.raw).padStart(9)} ${kb(size.gzip).padStart(8)} ${kb(size.brotli).padStart(8)}`),
  ].join('\n')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const sizes = measure(join(root, 'apps/web/dist'))
  const budget = JSON.parse(readFileSync(join(root, 'scripts/bundle-budget.json'), 'utf8'))
  console.log(report(sizes))
  const failures = overBudget(sizes, budget)
  if (failures.length > 0) {
    console.error(`\nThe web app is over its size budget (scripts/bundle-budget.json):\n${failures.map((line) => `  ${line}`).join('\n')}`)
    process.exit(1)
  }
  console.log('\nWithin the size budget.')
}
