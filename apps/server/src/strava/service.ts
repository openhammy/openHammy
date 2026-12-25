import { POLL_SECONDS, STRAVA_SCOPE, type StravaStatus, type StravaUpload, type StravaUploadState, isStravaClientId, isStravaClientSecret, retryDelaySeconds, stravaExternalId } from '@openhammy/domain'
import { createHash, randomBytes } from 'node:crypto'
import type { Db } from '../db'
import { ApiError, badRequest, conflict, notFound } from '../errors'
import { timestamp } from '../time'
import type { Clock } from '../time'
import { type AppCredentials, StravaApi, type StravaReply, StravaFailure } from './api'
import { RideFileError, isTimeZone, rideFile } from './rideFile'

/** How the callback ended, which is what the rider is told when the browser is sent back to the app. */
export type ConnectOutcome = 'connected' | 'denied' | 'scope' | 'expired' | 'taken' | 'rejected' | 'unavailable'

interface ConnectionDb {
  profile_id: string
  athlete_id: number
  athlete_name: string
  access_token: string
  refresh_token: string
  expires_at: number
  time_zone: string | null
  connected_at: string
  updated_at: string
}

interface UploadDb {
  profile_id: string
  ride_id: string
  state: StravaUploadState
  upload_id: number | null
  activity_id: number | null
  attempts: number
  next_attempt_at: string | null
  detail: string | null
  created_at: string
  updated_at: string
}

const CLIENT_ID_KEY = 'strava_client_id'
const CLIENT_SECRET_KEY = 'strava_client_secret'
/** A sign-in to Strava has this long to come back. */
const STATE_MINUTES = 10
/** A token with less than this left is renewed before it is used. */
const REFRESH_MARGIN_SECONDS = 120
/** How often the worker looks for an upload that is due. */
const WORKER_INTERVAL_MS = 5_000

export const wireUpload = (row: UploadDb): StravaUpload => ({
  rideId: row.ride_id,
  state: row.state,
  activityId: row.activity_id,
  attempts: row.attempts,
  nextAttemptAt: row.next_attempt_at,
  detail: row.detail,
})

const hashOf = (value: string): string => createHash('sha256').update(value).digest('hex')

/** Strava's duplicate answer names the first activity in words. */
function duplicateActivity(message: string): number | null {
  const match = /duplicate of activity (\d+)/iu.exec(message)
  return match === null ? null : Number(match[1])
}

/** The words Strava put in an answer to say what is wrong, if any. */
function problemIn(body: Record<string, unknown>): string {
  const words = [body['error'], body['message']].filter((part): part is string => typeof part === 'string' && part !== '')
  const errors = body['errors']
  if (Array.isArray(errors)) {
    for (const entry of errors) {
      if (typeof entry === 'object' && entry !== null) {
        const { code, field } = entry as Record<string, unknown>
        if (typeof code === 'string') words.push(typeof field === 'string' ? `${field} ${code}` : code)
      }
    }
  }
  return words.join(' · ')
}

export interface StravaOptions {
  readonly db: Db
  readonly clock: Clock
  /** Strava's address (https://www.strava.com). */
  readonly url: string
  /** The `fetch` the calls to Strava go through; tests hand in a stand-in for Strava. */
  readonly send?: typeof fetch
}

/**
 * The household's Strava connection: its app, each rider's tokens and the queue of rides that go to
 * Strava. It runs in the server so uploads carry on when the phone is put away, and it is the only
 * place a Strava token is ever read.
 */
export class StravaService {
  private readonly db: Db
  private readonly clock: Clock
  private readonly api: StravaApi
  private readonly locks = new Map<string, Promise<unknown>>()
  private timer: ReturnType<typeof setInterval> | null = null
  private running = false

  constructor(options: StravaOptions) {
    this.db = options.db
    this.clock = options.clock
    this.api = new StravaApi(options.url, options.send)
  }

  // MARK: The household's app

  private credentials(): AppCredentials | null {
    const read = (key: string): string | undefined => (this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value
    const clientId = read(CLIENT_ID_KEY)
    const clientSecret = read(CLIENT_SECRET_KEY)
    return clientId === undefined || clientSecret === undefined ? null : { clientId, clientSecret }
  }

  /** The client id the household saved, or null. The secret is never read back out. */
  clientId(): string | null {
    return this.credentials()?.clientId ?? null
  }

  private anyConnected(): boolean {
    return this.db.prepare('SELECT 1 FROM strava_connection').get() !== undefined
  }

  /**
   * Saves the Strava app's client id and secret. Riders already connected belong to the app they
   * connected through, so only the secret may change while any are connected.
   */
  saveApp(clientId: unknown, clientSecret: unknown): void {
    if (typeof clientId !== 'string' || !isStravaClientId(clientId.trim())) throw badRequest('invalid_client_id')
    if (typeof clientSecret !== 'string' || !isStravaClientSecret(clientSecret.trim())) throw badRequest('invalid_client_secret')
    const id = clientId.trim()
    const secret = clientSecret.trim()
    this.db
      .transaction(() => {
        const current = this.credentials()
        if (current !== null && current.clientId !== id && this.anyConnected()) throw conflict('riders_connected')
        const at = timestamp(this.clock())
        const save = this.db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
        save.run(CLIENT_ID_KEY, id, at)
        save.run(CLIENT_SECRET_KEY, secret, at)
      })
      .immediate()
  }

  /** Forgets the app's id and secret. Not while a rider is connected: their disconnect needs them. */
  removeApp(): void {
    this.db
      .transaction(() => {
        if (this.anyConnected()) throw conflict('riders_connected')
        this.db.prepare('DELETE FROM settings WHERE key IN (?, ?)').run(CLIENT_ID_KEY, CLIENT_SECRET_KEY)
      })
      .immediate()
  }

  // MARK: Connecting

  /** One rider's standing. */
  status(profileId: string): StravaStatus {
    const connection = this.connection(profileId)
    const held =
      connection === undefined &&
      (this.db.prepare('SELECT 1 FROM strava_dropped WHERE profile_id = ?').get(profileId) !== undefined ||
        this.db.prepare("SELECT 1 FROM strava_uploads WHERE profile_id = ? AND state = 'reconnect'").get(profileId) !== undefined)
    const others = this.db.prepare('SELECT COUNT(*) AS n FROM strava_connection WHERE profile_id <> ?').get(profileId) as { n: number }
    return {
      configured: this.credentials() !== null,
      connected: connection !== undefined,
      athleteName: connection?.athlete_name ?? null,
      connectedAt: connection?.connected_at ?? null,
      reconnectNeeded: held,
      othersConnected: others.n,
    }
  }

  private connection(profileId: string): ConnectionDb | undefined {
    return this.db.prepare('SELECT * FROM strava_connection WHERE profile_id = ?').get(profileId) as ConnectionDb | undefined
  }

  /** Starts a sign-in to Strava for a rider and returns the address their browser goes to. */
  beginAuthorize(profileId: string, sessionId: string, redirectUri: string, timeZone: unknown): string {
    const credentials = this.credentials()
    if (credentials === null) throw conflict('strava_not_set_up')
    if (this.connection(profileId) !== undefined) throw conflict('disconnect_first')
    if (timeZone !== undefined && timeZone !== null && !isTimeZone(timeZone)) throw badRequest('invalid_time_zone')
    const now = this.clock()
    const state = randomBytes(24).toString('base64url')
    this.db
      .transaction(() => {
        this.db.prepare('DELETE FROM strava_oauth_states WHERE expires_at < ?').run(timestamp(now))
        this.db
          .prepare('INSERT INTO strava_oauth_states (state_hash, profile_id, session_id, time_zone, expires_at) VALUES (?, ?, ?, ?, ?)')
          .run(hashOf(state), profileId, sessionId, timeZone ?? null, timestamp(new Date(now.getTime() + STATE_MINUTES * 60_000)))
      })
      .immediate()
    return this.api.authorizeUrl(credentials.clientId, redirectUri, state)
  }

  /**
   * The browser is back from Strava. The state has to be one this browser session started and not
   * used yet; then the code is traded for tokens, here, on the server.
   */
  async completeAuthorize(query: { state?: string | undefined; code?: string | undefined; scope?: string | undefined; error?: string | undefined }, sessionId: string): Promise<ConnectOutcome> {
    if (query.state === undefined || query.state === '' || query.state.length > 200) return 'expired'
    const now = this.clock()
    const pending = this.db
      .transaction(() => {
        const row = this.db.prepare('SELECT profile_id, session_id, time_zone, expires_at FROM strava_oauth_states WHERE state_hash = ?').get(hashOf(query.state!)) as
          | { profile_id: string; session_id: string; time_zone: string | null; expires_at: string }
          | undefined
        // Used or not, a state is good once.
        if (row !== undefined) this.db.prepare('DELETE FROM strava_oauth_states WHERE state_hash = ?').run(hashOf(query.state!))
        return row
      })
      .immediate()
    if (pending === undefined || pending.expires_at < timestamp(now) || pending.session_id !== sessionId) return 'expired'
    if (query.error !== undefined || query.code === undefined || query.code === '' || query.code.length > 1024) return 'denied'
    const credentials = this.credentials()
    if (credentials === null) return 'rejected'
    return this.locked<ConnectOutcome>(pending.profile_id, async () => {
      if (this.connection(pending.profile_id) !== undefined) return 'connected'
      let token
      try {
        token = await this.api.token(credentials, { grant_type: 'authorization_code', code: query.code! })
      } catch (error) {
        if (error instanceof StravaFailure) return error.kind === 'rejected' ? 'rejected' : 'unavailable'
        throw error
      }
      const granted = (query.scope ?? '').split(',').map((part) => part.trim())
      if (!granted.includes(STRAVA_SCOPE) || token.athlete === null) {
        // The authorization exists on Strava's side already; leave nothing behind.
        await this.api.revoke(credentials, token.accessToken).catch(() => false)
        return granted.includes(STRAVA_SCOPE) ? 'rejected' : 'scope'
      }
      const at = timestamp(this.clock())
      try {
        this.db
          .transaction(() => {
            // Keep the earlier connected_at so rides started before reconnecting and saved after it still upload on their own.
            const dropped = this.db.prepare('SELECT connected_at FROM strava_dropped WHERE profile_id = ?').get(pending.profile_id) as { connected_at: string } | undefined
            const connectedAt = dropped?.connected_at ?? at
            this.db
              .prepare(
                `INSERT INTO strava_connection (profile_id, athlete_id, athlete_name, access_token, refresh_token, expires_at, time_zone, connected_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              )
              .run(pending.profile_id, token.athlete!.id, token.athlete!.name, token.accessToken, token.refreshToken, token.expiresAt, pending.time_zone, connectedAt, at)
            this.db.prepare('DELETE FROM strava_dropped WHERE profile_id = ?').run(pending.profile_id)
            // Rides that were waiting for the rider to connect again go now, under the same ride ids.
            this.db.prepare("UPDATE strava_uploads SET state = 'queued', attempts = 0, next_attempt_at = ?, updated_at = ? WHERE profile_id = ? AND state = 'reconnect'").run(at, at, pending.profile_id)
          })
          .immediate()
      } catch (error) {
        // Never revoke here: the athlete is already connected to another rider, and Strava has one authorization for both.
        if (error instanceof Error && 'code' in error && String((error as { code: unknown }).code).startsWith('SQLITE_CONSTRAINT')) return 'taken'
        throw error
      }
      this.kick()
      return 'connected'
    })
  }

  /**
   * Takes openHammy out of the rider's Strava (revoking the authorization there), then deletes the
   * tokens and the receipts. If Strava can't be reached nothing is deleted, so the rider can try again.
   */
  async disconnect(profileId: string): Promise<void> {
    await this.locked(profileId, async () => {
      const connection = this.connection(profileId)
      const credentials = this.credentials()
      if (connection !== undefined && credentials !== null) {
        try {
          const token = await this.accessToken(profileId, credentials, false)
          if (!(await this.api.revoke(credentials, token))) throw new StravaFailure('unavailable')
        } catch (error) {
          // A token Strava no longer accepts has nothing left to revoke.
          if (!(error instanceof StravaFailure) || error.kind !== 'rejected') throw new ApiError(503, 'strava_unavailable')
        }
      }
      this.forget(profileId)
    })
  }

  private forget(profileId: string): void {
    this.db
      .transaction(() => {
        this.db.prepare('DELETE FROM strava_uploads WHERE profile_id = ?').run(profileId)
        this.db.prepare('DELETE FROM strava_dropped WHERE profile_id = ?').run(profileId)
        this.db.prepare('DELETE FROM strava_connection WHERE profile_id = ?').run(profileId)
      })
      .immediate()
  }

  /**
   * Strava no longer accepts this rider's tokens. The connection goes; rides still waiting are held
   * until the rider connects again, and the dropped marker keeps asking them to reconnect even with
   * no ride waiting. Receipts of finished uploads go too: they hold Strava's activity ids.
   */
  private dropConnection(profileId: string): void {
    const at = timestamp(this.clock())
    const connectedAt = this.connection(profileId)?.connected_at ?? at
    this.db
      .transaction(() => {
        this.db.prepare("DELETE FROM strava_uploads WHERE profile_id = ? AND state = 'uploaded'").run(profileId)
        this.db.prepare("UPDATE strava_uploads SET state = 'reconnect', next_attempt_at = NULL, updated_at = ? WHERE profile_id = ? AND state IN ('queued', 'processing')").run(at, profileId)
        this.db.prepare('DELETE FROM strava_connection WHERE profile_id = ?').run(profileId)
        this.db.prepare('INSERT OR REPLACE INTO strava_dropped (profile_id, dropped_at, connected_at) VALUES (?, ?, ?)').run(profileId, at, connectedAt)
      })
      .immediate()
  }

  /** The access token, renewed first when it is about to run out (or `force`). Strava hands out a new refresh token each time, so the row is read afresh. Call it holding the rider's lock. */
  private async accessToken(profileId: string, credentials: AppCredentials, force: boolean): Promise<string> {
    const connection = this.connection(profileId)
    if (connection === undefined) throw new StravaFailure('rejected')
    const nowSeconds = this.clock().getTime() / 1000
    if (!force && connection.expires_at > nowSeconds + REFRESH_MARGIN_SECONDS) return connection.access_token
    const token = await this.api.token(credentials, { grant_type: 'refresh_token', refresh_token: connection.refresh_token })
    this.db
      .prepare('UPDATE strava_connection SET access_token = ?, refresh_token = ?, expires_at = ?, updated_at = ? WHERE profile_id = ?')
      .run(token.accessToken, token.refreshToken, token.expiresAt, timestamp(this.clock()), connection.profile_id)
    return token.accessToken
  }

  // MARK: The queue

  /** Every ride of the rider that has a place in the queue or a receipt. */
  uploads(profileId: string): StravaUpload[] {
    return (this.db.prepare('SELECT * FROM strava_uploads WHERE profile_id = ? ORDER BY created_at, ride_id').all(profileId) as UploadDb[]).map(wireUpload)
  }

  private upload(profileId: string, rideId: string): UploadDb | undefined {
    return this.db.prepare('SELECT * FROM strava_uploads WHERE profile_id = ? AND ride_id = ?').get(profileId, rideId) as UploadDb | undefined
  }

  /**
   * A ride the rider has just finished goes to Strava on its own when it was ridden after they connected,
   * is not a simulated one and has samples. Older rides wait for the rider's Upload to Strava.
   */
  enqueueNew(profileId: string, rideId: string): void {
    const connection = this.connection(profileId)
    const dropped = connection === undefined ? (this.db.prepare('SELECT connected_at FROM strava_dropped WHERE profile_id = ?').get(profileId) as { connected_at: string } | undefined) : undefined
    const since = connection?.connected_at ?? dropped?.connected_at
    if (since === undefined || this.upload(profileId, rideId) !== undefined) return
    const ride = this.db.prepare('SELECT started_at, source, sample_count, deleted_at FROM rides WHERE profile_id = ? AND id = ?').get(profileId, rideId) as
      | { started_at: string | null; source: string | null; sample_count: number | null; deleted_at: string | null }
      | undefined
    if (ride === undefined || ride.deleted_at !== null || ride.started_at === null || ride.started_at < since) return
    if (ride.source === 'simulated' || ride.sample_count === null || ride.sample_count === 0) return
    // While a reconnect is pending the ride is held with the others and goes up when the rider connects again.
    this.insertQueued(profileId, rideId, connection === undefined)
    if (connection !== undefined) this.kick()
  }

  private insertQueued(profileId: string, rideId: string, held = false): void {
    const at = timestamp(this.clock())
    this.db
      .prepare('INSERT INTO strava_uploads (profile_id, ride_id, state, attempts, next_attempt_at, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?, ?)')
      .run(profileId, rideId, held ? 'reconnect' : 'queued', held ? null : at, at, at)
  }

  /**
   * The rider's own Upload to Strava, or Retry. A ride already on Strava stays as it is; one Strava
   * refused, or one waiting out a delay, is tried again now. `timeZone` is where the rider is.
   */
  requestUpload(profileId: string, rideId: string, timeZone: unknown): StravaUpload {
    if (timeZone !== undefined && timeZone !== null && !isTimeZone(timeZone)) throw badRequest('invalid_time_zone')
    const connection = this.connection(profileId)
    if (connection === undefined) throw conflict(this.status(profileId).reconnectNeeded ? 'reconnect_required' : 'not_connected')
    const ride = this.db.prepare('SELECT sample_count, deleted_at FROM rides WHERE profile_id = ? AND id = ?').get(profileId, rideId) as { sample_count: number | null; deleted_at: string | null } | undefined
    if (ride === undefined || ride.deleted_at !== null) throw notFound('ride_not_found')
    if (ride.sample_count === null || ride.sample_count === 0) throw badRequest('ride_has_no_samples')
    const at = timestamp(this.clock())
    this.db
      .transaction(() => {
        if (typeof timeZone === 'string') this.db.prepare('UPDATE strava_connection SET time_zone = ? WHERE profile_id = ?').run(timeZone, profileId)
        const existing = this.upload(profileId, rideId)
        if (existing === undefined) this.insertQueued(profileId, rideId)
        else if (existing.state === 'failed' || existing.state === 'reconnect') {
          this.db.prepare("UPDATE strava_uploads SET state = 'queued', attempts = 0, next_attempt_at = ?, detail = NULL, updated_at = ? WHERE profile_id = ? AND ride_id = ?").run(at, at, profileId, rideId)
        } else if (existing.state === 'queued') {
          this.db.prepare('UPDATE strava_uploads SET next_attempt_at = ?, updated_at = ? WHERE profile_id = ? AND ride_id = ?').run(at, at, profileId, rideId)
        }
      })
      .immediate()
    this.kick()
    return wireUpload(this.upload(profileId, rideId)!)
  }

  /** A ride the rider deleted no longer goes to Strava. Copies already there are not touched. */
  forgetRide(profileId: string, rideId: string): void {
    this.db.prepare('DELETE FROM strava_uploads WHERE profile_id = ? AND ride_id = ?').run(profileId, rideId)
  }

  // MARK: The worker

  /** Starts looking for due uploads every few seconds. The server does this; tests call `tick` themselves. */
  start(): void {
    if (this.timer !== null) return
    this.timer = setInterval(() => this.run(), WORKER_INTERVAL_MS)
    this.timer.unref()
    this.run()
  }

  /** A tick nobody waits for. The database may be closing under it at shutdown, which is not worth a crash. */
  private run(): void {
    this.tick().catch(() => undefined)
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }

  /** Looks soon rather than at the next interval: something has just been queued. */
  private kick(): void {
    if (this.timer !== null) setImmediate(() => this.run())
  }

  /** Works through every upload that is due, one at a time, and returns when none is. */
  async tick(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      const tried = new Set<string>()
      for (;;) {
        const due = this.db
          .prepare('SELECT profile_id, ride_id FROM strava_uploads WHERE next_attempt_at IS NOT NULL AND next_attempt_at <= ? ORDER BY next_attempt_at LIMIT 1')
          .get(timestamp(this.clock())) as { profile_id: string; ride_id: string } | undefined
        if (due === undefined) return
        // Whatever happens to it, it is not due again within this run.
        const key = `${due.profile_id}/${due.ride_id}`
        if (tried.has(key)) return
        tried.add(key)
        await this.attempt(due.profile_id, due.ride_id)
      }
    } finally {
      this.running = false
    }
  }

  /** Runs `work` once the rider's earlier work is done, so a refresh, an upload and a disconnect never overlap. */
  private locked<T>(profileId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(profileId) ?? Promise.resolve()
    const next = previous.then(work, work)
    const settled = next.then(
      () => undefined,
      () => undefined,
    )
    this.locks.set(profileId, settled)
    void settled.then(() => {
      if (this.locks.get(profileId) === settled) this.locks.delete(profileId)
    })
    return next
  }

  private attempt(profileId: string, rideId: string): Promise<void> {
    return this.locked(profileId, async () => {
      const receipt = this.upload(profileId, rideId)
      if (receipt === undefined || receipt.next_attempt_at === null) return
      try {
        await this.send(receipt)
      } catch (error) {
        // Something unforeseen must not stop the queue, or be tried again at once.
        console.error('openHammy: a Strava upload failed unexpectedly', error instanceof Error ? error.name : 'unknown')
        this.later(receipt)
      }
    })
  }

  private async send(receipt: UploadDb): Promise<void> {
    const { profile_id: profileId, ride_id: rideId } = receipt
    const connection = this.connection(profileId)
    const credentials = this.credentials()
    if (connection === undefined || credentials === null) {
      this.settle(receipt, { state: 'reconnect', next: null })
      return
    }
    let token: string
    try {
      token = await this.accessToken(profileId, credentials, false)
    } catch (error) {
      if (error instanceof StravaFailure && error.kind === 'rejected') this.dropConnection(profileId)
      else this.later(receipt)
      return
    }
    let reply: StravaReply
    try {
      if (receipt.upload_id !== null) {
        reply = await this.api.progress(token, receipt.upload_id)
      } else {
        let file
        try {
          file = await rideFile(this.db, profileId, rideId, connection.time_zone)
        } catch (error) {
          if (!(error instanceof RideFileError)) throw error
          if (error.kind === 'gone') this.forgetRide(profileId, rideId)
          else this.settle(receipt, { state: 'failed', next: null, detail: error.kind === 'noSamples' ? 'No samples were recorded' : 'The ride can’t be turned into a file' })
          return
        }
        reply = await this.api.upload(token, { bytes: file.bytes, name: file.name, externalId: stravaExternalId(rideId) })
      }
    } catch (error) {
      if (error instanceof StravaFailure) {
        this.later(receipt)
        return
      }
      throw error
    }

    if (reply.status === 401) {
      // The access token was refused. A forced renewal tells a token that merely ran out from a revoked authorization.
      try {
        await this.accessToken(profileId, credentials, true)
        this.later(receipt)
      } catch (error) {
        if (error instanceof StravaFailure && error.kind === 'rejected') this.dropConnection(profileId)
        else this.later(receipt)
      }
      return
    }
    const problem = problemIn(reply.body)
    const duplicate = /duplicate/iu.test(problem)
    if (!reply.ok && !duplicate && (reply.status === 429 || reply.status >= 500)) {
      this.later(receipt)
      return
    }
    if (!duplicate && (!reply.ok || problem !== '')) {
      // Strava refused the file. Its upload, if it made one, is spent: Retry sends the file afresh.
      this.settle(receipt, { state: 'failed', next: null, uploadId: null, detail: (problem === '' ? `Strava answered ${reply.status}` : problem).slice(0, 200) })
      return
    }
    const activity = typeof reply.body['activity_id'] === 'number' ? reply.body['activity_id'] : duplicateActivity(problem)
    const uploadId = typeof reply.body['id'] === 'number' ? reply.body['id'] : receipt.upload_id
    if (activity !== null || duplicate) {
      this.settle(receipt, { state: 'uploaded', next: null, uploadId, activityId: activity, attempts: 0, detail: null })
    } else {
      this.settle(receipt, { state: 'processing', next: new Date(this.clock().getTime() + POLL_SECONDS * 1000), uploadId, attempts: 0, detail: null })
    }
  }

  /** The try did not get an answer to act on: the same step again after the next wait. */
  private later(receipt: UploadDb): void {
    const attempts = receipt.attempts + 1
    this.settle(receipt, { next: new Date(this.clock().getTime() + retryDelaySeconds(attempts) * 1000), attempts })
  }

  private settle(
    receipt: UploadDb,
    change: { state?: StravaUploadState; next: Date | null; uploadId?: number | null; activityId?: number | null; attempts?: number; detail?: string | null },
  ): void {
    this.db
      .prepare(
        `UPDATE strava_uploads SET state = ?, upload_id = ?, activity_id = ?, attempts = ?, next_attempt_at = ?, detail = ?, updated_at = ?
         WHERE profile_id = ? AND ride_id = ?`,
      )
      .run(
        change.state ?? receipt.state,
        change.uploadId === undefined ? receipt.upload_id : change.uploadId,
        change.activityId === undefined ? receipt.activity_id : change.activityId,
        change.attempts ?? receipt.attempts,
        change.next === null ? null : timestamp(change.next),
        change.detail === undefined ? receipt.detail : change.detail,
        timestamp(this.clock()),
        receipt.profile_id,
        receipt.ride_id,
      )
  }
}
