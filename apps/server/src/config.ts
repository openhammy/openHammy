import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface Config {
  /** The folder holding openhammy.sqlite and backups/. */
  readonly dataDir: string
  /** The built web app (apps/web/dist). */
  readonly webDir: string
  readonly host: string
  readonly port: number
  /** Origins the server accepts writes from, besides the one it is reached at; usually empty. Set it when a proxy rewrites the Host header. */
  readonly allowedOrigins: readonly string[]
  /** Addresses of the reverse proxies whose X-Forwarded-For is believed. "loopback" stands for 127.0.0.1 and ::1. */
  readonly trustedProxies: readonly string[]
  /** scrypt's cost (N); a power of two. Tests lower it. */
  readonly scryptCost: number
}

const DEFAULT_WEB_DIR = fileURLToPath(new URL('../../web/dist', import.meta.url))

function list(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '')
}

function port(value: string | undefined): number {
  if (value === undefined || value === '') return 8080
  const number = Number(value)
  if (!Number.isInteger(number) || number < 0 || number > 65535) throw new Error(`PORT must be a number from 0 to 65535, not "${value}".`)
  return number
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
    allowedOrigins: list(env['OPENHAMMY_ORIGIN']).map((origin) => origin.replace(/\/+$/u, '')),
    trustedProxies: list(env['OPENHAMMY_TRUSTED_PROXIES'] ?? 'loopback'),
    scryptCost: 32768,
  }
}
