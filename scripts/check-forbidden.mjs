// Fails when the repository contains something openHammy must never carry: code or hosts of the
// hosted services it replaced (a backend-as-a-service, a watch-sync vendor, a subscription vendor,
// a product-analytics vendor), the old live project id, a third-party sign-in button, or the owner's
// personal name.
//
//   node scripts/check-forbidden.mjs            checks every file git knows (tracked or new, not ignored)
//
// Each pattern keeps one letter in a character class, so this file does not match itself and needs
// no exemption: the pattern `[x]yz` finds "xyz" but is not "xyz". Keep it that way when adding one.
// Matching is case-insensitive.
//
// The paid app's project id is not written here at all, not even with a letter hidden. It is stored
// as the SHA-256 digest of its lowercase text, together with its length: the script hashes every
// window of that length in each run of letters and digits and compares digests (see `digestRule`).
// To add one: `printf %s 'the-text' | shasum -a 256` (lowercase the text first), then add an entry
// with its length. Only use this for long random tokens; a short or guessable value can be found
// again from its digest.
//
// A pattern may carry `allowIn`: files whose path matches it may mention the text. The watch-sync
// vendor may be named in documentation (top-level and docs/ Markdown files), where the README says
// what paid Hammy adds, and in the two files of the FIT round trip (see the pattern), but never
// elsewhere in code or configuration. Every other pattern applies everywhere.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const sha256 = (text) => createHash('sha256').update(text).digest('hex')

/**
 * A rule for one forbidden token that is kept only as a digest: it finds the token anywhere inside a
 * run of letters and digits (every window of `length` characters is hashed).
 */
export function digestRule({ name, length, digest }) {
  return {
    name,
    digest,
    test(text) {
      for (const [run] of text.toLowerCase().matchAll(/[a-z0-9]+/gu)) {
        for (let start = 0; start + length <= run.length; start++) if (sha256(run.slice(start, start + length)) === digest) return true
      }
      return false
    },
  }
}

export const FORBIDDEN = [
  { name: 'hosted backend (code or host)', pattern: /[s]upabase/iu },
  digestRule({ name: 'old live project id', length: 20, digest: '2f735bb9f82c87065e3fce03ba3912374c2124582c7e69dd119b74d0de8d4dcd' }),
  // The two files of the FIT round trip also name it: the official FIT SDK that decodes the encoder's files in CI is the
  // vendor's own Python package. It runs in a throwaway environment on the CI runner and is never part of the app.
  { name: 'watch-sync vendor', pattern: /[g]armin/iu, allowIn: /^(?:[^/]+|docs\/.+)\.md$|^packages\/ride\/fit-roundtrip\/(?:verify_fit\.py|requirements\.txt)$/u },
  { name: 'subscription vendor', pattern: /[r]evenuecat/iu },
  { name: 'analytics vendor', pattern: /[p]osthog/iu },
  { name: 'third-party sign-in button', pattern: /sign[ _-]?in[ _-]?with[ _-]?[a]pple|[a]pple[ _-]?sign[ _-]?in/iu },
  { name: 'owner’s personal name', pattern: /[f]abian|[f]leige|[f]leibian/iu },
]

const BINARY = /\.(png|jpe?g|gif|ico|webp|gz|zip|woff2?|ttf|otf|pdf)$/iu

const matches = (rule, text) => (rule.pattern ? rule.pattern.test(text) : rule.test(text))

/** The files to read: everything git tracks or would track. */
export function listFiles() {
  const output = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return output.split('\0').filter((file) => file !== '' && !BINARY.test(file))
}

/** Every match as `{ file, line, name }`, for the given files (and rules, by default `FORBIDDEN`). */
export function findForbidden(files, read = (file) => readFileSync(join(root, file), 'utf8'), rules = FORBIDDEN) {
  const found = []
  for (const file of files) {
    let text
    try {
      text = read(file)
    } catch {
      continue // deleted in the working tree, or not a regular file
    }
    if (text.includes('\0')) continue
    const lines = text.split('\n')
    for (const [index, line] of lines.entries()) {
      for (const rule of rules) {
        if (rule.allowIn?.test(file)) continue
        if (matches(rule, line)) found.push({ file, line: index + 1, name: rule.name })
      }
    }
    // Names in a file's own path count too.
    for (const rule of rules) if (!rule.allowIn?.test(file) && matches(rule, file)) found.push({ file, line: 0, name: rule.name })
  }
  return found
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const found = findForbidden(listFiles())
  if (found.length === 0) {
    console.log('check-forbidden: nothing forbidden found.')
  } else {
    for (const { file, line, name } of found) console.error(`${file}${line > 0 ? `:${line}` : ''}: ${name}`)
    console.error(`\ncheck-forbidden: ${found.length} forbidden mention${found.length === 1 ? '' : 's'} found. Remove them (the matched text is deliberately not printed).`)
    process.exitCode = 1
  }
}
