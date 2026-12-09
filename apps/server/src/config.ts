import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface Config {
  /** The folder holding openhammy.sqlite and backups/. */
  readonly dataDir: string
  /** The built web app (apps/web/dist). */
  readonly webDir: string
  readonly host: string
  readonly port: number
  /** The port on the computer that runs openHammy where a program on that computer reaches it: OPENHAMMY_PORT (the published port, which compose passes in), else the port the server listens on. */
  readonly localPort: number
  /** The addresses the server is reached at from outside, such as https://openhammy.example.ts.net: writes carrying exactly this Origin are accepted. Set it when HTTPS is ended by a proxy the server does not trust (Tailscale Serve), where it cannot tell its own address. */
  readonly allowedOrigins: readonly string[]
  /** Addresses of the reverse proxies whose X-Forwarded-For is believed. "loopback" stands for 127.0.0.1 and ::1. */
  readonly trustedProxies: readonly string[]
  /** scrypt's cost (N); a power of two. Tests lower it. */
  readonly scryptCost: number
  /** Where Strava is: https://www.strava.com. Only a test of the Strava connection points it elsewhere, at a stand-in. */
  readonly stravaUrl: string
  /** Where intervals.icu is: https://intervals.icu. Only a test of the intervals.icu connection points it elsewhere, at a stand-in. */
  readonly intervalsUrl: string
  /** Files of a certificate and its private key. When set, the server speaks HTTPS itself instead of plain HTTP. */
  readonly tls: { readonly certFile: string; readonly keyFile: string } | null
}

const DEFAULT_WEB_DIR = fileURLToPath(new URL('../../web/dist', import.meta.url))

function list(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '')
}

/**
 * An origin written the way a browser sends it in the Origin header: scheme and host in lower case,
 * no path, no trailing slash, no default port. Typing the address into `.env` the way it appears in the
 * address bar (a capital letter, a trailing slash) must still match. Anything that is not an http(s)
 * address is a mistake worth stopping for: a silent miss would lock the household out.
 */
function origin(value: string): string {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error(`OPENHAMMY_ORIGIN must be web addresses such as https://openhammy.example.ts.net, not "${value}".`)
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`OPENHAMMY_ORIGIN must start with https:// or http://, not "${value}".`)
  }
  return parsed.origin
}

function intervalsUrl(value: string | undefined): string {
  if (value === undefined || value === '') return 'https://intervals.icu'
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error(`OPENHAMMY_INTERVALS_URL must be a web address, not "${value}".`)
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error(`OPENHAMMY_INTERVALS_URL must start with https:// or http://, not "${value}".`)
  return parsed.origin
}

function stravaUrl(value: string | undefined): string {
  if (value === undefined || value === '') return 'https://www.strava.com'
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error(`OPENHAMMY_STRAVA_URL must be a web address, not "${value}".`)
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error(`OPENHAMMY_STRAVA_URL must start with https:// or http://, not "${value}".`)
  return parsed.origin
}

function port(value: string | undefined): number {
  if (value === undefined || value === '') return 8080
  const number = Number(value)
  if (!Number.isInteger(number) || number < 0 || number > 65535) throw new Error(`PORT must be a number from 0 to 65535, not "${value}".`)
  return number
}

/** OPENHAMMY_PORT when it is a usable port, else the port the server listens on. */
function localPort(env: Readonly<Record<string, string | undefined>>): number {
  const published = Number(env['OPENHAMMY_PORT'])
  return Number.isInteger(published) && published >= 1 && published <= 65535 ? published : port(env['PORT'])
}

/** TLS_CERT and TLS_KEY go together: both set (HTTPS) or both empty (plain HTTP, the default). */
function tls(env: Readonly<Record<string, string | undefined>>): Config['tls'] {
  const cert = env['TLS_CERT'] ?? ''
  const key = env['TLS_KEY'] ?? ''
  if (cert === '' && key === '') return null
  if (cert === '' || key === '') throw new Error('TLS_CERT and TLS_KEY go together: set both to serve HTTPS from the server itself, or neither.')
  return { certFile: isAbsolute(cert) ? cert : resolve(process.cwd(), cert), keyFile: isAbsolute(key) ? key : resolve(process.cwd(), key) }
}

/** The settings from the environment. Nothing is required: it runs with ./data on 127.0.0.1:8080. */
export function configFromEnv(env: Readonly<Record<string, string | undefined>> = process.env): Config {
  const dataDir = env['OPENHAMMY_DATA_DIR'] ?? './data'
  const webDir = env['OPENHAMMY_WEB_DIR'] ?? DEFAULT_WEB_DIR
  return {
    dataDir: isAbsolute(dataDir) ? dataDir : resolve(process.cwd(), dataDir),
    webDir: isAbsolute(webDir) ? webDir : resolve(process.cwd(), webDir),
    host: env['HOST'] ?? '127.0.0.1',
    port: port(env['PORT']),
    localPort: localPort(env),
    allowedOrigins: list(env['OPENHAMMY_ORIGIN']).map(origin),
    trustedProxies: list(env['OPENHAMMY_TRUSTED_PROXIES'] ?? 'loopback'),
    scryptCost: 32768,
    stravaUrl: stravaUrl(env['OPENHAMMY_STRAVA_URL']),
    intervalsUrl: intervalsUrl(env['OPENHAMMY_INTERVALS_URL']),
    tls: tls(env),
  }
}
