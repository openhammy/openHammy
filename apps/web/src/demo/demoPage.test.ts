// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// demo.html is the demo's page. A static host cannot send the server's security headers, so the page carries
// the Content-Security-Policy itself, as a <meta> tag: the same policy the server sends, minus the directives a
// <meta> policy cannot carry.
const page = new DOMParser().parseFromString(
  readFileSync(resolve(__dirname, '../../demo.html'), 'utf8'),
  'text/html',
)
const headersFile = readFileSync(resolve(__dirname, '../../headers/security-headers.txt'), 'utf8')

const SERVER_ONLY = ['frame-ancestors', 'upgrade-insecure-requests', 'report-uri', 'sandbox']

function directives(csp: string): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const part of csp.split(';')) {
    const [raw, ...values] = part.trim().split(/\s+/u)
    if (!raw) continue
    const name = raw.toLowerCase()
    expect(map.has(name), `${name} named twice`).toBe(false)
    map.set(name, values)
  }
  return map
}

function metaPolicy(): Map<string, string[]> {
  const metas = [...page.querySelectorAll('meta[http-equiv]')].filter(
    (meta) => meta.getAttribute('http-equiv')?.toLowerCase() === 'content-security-policy',
  )
  expect(metas).toHaveLength(1)
  expect(metas[0]?.parentElement?.tagName).toBe('HEAD')
  return directives(metas[0]?.getAttribute('content') ?? '')
}

function serverPolicy(): Map<string, string[]> {
  let inGlobal = false
  for (const line of headersFile.split('\n')) {
    if (line.startsWith('#') || line.trim() === '') continue
    if (!line.startsWith(' ')) {
      inGlobal = line.trim() === '/*'
      continue
    }
    const index = line.indexOf(':')
    if (inGlobal && line.slice(0, index).trim().toLowerCase() === 'content-security-policy') {
      return directives(line.slice(index + 1))
    }
  }
  throw new Error('security-headers.txt has no Content-Security-Policy for /*')
}

describe('demo.html', () => {
  const policy = metaPolicy()

  it('carries a Content-Security-Policy that lets the page talk only to itself', () => {
    expect(policy.get('default-src')).toEqual(["'self'"])
    expect(policy.get('script-src')).toEqual(["'self'"])
    expect(policy.get('connect-src')).toEqual(["'self'"])
    for (const [name, values] of policy) {
      for (const value of values) {
        expect(value, name).toMatch(/^(?:'self'|'none'|data:|blob:)$/u)
      }
    }
  })

  it('carries the same policy as the server, minus what a <meta> policy cannot carry', () => {
    const expected = new Map([...serverPolicy()].filter(([name]) => !SERVER_ONLY.includes(name)))
    expect(Object.fromEntries(policy)).toEqual(Object.fromEntries(expected))
    for (const name of SERVER_ONLY) expect(policy.has(name), name).toBe(false)
  })
})
