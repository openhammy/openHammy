import { createReadStream } from 'node:fs'
import type { Context, Hono } from 'hono'
import type { AppEnv, Services } from '../app'
import { schemaVersion } from '../db'
import { badRequest } from '../errors'
import { VERSION } from '../version'
import { readObject } from '../validate'
import { ZipTooLarge } from './zip'
import { buildHouseholdExport } from './export'

/** `/api/system` and `/api/export`: the server's own state and the household's data as a download. All of it needs a sign-in. */
export function registerSystemRoutes(api: Hono<AppEnv>, services: Services): void {
  const { db, clock, backups, updates } = services

  const system = (c: Context) => {
    const backup = backups.status()
    const update = updates.status()
    return c.json({
      name: 'openHammy',
      version: VERSION,
      schema: schemaVersion(db),
      backups: { enabled: backup.enabled, last_at: backup.lastAt, last_file: backup.lastFile, count: backup.count, next_at: backup.nextAt, failed: backup.failed },
      update: { enabled: update.enabled, available: update.available, latest_version: update.latestVersion, release_url: update.releaseUrl, checked_at: update.checkedAt },
    })
  }

  api.get('/system', (c) => system(c))

  // The two switches in Settings. A field left out stays as it is.
  api.patch('/system', async (c) => {
    const body = await readObject(c)
    const flag = (key: string): boolean | undefined => {
      const value = body[key]
      if (value === undefined) return undefined
      if (typeof value !== 'boolean') throw badRequest(`invalid_${key}`)
      return value
    }
    const nightly = flag('nightly_backups')
    const check = flag('update_check')
    if (nightly === undefined && check === undefined) throw badRequest('invalid_body')
    if (nightly !== undefined) backups.setEnabled(nightly)
    if (check !== undefined) {
      const wasOn = updates.enabled()
      updates.setEnabled(check)
      // Turning the check on asks at once if a day has passed, so the notice is not a day late.
      if (check && !wasOn) await updates.checkIfDue()
    }
    return system(c)
  })

  // Everything the household holds: the JSON, every ride as a FIT activity and every own workout as a FIT workout.
  api.get('/export', async (c) => {
    const now = clock()
    try {
      const { path, size, filename, dispose } = await buildHouseholdExport(db, now)
      try {
        const nodeStream = createReadStream(path, { highWaterMark: 64 * 1024 })
        const iterator = nodeStream[Symbol.asyncIterator]()
        const stream = new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              const { value, done } = await iterator.next()
              if (done) {
                await dispose()
                controller.close()
                return
              }
              const buf = typeof value === 'string' ? Buffer.from(value) : value
              controller.enqueue(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength))
            } catch (error) {
              await dispose()
              controller.error(error)
            }
          },
          async cancel() {
            nodeStream.destroy()
            await dispose()
          },
        })
        return c.body(stream, 200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Content-Length': String(size),
        })
      } catch (error) {
        await dispose()
        throw error
      }
    } catch (error) {
      if (error instanceof ZipTooLarge) return c.json({ error: { code: 'export_too_large' } }, 507)
      throw error
    }
  })
}
