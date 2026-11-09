import { configFromEnv } from './config'
import { resetPassword } from './resetPassword'
import { startServer } from './server'
import { encodeQr, renderQr } from './system/qr'
import { VERSION } from './version'

const USAGE = `openHammy ${VERSION}

Usage:
  openhammy                      Start the server (the default).
  openhammy reset-password       Choose a new household password and sign everyone out.
                                 Add --password-stdin to read it from standard input.
  openhammy qr <address>         Print a QR code of an address, so a phone can open it.
  openhammy --version

Settings (environment): OPENHAMMY_DATA_DIR (default ./data), PORT (default 8080), HOST (default 127.0.0.1),
OPENHAMMY_WEB_DIR, OPENHAMMY_ORIGIN, OPENHAMMY_TRUSTED_PROXIES, TLS_CERT and TLS_KEY (serve HTTPS
from this process: the files of a certificate and its private key).
`

async function main(args: readonly string[]): Promise<number> {
  const [command = 'serve', ...rest] = args
  switch (command) {
    case 'serve': {
      const running = await startServer(configFromEnv())
      const stop = (): void => {
        void running.close().then(() => process.exit(0))
      }
      process.once('SIGINT', stop)
      process.once('SIGTERM', stop)
      return -1
    }
    case 'reset-password':
      return resetPassword(configFromEnv(), { fromStdin: rest.includes('--password-stdin') })
    case 'qr': {
      const [address, ...extra] = rest
      if (address === undefined || extra.length > 0) {
        console.error(`Give one address, such as: openhammy qr https://openhammy.example.ts.net`)
        return 2
      }
      if (!/^https?:\/\//iu.test(address)) {
        console.error(`The address must start with https:// or http://, not "${address}".`)
        return 2
      }
      console.log(renderQr(encodeQr(address)))
      return 0
    }
    case '--version':
    case '-v':
      console.log(VERSION)
      return 0
    case '--help':
    case '-h':
    case 'help':
      console.log(USAGE)
      return 0
    default:
      console.error(`Unknown command "${command}".\n\n${USAGE}`)
      return 2
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    // -1: the server is running; let it keep the process alive.
    if (code >= 0) process.exit(code)
  },
  (error: unknown) => {
    console.error(`openHammy could not start: ${error instanceof Error ? error.message : 'unknown error'}`)
    process.exit(1)
  },
)
