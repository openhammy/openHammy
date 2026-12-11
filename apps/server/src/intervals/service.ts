import { type FtpEntry, type IntervalsStatus, type PlanSyncSkip, type IntervalsUpload, type IntervalsUploadState, currentFtp, currentWeight, detailsFromRow, intervalsExternalId, isIntervalsApiKey, retryDelaySeconds } from '@openhammy/domain'
import type { Db } from '../db'
import { badRequest, conflict, notFound, ApiError } from '../errors'
import { RideFileError, isTimeZone, rideFile } from '../strava/rideFile'
import { readDetailsRow } from '../sync/details'
import { wireDetails } from '../sync/rows'
import { timestamp } from '../time'
import type { Clock } from '../time'
import { type IntervalsReply, IntervalsApi, IntervalsFailure } from './api'
import { type PlanSyncOutcome, releasePulledEntries, sendSkips, syncPlan } from './planSync'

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
  plan_next_at: string | null
  plan_attempts: number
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

/** The longest a Retry-After is believed: a day, so a stray huge figure cannot park a rider's uploads for good. */
const MAX_RETRY_AFTER_SECONDS = 86_400

/** How often the calendar is read when nothing changed in openHammy's plan. */
const PLAN_READ_INTERVAL_SECONDS = 900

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

/** The id of the first activity an upload answered with, or null when it names none. */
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
    const held =
      connection === undefined &&
      (this.db.prepare('SELECT 1 FROM intervals_dropped WHERE profile_id = ?').get(profileId) !== undefined ||
        this.db.prepare("SELECT 1 FROM intervals_uploads WHERE profile_id = ? AND state = 'reconnect'").get(profileId) !== undefined)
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
                `INSERT INTO intervals_connection (profile_id, athlete_id, athlete_name, api_key, time_zone, body_next_at, plan_next_at, connected_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              )
              .run(profileId, athlete.id, athlete.name, key, typeof timeZone === 'string' ? timeZone : null, at, at, at, at)
            this.db.prepare('DELETE FROM intervals_dropped WHERE profile_id = ?').run(profileId)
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
   * out of their own settings there; what is already on intervals.icu stays. Workouts read from the calendar leave the Plan unless they were ridden.
   */
  async disconnect(profileId: string): Promise<void> {
    await this.locked(profileId, async () => {
      this.db
        .transaction(() => {
          this.db.prepare('DELETE FROM intervals_uploads WHERE profile_id = ?').run(profileId)
          this.db.prepare('DELETE FROM intervals_dropped WHERE profile_id = ?').run(profileId)
          releasePulledEntries(this.db, this.clock(), profileId)
          this.db.prepare('DELETE FROM intervals_events WHERE profile_id = ?').run(profileId)
          this.db.prepare('DELETE FROM intervals_skipped WHERE profile_id = ?').run(profileId)
          this.db.prepare('DELETE FROM intervals_connection WHERE profile_id = ?').run(profileId)
        })
        .immediate()
    })
  }

  /**
   * intervals.icu no longer accepts this rider's key. The connection goes; rides still waiting are held
   * until the rider connects again; with none waiting, a marker still tells the rider to reconnect, since new
   * rides would otherwise stop going up without a word. Receipts of finished uploads go too: they hold intervals.icu's activity ids.
   */
  private dropConnection(profileId: string): void {
    const at = timestamp(this.clock())
    const connectedAt = this.connection(profileId)?.connected_at ?? at
    this.db
      .transaction(() => {
        this.db.prepare("DELETE FROM intervals_uploads WHERE profile_id = ? AND state = 'uploaded'").run(profileId)
        this.db.prepare("UPDATE intervals_uploads SET state = 'reconnect', next_attempt_at = NULL, updated_at = ? WHERE profile_id = ? AND state IN ('queued', 'failed')").run(at, profileId)
        this.db.prepare('DELETE FROM intervals_connection WHERE profile_id = ?').run(profileId)
        this.db.prepare('INSERT OR REPLACE INTO intervals_dropped (profile_id, dropped_at, connected_at) VALUES (?, ?, ?)').run(profileId, at, connectedAt)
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
    const dropped = connection === undefined ? (this.db.prepare('SELECT connected_at FROM intervals_dropped WHERE profile_id = ?').get(profileId) as { connected_at: string } | undefined) : undefined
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
      .prepare('INSERT INTO intervals_uploads (profile_id, ride_id, state, attempts, next_attempt_at, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?, ?)')
      .run(profileId, rideId, held ? 'reconnect' : 'queued', held ? null : at, at, at)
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

  /** The FTP and weight in effect now, by the rules the app itself uses. */
  private bodyNow(profileId: string): { ftp: number | null; weight: { day: string; kilograms: number } | null } {
    const now = this.clock()
    const rows = this.db.prepare('SELECT id, entry_date, watts FROM ftp_entries WHERE profile_id = ? ORDER BY entry_date, created_at, id').all(profileId) as { id: string; entry_date: string; watts: number }[]
    const entries: FtpEntry[] = rows.map((row) => ({ id: row.id, date: row.entry_date, watts: row.watts }))
    const detailsRow = readDetailsRow(this.db, profileId)
    const details = detailsRow === undefined ? null : (detailsFromRow(wireDetails(detailsRow))?.details ?? null)
    const weight = details === null ? null : currentWeight(details, now)
    return { ftp: currentFtp(entries, now)?.watts ?? null, weight: weight === null ? null : { day: weight.date, kilograms: weight.kilograms } }
  }

  /** The wellness day a weight belongs to: the day it was entered where the rider is, or in UTC when that is not known. */
  private weightDay(at: string, timeZone: string | null): string {
    if (timeZone === null || !isTimeZone(timeZone)) return at.slice(0, 10)
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at))
  }

  private async syncBody(profileId: string): Promise<void> {
    const connection = this.connection(profileId)
    if (connection === undefined || connection.body_next_at === null) return
    const { ftp, weight } = this.bodyNow(profileId)
    const day = weight === null ? null : this.weightDay(weight.day, connection.time_zone)
    const weightKey = weight === null ? null : `${day}:${weight.kilograms}`
    let sentFtp = connection.sent_ftp
    let sentWeight = connection.sent_weight
    let retry = false
    let waitAtLeast = 0
    /** Sends one value. A refusal other than the key's is not tried again until the value changes, so it counts as handled, after a line in the log. */
    const step = async (what: string, send: () => Promise<IntervalsReply>): Promise<'handled' | 'retry' | 'dropped'> => {
      const reply = await send()
      if (reply.status === 401 || reply.status === 403) return 'dropped'
      if (!reply.ok && (reply.status === 429 || reply.status >= 500)) {
        waitAtLeast = Math.max(waitAtLeast, reply.retryAfterSeconds ?? 0)
        return 'retry'
      }
      if (!reply.ok) console.error(`openHammy: intervals.icu refused the ${what} with status ${reply.status}`)
      return 'handled'
    }
    try {
      if (ftp !== null && ftp !== sentFtp) {
        const result = await step('indoor FTP', () => this.api.setIndoorFtp(connection.api_key, ftp))
        if (result === 'dropped') return this.dropConnection(profileId)
        if (result === 'retry') retry = true
        else sentFtp = ftp
      }
      if (weight !== null && day !== null && weightKey !== sentWeight) {
        const result = await step('weight', () => this.api.setWeight(connection.api_key, day, weight.kilograms))
        if (result === 'dropped') return this.dropConnection(profileId)
        if (result === 'retry') retry = true
        else sentWeight = weightKey
      }
    } catch (error) {
      if (!(error instanceof IntervalsFailure)) throw error
      retry = true
    }
    // bodyChanged does not wait for the rider's lock, so a change made while a send was in flight is not in what was sent: look again at once.
    const after = this.bodyNow(profileId)
    const afterWeight = after.weight === null ? null : `${this.weightDay(after.weight.day, connection.time_zone)}:${after.weight.kilograms}`
    const changedMeanwhile = after.ftp !== ftp || afterWeight !== weightKey
    const attempts = retry && !changedMeanwhile ? connection.body_attempts + 1 : 0
    const next = changedMeanwhile ? this.clock() : retry ? new Date(this.clock().getTime() + Math.max(retryDelaySeconds(attempts), Math.min(waitAtLeast, MAX_RETRY_AFTER_SECONDS)) * 1000) : null
    this.db
      .prepare('UPDATE intervals_connection SET sent_ftp = ?, sent_weight = ?, body_next_at = ?, body_attempts = ?, updated_at = ? WHERE profile_id = ?')
      .run(sentFtp, sentWeight, next === null ? null : timestamp(next), attempts, timestamp(this.clock()), profileId)
  }

  // MARK: Planned workouts

  /** The rider's plan changed: compare it with the calendar soon. */
  planChanged(profileId: string): void {
    if (this.connection(profileId) === undefined) return
    this.db.prepare('UPDATE intervals_connection SET plan_next_at = ?, plan_attempts = 0 WHERE profile_id = ?').run(timestamp(this.clock()), profileId)
    this.kick()
  }

  /** The workouts that did not cross, with the reason, for the list in Plan. */
  planSkips(profileId: string): PlanSyncSkip[] {
    const incoming = (this.db.prepare('SELECT day, name, reason FROM intervals_skipped WHERE profile_id = ? ORDER BY day, name').all(profileId) as { day: string; name: string; reason: string }[]).map((row): PlanSyncSkip => ({ direction: 'in', ...row }))
    return [...sendSkips(this.db, profileId), ...incoming]
  }

  private async syncPlanOf(profileId: string): Promise<void> {
    const connection = this.connection(profileId)
    if (connection === undefined || connection.plan_next_at === null) return
    // planChanged does not wait for the rider's lock. Until the pass ends, plan_next_at holds a marker no change can equal: a change made meanwhile replaces it, and the plan stays due then.
    const marker = timestamp(new Date(this.clock().getTime() + PLAN_READ_INTERVAL_SECONDS * 1000))
    this.db.prepare('UPDATE intervals_connection SET plan_next_at = ? WHERE profile_id = ?').run(marker, profileId)
    let outcome: PlanSyncOutcome
    try {
      outcome = await syncPlan({
        db: this.db,
        api: this.api,
        now: this.clock(),
        profileId,
        apiKey: connection.api_key,
        timeZone: connection.time_zone,
        connectedAt: connection.connected_at,
        ftp: this.bodyNow(profileId).ftp,
      })
    } catch (error) {
      // Not an intervals.icu answer: wait as for one, so a fault in the data never repeats at the worker's pace.
      console.error('openHammy: an intervals.icu plan sync failed unexpectedly', error instanceof Error ? error.name : 'unknown')
      outcome = { result: 'retry', waitAtLeast: 0 }
    }
    if (outcome.result === 'dropped') return this.dropConnection(profileId)
    const changedMeanwhile = this.connection(profileId)?.plan_next_at !== marker
    const retry = outcome.result === 'retry'
    const attempts = retry && !changedMeanwhile ? connection.plan_attempts + 1 : 0
    const wait = retry ? Math.max(retryDelaySeconds(attempts), Math.min(outcome.waitAtLeast, MAX_RETRY_AFTER_SECONDS)) : PLAN_READ_INTERVAL_SECONDS
    const next = changedMeanwhile ? null : timestamp(new Date(this.clock().getTime() + wait * 1000))
    this.db
      .prepare('UPDATE intervals_connection SET plan_next_at = COALESCE(?, plan_next_at), plan_attempts = ?, updated_at = ? WHERE profile_id = ?')
      .run(next, attempts, timestamp(this.clock()), profileId)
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
        const plan =
          due === undefined && body === undefined
            ? (this.db.prepare('SELECT profile_id FROM intervals_connection WHERE plan_next_at IS NOT NULL AND plan_next_at <= ? ORDER BY plan_next_at LIMIT 1').get(now) as { profile_id: string } | undefined)
            : undefined
        if (due === undefined && body === undefined && plan === undefined) return
        // Whatever happens to it, it is not due again within this run.
        const key = due !== undefined ? `${due.profile_id}/${due.ride_id}` : body !== undefined ? `body/${body.profile_id}` : `plan/${plan!.profile_id}`
        if (tried.has(key)) return
        tried.add(key)
        if (due === undefined && body === undefined) await this.locked(plan!.profile_id, () => this.syncPlanOf(plan!.profile_id)).catch((error: unknown) => console.error('openHammy: an intervals.icu plan sync failed unexpectedly', error instanceof Error ? error.name : 'unknown'))
        else if (due === undefined) await this.locked(body!.profile_id, () => this.syncBody(body!.profile_id)).catch((error: unknown) => console.error('openHammy: an intervals.icu sync failed unexpectedly', error instanceof Error ? error.name : 'unknown'))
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
        this.later(receipt, 0)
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
      reply = await this.api.upload(connection.api_key, { bytes: file.bytes, name: file.name, externalId: intervalsExternalId(rideId), ...this.pairing(profileId, rideId) })
    } catch (error) {
      if (error instanceof IntervalsFailure) {
        this.later(receipt, 0)
        return
      }
      throw error
    }
    if (reply.status === 401 || reply.status === 403) {
      this.dropConnection(profileId)
      return
    }
    if (!reply.ok && (reply.status === 429 || reply.status >= 500)) {
      this.later(receipt, reply.retryAfterSeconds ?? 0)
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

  /** The event of the planned workout the ride followed, when intervals.icu has one for it. */
  private pairing(profileId: string, rideId: string): { pairedEventId?: string } {
    const event = this.db
      .prepare(
        `SELECT m.event_id FROM plan_entries e JOIN intervals_events m ON m.profile_id = e.profile_id AND m.entry_id = e.id
         WHERE e.profile_id = ? AND e.ride_id = ? AND m.state = 'synced' AND m.event_id IS NOT NULL LIMIT 1`,
      )
      .get(profileId, rideId) as { event_id: string } | undefined
    return event === undefined ? {} : { pairedEventId: event.event_id }
  }

  /** The try did not get an answer to act on: the same step again after the next wait, or the longer one intervals.icu asked for. */
  private later(receipt: UploadDb, retryAfterSeconds: number): void {
    const attempts = receipt.attempts + 1
    const wait = Math.max(retryDelaySeconds(attempts), Math.min(retryAfterSeconds, MAX_RETRY_AFTER_SECONDS))
    this.settle(receipt, { next: new Date(this.clock().getTime() + wait * 1000), attempts })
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
