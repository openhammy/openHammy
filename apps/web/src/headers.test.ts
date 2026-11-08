import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const file = new URL('../headers/security-headers.txt', import.meta.url)
const text = readFileSync(file, 'utf8')

/** The header lines of the `/*` rule, by name. */
function globalHeaders(): Map<string, string> {
  const headers = new Map<string, string>()
  let inGlobal = false
  for (const line of text.split('\n')) {
    if (line.startsWith('#') || line.trim() === '') continue
    if (!line.startsWith(' ')) {
      inGlobal = line.trim() === '/*'
      continue
    }
    if (!inGlobal) continue
    const index = line.indexOf(':')
    headers.set(line.slice(0, index).trim().toLowerCase(), line.slice(index + 1).trim())
  }
  return headers
}

function directives(csp: string): Map<string, string[]> {
  return new Map(
    csp.split(';').map((part) => {
      const [name, ...values] = part.trim().split(/\s+/u)
      return [name ?? '', values] as const
    }),
  )
}

/** The Permissions-Policy allowlists, by feature; a feature named twice fails the test. */
function permissions(policy: string): Map<string, string> {
  const features = new Map<string, string>()
  for (const part of policy.split(',')) {
    const [feature = '', allowlist = ''] = part.trim().split('=')
    expect(features.has(feature), feature).toBe(false)
    features.set(feature, allowlist)
  }
  return features
}

describe('the security headers file', () => {
  const headers = globalHeaders()
  const csp = directives(headers.get('content-security-policy') ?? '')

  it('allows only the app itself for scripts, with no inline or eval', () => {
    expect(csp.get('default-src')).toEqual(["'self'"])
    expect(csp.get('script-src')).toEqual(["'self'"])
    expect(csp.get('style-src')).toEqual(["'self'"])
    for (const [name, values] of csp) {
      expect(values, name).not.toContain("'unsafe-inline'")
      expect(values, name).not.toContain("'unsafe-eval'")
    }
  })

  it('lets the page talk to its own origin and nothing else', () => {
    expect(csp.get('connect-src')).toEqual(["'self'"])
  })

  it('names no host in any directive', () => {
    for (const [name, values] of csp) {
      expect(values.filter((value) => /^(https?|wss?):/u.test(value)), name).toEqual([])
    }
  })

  it('allows the manifest and the service worker from the app itself', () => {
    expect(csp.get('manifest-src')).toEqual(["'self'"])
    expect(csp.get('worker-src')).toEqual(["'self'"])
  })

  it('uses no wildcard source anywhere', () => {
    for (const [name, values] of csp) {
      expect(values, name).not.toContain('*')
      expect(values.filter((value) => value.startsWith('http') && value.includes('*')), name).toEqual([])
    }
  })

  it('forbids framing, plugins, and a changed base or form target', () => {
    expect(csp.get('frame-ancestors')).toEqual(["'none'"])
    expect(csp.get('frame-src')).toEqual(["'none'"])
    expect(csp.get('object-src')).toEqual(["'none'"])
    expect(csp.get('base-uri')).toEqual(["'self'"])
    expect(csp.get('form-action')).toEqual(["'self'"])
    expect(csp.has('upgrade-insecure-requests')).toBe(true)
    expect(headers.get('x-frame-options')).toBe('DENY')
  })

  it('sets the transport, sniffing, referrer and opener headers', () => {
    // No includeSubDomains or preload: the address belongs to whoever runs the server, not to openHammy.
    expect(headers.get('strict-transport-security')).toBe('max-age=31536000')
    expect(headers.get('x-content-type-options')).toBe('nosniff')
    expect(headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin')
    expect(headers.get('cross-origin-opener-policy')).toBe('same-origin')
  })

  it('lets only the app’s own origin use Bluetooth and the screen wake lock, and nothing use the camera, microphone or location', () => {
    const policy = permissions(headers.get('permissions-policy') ?? '')
    expect(policy.get('bluetooth')).toBe('(self)')
    expect(policy.get('screen-wake-lock')).toBe('(self)')
    for (const feature of ['camera', 'microphone', 'geolocation']) expect(policy.get(feature), feature).toBe('()')
  })
})
