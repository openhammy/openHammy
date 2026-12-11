import { serve } from '@hono/node-server'
import { readFileSync } from 'node:fs'
import type { Server } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { createApp } from './app'
import { IntervalsService } from './intervals/service'
import { StravaService } from './strava/service'
import { BackupService } from './system/backups'
import { UpdateChecker } from './system/updates'
import { pruneExpired } from './auth/sessions'
import type { Config } from './config'
import { type Db, DATABASE_FILE, openDatabase } from './db'
import { VERSION } from './version'

export interface Running {
  readonly server: Server
  readonly db: Db
  /** Stops listening and closes the database. */
  close(): Promise<void>
}

/** The certificate and key named by TLS_CERT and TLS_KEY, read once at start. A missing file stops the start with a sentence that names it. */
function readTls(tls: NonNullable<Config['tls']>): { cert: Buffer; key: Buffer } {
  const read = (name: string, file: string): Buffer => {
    try {
      return readFileSync(file)
    } catch {
      throw new Error(`${name} points at ${file}, which cannot be read.`)
    }
  }
  return { cert: read('TLS_CERT', tls.certFile), key: read('TLS_KEY', tls.keyFile) }
}

/** Opens the data folder, then listens: one process serves /api/* and the built web app. */
export function startServer(config: Config, log: (line: string) => void = console.log): Promise<Running> {
  // Before the database opens, so a mistyped path does not leave it open.
  const secure = config.tls === null ? null : readTls(config.tls)
  const scheme = secure === null ? 'http' : 'https'
  const db = openDatabase(config.dataDir)
  const strava = new StravaService({ db, clock: () => new Date(), url: config.stravaUrl })
  const intervals = new IntervalsService({ db, clock: () => new Date(), url: config.intervalsUrl })
  const backups = new BackupService({ db, dataDir: config.dataDir, clock: () => new Date(), log })
  const updates = new UpdateChecker({ db, clock: () => new Date(), current: VERSION, log })
  const app = createApp({ db, config, strava, intervals, backups, updates })
  pruneExpired(db, new Date())
  const pruning = setInterval(() => pruneExpired(db, new Date()), 60 * 60 * 1000)
  pruning.unref()
  return new Promise((resolve, reject) => {
    const options = { fetch: app.fetch, port: config.port, hostname: config.host }
    const listening = (info: { address: string; port: number }): void => {
      log(`openHammy ${VERSION} is listening on ${scheme}://${info.address.includes(':') ? `[${info.address}]` : info.address}:${info.port}`)
      log(`Your data is in ${config.dataDir}/${DATABASE_FILE}`)
      // The address the household opens it at, when it has been told (OPENHAMMY_ORIGIN). The listening
      // line above is the address inside the container, which nobody types.
      if (config.allowedOrigins.length > 0) log(`Open openHammy at ${config.allowedOrigins.join(' or ')}`)
      strava.start()
      intervals.start()
      backups.start()
      updates.start()
      resolve({
        server: server as Server,
        db,
        close: () =>
          new Promise<void>((done) => {
            clearInterval(pruning)
            strava.stop()
            intervals.stop()
            backups.stop()
            updates.stop()
            server.close(() => {
              db.close()
              done()
            })
            // Browsers keep connections open; don't wait for them.
            ;(server as Server).closeAllConnections?.()
          }),
      })
    }
    const server = secure === null ? serve(options, listening) : serve({ ...options, createServer: createHttpsServer, serverOptions: secure }, listening)
    server.on('error', reject)
  })
}
