// Fails when the repository contains something openHammy must never carry: code or hosts of the
// hosted services it replaced (a backend-as-a-service, a watch-sync vendor, a subscription vendor,
// a product-analytics vendor), the old live project and client ids, the old web address, a third-party sign-in button,
// or the owner's personal name.
//
//   node scripts/check-forbidden.mjs            checks every file git knows (tracked or new, not ignored)
//
// Each pattern keeps one letter in a character class, so this file does not match itself and needs
// no exemption: the pattern `[x]yz` finds "xyz" but is not "xyz". Keep it that way when adding one.
// Matching is case-insensitive.
//
// A pattern may carry `allowIn`: files whose path matches it may mention the text. The watch-sync
// vendor may be named in documentation (top-level and docs/ Markdown files), where the README says
// what paid Hammy adds, and in the two files of the FIT round trip (see the pattern), but never
// elsewhere in code or configuration. Every other pattern applies everywhere.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

export const FORBIDDEN = [
  { name: 'hosted backend (code or host)', pattern: /[s]upabase/iu },
  { name: 'old live project id', pattern: /[v]yjhtiwbvzdzzrcbjlsd/iu },
  // The two files of the FIT round trip also name it: the official FIT SDK that decodes the encoder's files in CI is the
  // vendor's own Python package. It runs in a throwaway environment on the CI runner and is never part of the app.
  { name: 'watch-sync vendor', pattern: /[g]armin/iu, allowIn: /^(?:[^/]+|docs\/.+)\.md$|^packages\/ride\/fit-roundtrip\/(?:verify_fit\.py|requirements\.txt)$/u },
  { name: 'subscription vendor', pattern: /[r]evenuecat/iu },
  { name: 'analytics vendor', pattern: /[p]osthog/iu },
  { name: 'old Strava client id', pattern: /(?<![0-9])28566[4](?![0-9])/u },
  { name: 'old web address', pattern: /[h]ammycycling/iu },
  { name: 'third-party sign-in button', pattern: /sign[ _-]?in[ _-]?with[ _-]?[a]pple|[a]pple[ _-]?sign[ _-]?in/iu },
  { name: 'owner’s personal name', pattern: /[f]abian|[f]leige|[f]leibian/iu },
]

const BINARY = /\.(png|jpe?g|gif|ico|webp|gz|zip|woff2?|ttf|otf|pdf)$/iu

/** The files to read: everything git tracks or would track. */
export function listFiles() {
  const output = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return output.split('\0').filter((file) => file !== '' && !BINARY.test(file))
}

/** Every match as `{ file, line, name }`, for the given files. */
export function findForbidden(files, read = (file) => readFileSync(join(root, file), 'utf8')) {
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
      for (const { name, pattern, allowIn } of FORBIDDEN) {
        if (allowIn?.test(file)) continue
        if (pattern.test(line)) found.push({ file, line: index + 1, name })
      }
    }
    // Names in a file's own path count too.
    for (const { name, pattern, allowIn } of FORBIDDEN) if (!allowIn?.test(file) && pattern.test(file)) found.push({ file, line: 0, name })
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
