// node --test scripts/docs-images.test.mjs
// The README and the docs show the app in pictures: this checks that every picture and local link they point
// at is there, that the screenshot script's list and the folder it writes agree, and that none is left over.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { schemes, shots } from './capture-screenshots.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pages = ['README.md', ...readdirSync(join(root, 'docs')).filter((name) => name.endsWith('.md')).map((name) => `docs/${name}`)]
const screens = 'docs/assets/screens'

/** The local files a Markdown or HTML page points at with src, srcset, href or a Markdown link or image. */
function localTargets(page) {
  const text = readFileSync(join(root, page), 'utf8').replace(/```[\s\S]*?```/gu, '')
  const found = []
  for (const match of text.matchAll(/(?:src|srcset|href)="([^"]+)"|\]\(([^)\s]+)\)/gu)) found.push(match[1] ?? match[2])
  return [...new Set(found)]
    .filter((target) => !/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/iu.test(target))
    .map((target) => ({ page, target, file: normalize(join(dirname(page), target.split('#')[0])) }))
    .filter(({ file }) => file !== '.' && file !== '')
}

test('every picture and local link in the README and the docs exists', () => {
  const missing = pages.flatMap(localTargets).filter(({ file }) => !existsSync(join(root, file)))
  assert.deepEqual(missing.map(({ page, target }) => `${page} -> ${target}`), [])
})

test('every screen the screenshot script takes has its light and dark picture', () => {
  const expected = Object.entries(shots).flatMap(([device, list]) => list.flatMap(({ name }) => schemes.map((scheme) => `${device}-${name}-${scheme}.jpg`)))
  for (const scheme of schemes) expected.push(`overview-${scheme}.jpg`)
  assert.deepEqual(readdirSync(join(root, screens)).sort(), expected.sort())
})

test('no picture is left that the README and the docs do not show', () => {
  const shown = new Set(pages.flatMap(localTargets).map(({ file }) => file))
  const unused = readdirSync(join(root, screens)).filter((name) => !shown.has(`${screens}/${name}`))
  assert.deepEqual(unused, [])
})
