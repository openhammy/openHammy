// node --test scripts/check-bundle-size.test.mjs
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { initialFiles, measure, overBudget } from './check-bundle-size.mjs'

const html = `<!doctype html><head>
<link rel="icon" href="/favicon.png" />
<script type="module" crossorigin src="/assets/index-a.js"></script>
<link rel="modulepreload" crossorigin href="/assets/shared-b.js">
<link rel="stylesheet" crossorigin href="/assets/index-c.css">
</head>`

test('the initial files are the entry script, what it preloads and its stylesheets', () => {
  assert.deepEqual([...initialFiles(html)].sort(), ['assets/index-a.js', 'assets/index-c.css', 'assets/shared-b.js'])
})

test('sizes are split into what the first screen needs and what is fetched after it', () => {
  const dist = mkdtempSync(join(tmpdir(), 'openhammy-size-'))
  mkdirSync(join(dist, 'assets'))
  writeFileSync(join(dist, 'index.html'), html)
  writeFileSync(join(dist, 'sw.js'), 'x'.repeat(5000))
  writeFileSync(join(dist, 'assets/index-a.js'), 'console.log("a")\n'.repeat(500))
  writeFileSync(join(dist, 'assets/shared-b.js'), 'console.log("b")\n'.repeat(100))
  writeFileSync(join(dist, 'assets/index-c.css'), 'a{color:red}\n'.repeat(100))
  writeFileSync(join(dist, 'assets/Library-d.js'), 'console.log("lazy")\n'.repeat(900))
  writeFileSync(join(dist, 'assets/Library-e.css'), 'b{color:blue}\n'.repeat(50))
  const sizes = measure(dist)
  assert.equal(sizes.initialJs.files, 2)
  assert.equal(sizes.initialCss.files, 1)
  assert.equal(sizes.lazyJs.files, 1)
  assert.equal(sizes.lazyCss.files, 1)
  assert.equal(sizes.initialJs.raw, 'console.log("a")\n'.length * 500 + 'console.log("b")\n'.length * 100)
  assert.equal(sizes.largestLazy.file, 'assets/Library-d.js')
  assert.ok(sizes.initialJs.brotli < sizes.initialJs.gzip && sizes.initialJs.gzip < sizes.initialJs.raw)
})

test('a size over its budget is named, and one within it is not', () => {
  const part = (brotli) => ({ raw: 0, gzip: 0, brotli, files: 1 })
  const sizes = { initialJs: part(100), initialCss: part(20), lazyJs: part(50), lazyCss: part(10), largestLazy: { file: 'assets/x.js', brotli: 30 } }
  const budget = { initialJsBrotli: 100, initialCssBrotli: 20, totalBrotli: 180, largestLazyBrotli: 30 }
  assert.deepEqual(overBudget(sizes, budget), [])
  const failures = overBudget({ ...sizes, initialJs: part(101), largestLazy: { file: 'assets/x.js', brotli: 31 } }, budget)
  assert.equal(failures.length, 3)
  assert.match(failures[0], /initial scripts.*101.*budget 100/u)
})
