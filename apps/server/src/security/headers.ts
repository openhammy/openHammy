import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MiddlewareHandler } from 'hono'

// The security headers come from apps/web/headers/security-headers.txt, which the web build copies
// to dist/_headers. The format: a path pattern on its own line, then indented `Name: value` lines.
// `/*` applies to every response, `/prefix/*` to a folder, anything else to one path. Later rules
// win over earlier ones for the same header.

export interface HeaderRule {
  readonly pattern: string
  readonly headers: readonly (readonly [name: string, value: string])[]
}

export function parseHeaderRules(text: string): HeaderRule[] {
  const rules: { pattern: string; headers: [string, string][] }[] = []
  for (const line of text.split(/\r?\n/u)) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    if (!/^\s/u.test(line)) {
      rules.push({ pattern: line.trim(), headers: [] })
      continue
    }
    const current = rules.at(-1)
    const colon = line.indexOf(':')
    if (current === undefined || colon < 0) continue
    current.headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()])
  }
  return rules
}

function matches(pattern: string, path: string): boolean {
  if (pattern === '/*') return true
  if (pattern.endsWith('/*')) return path.startsWith(pattern.slice(0, -1))
  return pattern === path
}

/** The headers that apply to a path, as a map (a later rule's value replaces an earlier one's). */
export function headersFor(rules: readonly HeaderRule[], path: string): Map<string, string> {
  const result = new Map<string, string>()
  for (const rule of rules) {
    if (!matches(rule.pattern, path)) continue
    for (const [name, value] of rule.headers) result.set(name, value)
  }
  return result
}

/** Reads dist/_headers; null when the web app has not been built. */
export function loadHeaderRules(webDir: string): HeaderRule[] | null {
  try {
    return parseHeaderRules(readFileSync(join(webDir, '_headers'), 'utf8'))
  } catch {
    return null
  }
}

/** Puts the file's headers on every response. The API's answers are never cached, whatever the file says. */
export function securityHeaders(rules: readonly HeaderRule[]): MiddlewareHandler {
  return async (c, next) => {
    await next()
    const path = new URL(c.req.url).pathname
    for (const [name, value] of headersFor(rules, path)) {
      if (!(path.startsWith('/api/') && name.toLowerCase() === 'cache-control')) c.res.headers.set(name, value)
    }
  }
}
