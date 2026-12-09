import { type IntervalsStatus, type IntervalsUpload, type IntervalsUploadState, intervalsExternalId, isIntervalsApiKey, retryDelaySeconds } from '@openhammy/domain'
import type { Db } from '../db'
import { badRequest, conflict, notFound, ApiError } from '../errors'
import { RideFileError, isTimeZone, rideFile } from '../strava/rideFile'
import { timestamp } from '../time'
import type { Clock } from '../time'
import { type IntervalsReply, IntervalsApi, IntervalsFailure } from './api'

interface ConnectionDb {
  profile_id: string
  athlete_id: string
  athlete_name: string
  api_key: string
  time_zone: string | null
  sent_ftp: number | null
  sent_weight: string | null
  body_next_at: string | null
  body_attempts: number
  connected_at: string
  updated_at: string
}

interface UploadDb {
  profile_id: string
  ride_id: string
  state: IntervalsUploadState
  activity_id: string | null
  attempts: number
  next_attempt_at: string | null
  detail: string | null
  created_at: string
  updated_at: string
}

/** How often the worker looks for an upload that is due. */
const WORKER_INTERVAL_MS = 5_000

export const wireUpload = (row: UploadDb): IntervalsUpload => ({
  rideId: row.ride_id,
  state: row.state,
  activityId: row.activity_id,
  attempts: row.attempts,
  nextAttemptAt: row.next_attempt_at,
  detail: row.detail,
})

/** The words intervals.icu put in a refusal, if any. */
function problemIn(body: Record<string, unknown>): string {
  return [body['error'], body['message']].filter((part): part is string => typeof part === 'string' && part !== '').join(' · ')
}

/** The id of the first activity an upload made, or null when it made none (a duplicate of a file it already has). */
function activityIn(body: Record<string, unknown>): string | null {
  const activities = body['activities']
  if (!Array.isArray(activities)) return null
  const first: unknown = activities[0]
  if (typeof first !== 'object' || first === null) return null
  const id = (first as Record<string, unknown>)['id']
  return typeof id === 'string' || typeof id === 'number' ? String(id) : null
}

export interface IntervalsOptions {
  readonly db: Db
  readonly clock: Clock
  /** intervals.icu's address (https://intervals.icu). */
  readonly url: string
  /** The `fetch` the calls go through; tests hand in a stand-in for intervals.icu. */
  readonly send?: typeof fetch
}

/**
 * Each rider's intervals.icu connection and the queue of rides that go there. A rider brings their own
 * account: they paste their own API key, which only this server ever reads. It runs in the server so
 * uploads carry on when the phone is put away.
 */
export class IntervalsService {
  private readonly db: Db
  private readonly clock: Clock
  private readonly api: IntervalsApi
  private readonly locks = new Map<string, Promise<unknown>>()
  private timer: ReturnType<typeof setInterval> | null = null
  private running = false

  constructor(options: IntervalsOptions) {
    this.db = options.db
    this.clock = options.clock
    this.api = new IntervalsApi(options.url, options.send)
  }

  // MARK: Connecting

  /** One rider's standing. */
  status(profileId: string): IntervalsStatus {
    const connection = this.connection(profileId)
    const held = connection === undefined && this.db.prepare("SELECT 1 FROM intervals_uploads WHERE profile_id = ? AND state = 'reconnect'").get(profileId) !== undefined
    return { connected: connection !== undefined, athleteName: connection?.athlete_name ?? null, connectedAt: connection?.connected_at ?? null, reconnectNeeded: held }
  }

  private connection(profileId: string): ConnectionDb | undefined {
    return this.db.prepare('SELECT * FROM intervals_connection WHERE profile_id = ?').get(profileId) as ConnectionDb | undefined
  }

  /**
   * Connects a rider with their own API key. The key is checked at intervals.icu first, so a wrong one
   * stores nothing, and one athlete can belong to one rider only. `timeZone` is where the rider is.
   */
  async connect(profileId: string, apiKey: unknown, timeZone: unknown): Promise<void> {
    if (typeof apiKey !== 'string' || !isIntervalsApiKey(apiKey.trim())) throw badRequest('invalid_api_key')
    if (timeZone !== undefined && timeZone !== null && !isTimeZone(timeZone)) throw badRequest('invalid_time_zone')
    const key = apiKey.trim()
    await this.locked(profileId, async () => {
      if (this.connection(profileId) !== undefined) throw conflict('disconnect_first')
      let athlete
      try {
        athlete = await this.api.athlete(key)
      } catch (error) {
        if (error instanceof IntervalsFailure) throw error.kind === 'rejected' ? badRequest('api_key_rejected') : new ApiError(503, 'intervals_unavailable')
        throw error
      }
      const at = timestamp(this.clock())
      try {
        this.db
          .transaction(() => {
            this.db
              .prepare(
                `INSERT INTO intervals_connection (profile_id, athlete_id, athlete_name, api_key, time_zone, body_next_at, connected_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              )
              .run(profileId, athlete.id, athlete.name, key, typeof timeZone === 'string' ? timeZone : null, at, at, at)
            // Rides that were waiting for the rider to connect again go now, under the same ride ids.
            this.db.prepare("UPDATE intervals_uploads SET state = 'queued', attempts = 0, next_attempt_at = ?, updated_at = ? WHERE profile_id = ? AND state = 'reconnect'").run(at, at, profileId)
          })
          .immediate()
      } catch (error) {
        if (error instanceof Error && 'code' in error && String((error as { code: unknown }).code).startsWith('SQLITE_CONSTRAINT')) throw conflict('athlete_taken')
        throw error
      }
      this.kick()
    })
  }

  /**
   * Forgets the rider's key and receipts. intervals.icu has no call to end a key, so the rider takes it
   * out of their own settings there; what is already on intervals.icu stays.
   */
  async disconnect(profileId: string): Promise<void> {
    await this.locked(profileId, async () => {
      this.db
        .transaction(() => {
          this.db.prepare('DELETE FROM intervals_uploads WHERE profile_id = ?').run(profileId)
          this.db.prepare('DELETE FROM intervals_connection WHERE profile_id = ?').run(profileId)
        })
        .immediate()
    })
  }

  /**
   * intervals.icu no longer accepts this rider's key. The connection goes; rides still waiting are held
   * until the rider connects again. Receipts of finished uploads go too: they hold intervals.icu's activity ids.
   */
  private dropConnection(profileId: string): void {
    const at = timestamp(this.clock())
    this.db
      .transaction(() => {
        this.db.prepare("DELETE FROM intervals_uploads WHERE profile_id = ? AND state = 'uploaded'").run(profileId)
        this.db.prepare("UPDATE intervals_uploads SET state = 'reconnect', next_attempt_at = NULL, updated_at = ? WHERE profile_id = ? AND state IN ('queued', 'failed')").run(at, profileId)
        this.db.prepare('DELETE FROM intervals_connection WHERE profile_id = ?').run(profileId)
      })
      .immediate()
  }

  // MARK: The queue

  /** Every ride of the rider that has a place in the queue or a receipt. */
  uploads(profileId: string): IntervalsUpload[] {
    return (this.db.prepare('SELECT * FROM intervals_uploads WHERE profile_id = ? ORDER BY created_at, ride_id').all(profileId) as UploadDb[]).map(wireUpload)
  }

  private upload(profileId: string, rideId: string): UploadDb | undefined {
    return this.db.prepare('SELECT * FROM intervals_uploads WHERE profile_id = ? AND ride_id = ?').get(profileId, rideId) as UploadDb | undefined
  }

  /**
   * A ride the rider has just finished goes up on its own when it was ridden after they connected, is
   * not a simulated one and has samples. Older rides wait for the rider's Upload to intervals.icu.
   */
  enqueueNew(profileId: string, rideId: string): void {
    const connection = this.connection(profileId)
    if (connection === undefined || this.upload(profileId, rideId) !== undefined) return
    const ride = this.db.prepare('SELECT started_at, source, sample_count, deleted_at FROM rides WHERE profile_id = ? AND id = ?').get(profileId, rideId) as
      | { started_at: string | null; source: string | null; sample_count: number | null; deleted_at: string | null }
      | undefined
    if (ride === undefined || ride.deleted_at !== null || ride.started_at === null || ride.started_at < connection.connected_at) return
    if (ride.source === 'simulated' || ride.sample_count === null || ride.sample_count === 0) return
    this.insertQueued(profileId, rideId)
    this.kick()
  }

  private insertQueued(profileId: string, rideId: string): void {
    const at = timestamp(this.clock())
    this.db.prepare("INSERT INTO intervals_uploads (profile_id, ride_id, state, attempts, next_attempt_at, created_at, updated_at) VALUES (?, ?, 'queued', 0, ?, ?, ?)").run(profileId, rideId, at, at, at)
  }

  /**
   * The rider's own Upload to intervals.icu, or Retry. A ride already there stays as it is; one
   * intervals.icu refused, or one waiting out a delay, is tried again now.
   */
  requestUpload(profileId: string, rideId: string, timeZone: unknown): IntervalsUpload {
    if (timeZone !== undefined && timeZone !== null && !isTimeZone(timeZone)) throw badRequest('invalid_time_zone')
    const connection = this.connection(profileId)
    if (connection === undefined) throw conflict(this.status(profileId).reconnectNeeded ? 'reconnect_required' : 'not_connected')
    const ride = this.db.prepare('SELECT sample_count, deleted_at FROM rides WHERE profile_id = ? AND id = ?').get(profileId, rideId) as { sample_count: number | null; deleted_at: string | null } | undefined
    if (ride === undefined || ride.deleted_at !== null) throw notFound('ride_not_found')
    if (ride.sample_count === null || ride.sample_count === 0) throw badRequest('ride_has_no_samples')
    const at = timestamp(this.clock())
    this.db
      .transaction(() => {
        if (typeof timeZone === 'string') this.db.prepare('UPDATE intervals_connection SET time_zone = ? WHERE profile_id = ?').run(timeZone, profileId)
        const existing = this.upload(profileId, rideId)
        if (existing === undefined) this.insertQueued(profileId, rideId)
        else if (existing.state === 'failed' || existing.state === 'reconnect') {
          this.db.prepare("UPDATE intervals_uploads SET state = 'queued', attempts = 0, next_attempt_at = ?, detail = NULL, updated_at = ? WHERE profile_id = ? AND ride_id = ?").run(at, at, profileId, rideId)
        } else if (existing.state === 'queued') {
          this.db.prepare('UPDATE intervals_uploads SET next_attempt_at = ?, updated_at = ? WHERE profile_id = ? AND ride_id = ?').run(at, at, profileId, rideId)
        }
      })
      .immediate()
    this.kick()
    return wireUpload(this.upload(profileId, rideId)!)
  }

  /** A ride the rider deleted no longer goes to intervals.icu. Copies already there are not touched. */
  forgetRide(profileId: string, rideId: string): void {
    this.db.prepare('DELETE FROM intervals_uploads WHERE profile_id = ? AND ride_id = ?').run(profileId, rideId)
  }

  // MARK: FTP and weight

  /** The rider's FTP or weight changed: look again soon at whether intervals.icu has what openHammy has. */
  bodyChanged(profileId: string): void {
    if (this.connection(profileId) === undefined) return
    this.db.prepare('UPDATE intervals_connection SET body_next_at = ?, body_attempts = 0 WHERE profile_id = ?').run(timestamp(this.clock()), profileId)
    this.kick()
  }

  /** The FTP in effect now (watts), or null. */
  private currentFtp(profileId: string): number | null {
    const row = this.db
      .prepare('SELECT watts FROM ftp_entries WHERE profile_id = ? AND entry_date <= ? ORDER BY entry_date DESC, seq DESC LIMIT 1')
      .get(profileId, timestamp(this.clock())) as { watts: number } | undefined
    return row?.watts ?? null
  }

  /** The weight in effect now: its day and kilograms, or null. */
  private currentWeight(profileId: string): { date: string; kilograms: number } | null {
    const row = this.db.prepare('SELECT weights FROM profile_details WHERE profile_id = ?').get(profileId) as { weights: string } | undefined
    if (row === undefined) return null
    const now = timestamp(this.clock())
    let weights: unknown
    try {
      weights = JSON.parse(row.weights)
    } catch {
      return null
    }
    if (!Array.isArray(weights)) return null
    let best: { date: string; kilograms: number } | null = null
    for (const entry of weights as unknown[]) {
      if (typeof entry !== 'object' || entry === null) continue
      const { date, kilograms } = entry as Record<string, unknown>
      if (typeof date !== 'string' || typeof kilograms !== 'number' || date > now) continue
      if (best === null || date >= best.date) best = { date, kilograms }
    }
    return best === null ? null : { date: best.date.slice(0, 10), kilograms: best.kilograms }
  }

  private async syncBody(profileId: string): Promise<void> {
    const connection = this.connection(profileId)
    if (connection === undefined || connection.body_next_at === null) return
    const ftp = this.currentFtp(profileId)
    const weight = this.currentWeight(profileId)
    const weightKey = weight === null ? null : `${weight.date}:${weight.kilograms}`
    let sentFtp = connection.sent_ftp
    let sentWeight = connection.sent_weight
    let retry = false
    /** Sends one value. A refusal other than the key's is not tried again until the value changes, so it counts as handled. */
    const step = async (send: () => Promise<IntervalsReply>): Promise<'handled' | 'retry' | 'dropped'> => {
      const reply = await send()
      if (reply.status === 401 || reply.status === 403) return 'dropped'
      return !reply.ok && (reply.status === 429 || reply.status >= 500) ? 'retry' : 'handled'
    }
    try {
      if (ftp !== null && ftp !== sentFtp) {
        const result = await step(() => this.api.setIndoorFtp(connection.api_key, ftp))
        if (result === 'dropped') return this.dropConnection(profileId)
        if (result === 'retry') retry = true
        else sentFtp = ftp
      }
      if (weight !== null && weightKey !== sentWeight) {
        const result = await step(() => this.api.setWeight(connection.api_key, weight.date, weight.kilograms))
        if (result === 'dropped') return this.dropConnection(profileId)
        if (result === 'retry') retry = true
        else sentWeight = weightKey
      }
    } catch (error) {
      if (!(error instanceof IntervalsFailure)) throw error
      retry = true
    }
    const attempts = retry ? connection.body_attempts + 1 : 0
    this.db
      .prepare('UPDATE intervals_connection SET sent_ftp = ?, sent_weight = ?, body_next_at = ?, body_attempts = ?, updated_at = ? WHERE profile_id = ?')
      .run(sentFtp, sentWeight, retry ? timestamp(new Date(this.clock().getTime() + retryDelaySeconds(attempts) * 1000)) : null, attempts, timestamp(this.clock()), profileId)
  }

  // MARK: The worker

  /** Starts looking for due work every few seconds. The server does this; tests call `tick` themselves. */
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

  /** Works through every upload and body sync that is due, one at a time, and returns when none is. */
  async tick(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      const tried = new Set<string>()
      for (;;) {
        const now = timestamp(this.clock())
        const due = this.db.prepare('SELECT profile_id, ride_id FROM intervals_uploads WHERE next_attempt_at IS NOT NULL AND next_attempt_at <= ? ORDER BY next_attempt_at LIMIT 1').get(now) as
          | { profile_id: string; ride_id: string }
          | undefined
        const body = due === undefined ? (this.db.prepare('SELECT profile_id FROM intervals_connection WHERE body_next_at IS NOT NULL AND body_next_at <= ? ORDER BY body_next_at LIMIT 1').get(now) as { profile_id: string } | undefined) : undefined
        if (due === undefined && body === undefined) return
        // Whatever happens to it, it is not due again within this run.
        const key = due === undefined ? `body/${body!.profile_id}` : `${due.profile_id}/${due.ride_id}`
        if (tried.has(key)) return
        tried.add(key)
        if (due === undefined) await this.locked(body!.profile_id, () => this.syncBody(body!.profile_id)).catch((error: unknown) => console.error('openHammy: an intervals.icu sync failed unexpectedly', error instanceof Error ? error.name : 'unknown'))
        else await this.attempt(due.profile_id, due.ride_id)
      }
    } finally {
      this.running = false
    }
  }

  /** Runs `work` once the rider's earlier work is done, so an upload, a sync and a disconnect never overlap. */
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
        console.error('openHammy: an intervals.icu upload failed unexpectedly', error instanceof Error ? error.name : 'unknown')
        this.later(receipt)
      }
    })
  }

  private async send(receipt: UploadDb): Promise<void> {
    const { profile_id: profileId, ride_id: rideId } = receipt
    const connection = this.connection(profileId)
    if (connection === undefined) {
      this.settle(receipt, { state: 'reconnect', next: null })
      return
    }
    let file
    try {
      file = await rideFile(this.db, profileId, rideId, connection.time_zone)
    } catch (error) {
      if (!(error instanceof RideFileError)) throw error
      if (error.kind === 'gone') this.forgetRide(profileId, rideId)
      else this.settle(receipt, { state: 'failed', next: null, detail: error.kind === 'noSamples' ? 'No samples were recorded' : 'The ride can’t be turned into a file' })
      return
    }
    let reply: IntervalsReply
    try {
      reply = await this.api.upload(connection.api_key, { bytes: file.bytes, name: file.name, externalId: intervalsExternalId(rideId) })
    } catch (error) {
      if (error instanceof IntervalsFailure) {
        this.later(receipt)
        return
      }
      throw error
    }
    if (reply.status === 401 || reply.status === 403) {
      this.dropConnection(profileId)
      return
    }
    if (!reply.ok && (reply.status === 429 || reply.status >= 500)) {
      this.later(receipt)
      return
    }
    if (!reply.ok) {
      const problem = problemIn(reply.body)
      this.settle(receipt, { state: 'failed', next: null, detail: (problem === '' ? `intervals.icu answered ${reply.status}` : problem).slice(0, 200) })
      return
    }
    // A 200 with no activity is a file intervals.icu already has: the ride is there all the same.
    this.settle(receipt, { state: 'uploaded', next: null, activityId: activityIn(reply.body), attempts: 0, detail: null })
  }

  /** The try did not get an answer to act on: the same step again after the next wait. */
  private later(receipt: UploadDb): void {
    const attempts = receipt.attempts + 1
    this.settle(receipt, { next: new Date(this.clock().getTime() + retryDelaySeconds(attempts) * 1000), attempts })
  }

  private settle(receipt: UploadDb, change: { state?: IntervalsUploadState; next: Date | null; activityId?: string | null; attempts?: number; detail?: string | null }): void {
    this.db
      .prepare('UPDATE intervals_uploads SET state = ?, activity_id = ?, attempts = ?, next_attempt_at = ?, detail = ?, updated_at = ? WHERE profile_id = ? AND ride_id = ?')
      .run(
        change.state ?? receipt.state,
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
