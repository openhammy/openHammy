import { serve } from '@hono/node-server'
import type { Server } from 'node:http'
import { createApp } from './app'
import { StravaService } from './strava/service'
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

/** Opens the data folder, then listens: one process serves /api/* and the built web app. */
export function startServer(config: Config, log: (line: string) => void = console.log): Promise<Running> {
  const db = openDatabase(config.dataDir)
  const strava = new StravaService({ db, clock: () => new Date(), url: config.stravaUrl })
  const app = createApp({ db, config, strava })
  pruneExpired(db, new Date())
  const pruning = setInterval(() => pruneExpired(db, new Date()), 60 * 60 * 1000)
  pruning.unref()
  return new Promise((resolve, reject) => {
    const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
      log(`openHammy ${VERSION} is listening on http://${info.address.includes(':') ? `[${info.address}]` : info.address}:${info.port}`)
      log(`Your data is in ${config.dataDir}/${DATABASE_FILE}`)
      strava.start()
      resolve({
        server: server as Server,
        db,
        close: () =>
          new Promise<void>((done) => {
            clearInterval(pruning)
            strava.stop()
            server.close(() => {
              db.close()
              done()
            })
            // Browsers keep connections open; don't wait for them.
            ;(server as Server).closeAllConnections?.()
          }),
      })
    })
    server.on('error', reject)
  })
}
