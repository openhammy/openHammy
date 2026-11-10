// node --test scripts/check-forbidden.test.mjs
//
// The paid app's project id is kept in check-forbidden.mjs only as a SHA-256 digest, so this file
// cannot spell it either. It proves the digest matching with a made-up token of the same shape,
// checks that the real rule has the digest format it should, and scans the repository for it.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { FORBIDDEN, digestRule, findForbidden, listFiles } from './check-forbidden.mjs'

const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const scan = (rules, files) => findForbidden(Object.keys(files), (file) => files[file], rules).map(({ file, name }) => `${file}: ${name}`)

const projectId = FORBIDDEN.find((candidate) => candidate.name === 'old live project id')

test('the project id is stored as a SHA-256 digest only', () => {
  assert.ok(projectId?.digest, 'the project id is a digest rule')
  assert.match(projectId.digest, /^[0-9a-f]{64}$/u)
  assert.equal(projectId.pattern, undefined)
})

// A made-up token with the same shape as the real one: 20 letters and digits.
const fakeId = 'q7w3e9r1t5y2u8i4o6p0'
const fake = [digestRule({ name: 'project id', length: 20, digest: sha256(fakeId) })]

test('a planted project id is caught, in any case and inside a host name or a longer run', () => {
  assert.deepEqual(scan(fake, { 'a.ts': `const url = 'https://${fakeId}.example.test'` }), ['a.ts: project id'])
  assert.deepEqual(scan(fake, { 'a.ts': fakeId.toUpperCase() }), ['a.ts: project id'])
  assert.deepEqual(scan(fake, { 'a.ts': `x${fakeId}y` }), ['a.ts: project id'])
  assert.deepEqual(scan(fake, { 'a.ts': 'q7w3e9r1t5y2u8i4o6p1 and q7w3e9r1t5y2u8i4o6' }), [])
})

test('a token in a file path is caught, with line 0', () => {
  assert.deepEqual(findForbidden([`docs/${fakeId}.md`], () => '', fake), [{ file: `docs/${fakeId}.md`, line: 0, name: 'project id' }])
})

test('the real project id rule does not match look-alike text', () => {
  for (const text of ['a1'.repeat(10), '', 'x'.repeat(5000)]) assert.equal(projectId.test(text), false)
})

test('the other patterns still match', () => {
  const names = (text) => scan(FORBIDDEN, { 'a.ts': text }).map((entry) => entry.replace('a.ts: ', ''))
  assert.deepEqual(names('import x from "@supa" + "base/js"'), [])
  assert.deepEqual(names(['supa', 'base'].join('')), ['hosted backend (code or host)'])
  assert.deepEqual(names(['Post', 'Hog'].join('')), ['analytics vendor'])
})

test('the project id is not in the repository', () => {
  const found = findForbidden(listFiles()).filter(({ name }) => name === projectId.name)
  assert.deepEqual(found, [])
})
