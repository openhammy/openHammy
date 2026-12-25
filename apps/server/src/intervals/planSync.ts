import { createHash } from 'node:crypto'
import { FitWorkoutFailure, encodeFitWorkout, fitWorkoutFileName } from '@openhammy/ride/fitWorkout'
import { FitWorkoutImport, fitImportErrorText } from '@openhammy/ride/fitWorkoutImport'
import { importedWorkoutName } from '@openhammy/ride/fitImportPresentation'
import {
  INTERVALS_PLAN_DAYS_AHEAD,
  INTERVALS_PLAN_DAYS_BACK,
  type PlanSyncSkip,
  type SentEvent,
  WorkoutError,
  addDays,
  customFocus,
  eventSkipReason,
  intervalsPlanExternalId,
  isOpenHammyEventId,
  makeWorkout,
  parseWorkout,
  planDayOf,
  planSendAction,
  pulledEntryId,
  workoutToJSON,
} from '@openhammy/domain'
import { type Db, nextSeq } from '../db'
import { pushPlanEntry } from '../sync/documents'
import type { PlanEntryDb } from '../sync/rows'
import { timestamp } from '../time'
import { type IntervalsApi, type IntervalsReply, IntervalsFailure } from './api'

interface EventDb {
  profile_id: string
  entry_id: string
  event_id: string | null
  origin: 'push' | 'pull'
  state: 'synced' | 'detached' | 'failed'
  sent_key: string | null
  detail: string | null
}

/** How a pass ended: finished, or stopped to be tried again after a wait, or stopped because intervals.icu refused the key. */
export interface PlanSyncOutcome {
  readonly result: 'done' | 'retry' | 'dropped'
  /** Seconds intervals.icu asked to wait, at least. */
  readonly waitAtLeast: number
}

export interface PlanSyncContext {
  readonly db: Db
  readonly api: IntervalsApi
  readonly now: Date
  readonly profileId: string
  readonly apiKey: string
  readonly timeZone: string | null
  /** When the rider connected: entries before that day are not sent. */
  readonly connectedAt: string
  /** The FTP in effect, which turns watts in an event's steps into shares of it. */
  readonly ftp: number | null
}

const sha = (text: string): string => createHash('sha256').update(text).digest('hex')

const problemIn = (body: Record<string, unknown>): string =>
  [body['error'], body['message']].filter((part): part is string => typeof part === 'string' && part !== '').join(' · ').slice(0, 200)

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The day an instant falls on where the rider is, or in UTC when that is not known. */
const dayOf = (at: Date, timeZone: string | null): string => {
  try {
    return planDayOf(at, timeZone ?? 'UTC')
  } catch {
    return planDayOf(at, 'UTC')
  }
}

/**
 * One pass over a rider's planned workouts and their intervals.icu calendar. The calendar is listed once
 * first. Entries openHammy made are then sent out (made, moved, removed), taking up events of its own that
 * the list shows; then the read works from the same list, and the events intervals.icu made become entries. Each side edits only what it made: an event openHammy made is never read back, and an entry read
 * from intervals.icu is never sent back.
 */
export async function syncPlan(context: PlanSyncContext): Promise<PlanSyncOutcome> {
  const run = new Pass(context)
  try {
    await run.list()
    if (run.outcome.result === 'done') await run.send()
    if (run.outcome.result === 'done') await run.read()
  } catch (error) {
    if (!(error instanceof IntervalsFailure)) throw error
    run.stop('retry', 0)
  }
  return run.outcome
}

class Pass {
  outcome: PlanSyncOutcome = { result: 'done', waitAtLeast: 0 }
  private readonly at: string
  private readonly today: string
  /** The calendar's events from the days read, listed before anything is sent. */
  private events: Record<string, unknown>[] = []
  /** The events openHammy made that are on the calendar, by external id: one made before and forgotten (a reconnect, a lost reply) is taken up again, not made twice. */
  private readonly madeByUs = new Map<string, string>()
  /** Events made or changed in this pass, which the list read before it does not show. */
  private readonly touched = new Set<string>()

  constructor(private readonly c: PlanSyncContext) {
    this.at = timestamp(c.now)
    this.today = dayOf(c.now, c.timeZone)
  }

  stop(result: 'retry' | 'dropped', waitAtLeast: number): void {
    this.outcome = { result, waitAtLeast: Math.max(this.outcome.waitAtLeast, waitAtLeast) }
  }

  /** Whether a reply ends the pass (the key was refused, or intervals.icu said to wait or is failing), and says so in `outcome`. */
  private halts(reply: IntervalsReply): boolean {
    if (reply.status === 401 || reply.status === 403) {
      this.stop('dropped', 0)
      return true
    }
    if (reply.status === 429 || reply.status >= 500) {
      this.stop('retry', reply.retryAfterSeconds ?? 0)
      return true
    }
    return false
  }

  private mapping(entryId: string): EventDb | undefined {
    return this.c.db.prepare('SELECT * FROM intervals_events WHERE profile_id = ? AND entry_id = ?').get(this.c.profileId, entryId) as EventDb | undefined
  }

  private record(entryId: string, origin: 'push' | 'pull', state: EventDb['state'], eventId: string | null, key: string | null, detail: string | null = null): void {
    this.c.db
      .prepare(
        `INSERT INTO intervals_events (profile_id, entry_id, event_id, origin, state, sent_key, detail, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (profile_id, entry_id) DO UPDATE SET event_id = excluded.event_id, origin = excluded.origin, state = excluded.state, sent_key = excluded.sent_key, detail = excluded.detail, updated_at = excluded.updated_at`,
      )
      .run(this.c.profileId, entryId, eventId, origin, state, key, detail, this.at)
  }

  private forget(entryId: string): void {
    this.c.db.prepare('DELETE FROM intervals_events WHERE profile_id = ? AND entry_id = ?').run(this.c.profileId, entryId)
  }

  private oldest = ''
  private newest = ''

  /** Lists the calendar, the one read this pass works from. */
  async list(): Promise<void> {
    this.oldest = addDays(this.today, -INTERVALS_PLAN_DAYS_BACK)
    this.newest = addDays(this.today, INTERVALS_PLAN_DAYS_AHEAD)
    const reply = await this.c.api.workouts(this.c.apiKey, this.oldest, this.newest)
    if (this.halts(reply)) return
    if (!reply.ok) return this.stop('retry', 0)
    this.events = reply.items.filter(isRecord)
    this.noteOwn(this.events)
  }

  private noteOwn(events: readonly Record<string, unknown>[]): void {
    for (const event of events) {
      const external = event['external_id']
      if (event['id'] !== undefined && typeof external === 'string' && isOpenHammyEventId(external)) this.madeByUs.set(external, String(event['id']))
    }
  }

  // MARK: Sending

  /** Makes the calendar match the entries openHammy made. */
  async send(): Promise<void> {
    const { db, profileId } = this.c
    // planSendAction always leaves ridden entries alone, even removed ones. Skip loading and hashing their workouts.
    const rows = db
      .prepare("SELECT * FROM plan_entries WHERE profile_id = ? AND ride_id IS NULL AND (made_by IS NULL OR made_by <> 'intervals') ORDER BY day, created_at, id")
      .all(profileId) as PlanEntryDb[]
    const connectedDay = dayOf(new Date(this.c.connectedAt), this.c.timeZone)
    const steps = rows.flatMap((row) => {
      const held = this.mapping(row.id)
      const key = sha(`${row.day}\n${row.name}\n${row.document}`)
      const sent: SentEvent | null =
        held === undefined || held.origin !== 'push'
          ? null
          : { hasEvent: held.event_id !== null, sentKey: held.state === 'synced' ? held.sent_key : null, detached: held.state === 'detached', failedKey: held.state === 'failed' ? held.sent_key : null }
      const action = planSendAction({ day: row.day, removed: row.deleted_at !== null, ridden: row.ride_id !== null, key }, sent, connectedDay)
      return action === 'none' ? [] : [{ row, held, key, action }]
    })
    if (await this.adoptBeyondList(steps.filter((step) => step.action === 'create').map((step) => step.row.day))) return
    for (const { row, held, key, action } of steps) {
      if (action === 'delete') {
        if (await this.remove(row, held!)) return
      } else if (await this.put(row, key, action === 'create' ? (this.madeByUs.get(intervalsPlanExternalId(row.id)) ?? null) : held!.event_id)) return
    }
  }

  /**
   * Events of its own that a reconnect or a lost reply left on days the main list does not reach: listed for
   * the days of the entries about to be made, so none is made twice. Returns true when the pass must stop.
   */
  private async adoptBeyondList(days: readonly string[]): Promise<boolean> {
    const outside = days.filter((day) => day < this.oldest || day > this.newest)
    if (outside.length === 0) return false
    const reply = await this.c.api.workouts(this.c.apiKey, outside.reduce((a, b) => (a < b ? a : b)), outside.reduce((a, b) => (a > b ? a : b)))
    if (this.halts(reply)) return true
    if (!reply.ok) {
      this.stop('retry', 0)
      return true
    }
    this.noteOwn(reply.items.filter(isRecord))
    return false
  }

  /** The event for an entry, from its workout. Null with the reason when the workout can't be a file. */
  private eventOf(row: PlanEntryDb): { event: Record<string, unknown> } | { problem: string } {
    let bytes: Uint8Array
    try {
      bytes = encodeFitWorkout({ id: row.workout_id, name: row.name, document: parseWorkout(JSON.parse(row.document)) }, { ftpWatts: this.c.ftp })
    } catch (error) {
      if (error instanceof FitWorkoutFailure) return { problem: error.message }
      if (error instanceof WorkoutError || error instanceof SyntaxError) return { problem: 'The workout can’t be turned into a file' }
      throw error
    }
    return {
      event: {
        category: 'WORKOUT',
        start_date_local: `${row.day}T00:00:00`,
        type: 'Ride',
        indoor: true,
        name: row.name,
        description: row.detail,
        external_id: intervalsPlanExternalId(row.id),
        filename: fitWorkoutFileName(row.name),
        file_contents_base64: Buffer.from(bytes).toString('base64'),
      },
    }
  }

  /** Makes (eventId null) or changes one event. Returns true when the pass must stop. */
  private async put(row: PlanEntryDb, key: string, eventId: string | null): Promise<boolean> {
    const made = this.eventOf(row)
    if ('problem' in made) {
      this.record(row.id, 'push', 'failed', eventId, key, made.problem)
      return false
    }
    const reply = eventId === null ? await this.c.api.createEvent(this.c.apiKey, made.event) : await this.c.api.updateEvent(this.c.apiKey, eventId, made.event)
    if (this.halts(reply)) return true
    if (reply.status === 404 && eventId !== null) {
      // Deleted on intervals.icu: it stays deleted there, and openHammy stops sending the entry.
      this.record(row.id, 'push', 'detached', eventId, key)
      return false
    }
    if (!reply.ok) {
      this.record(row.id, 'push', 'failed', eventId, key, problemIn(reply.body) || `intervals.icu answered ${reply.status}`)
      return false
    }
    const id = reply.body['id']
    const known = typeof id === 'string' || typeof id === 'number' ? String(id) : eventId
    if (known !== null) this.touched.add(known)
    if (known === null) this.record(row.id, 'push', 'failed', null, key, 'intervals.icu gave no event id')
    else this.record(row.id, 'push', 'synced', known, key)
    return false
  }

  private async remove(row: PlanEntryDb, held: EventDb): Promise<boolean> {
    const reply = await this.c.api.deleteEvent(this.c.apiKey, held.event_id!)
    if (this.halts(reply)) return true
    // Gone already (404) counts as done; any other refusal leaves the event and the entry's removal is not retried, as the rider can delete it there.
    if (!reply.ok && reply.status !== 404) console.error(`openHammy: intervals.icu refused to delete a planned workout with status ${reply.status}`)
    this.forget(row.id)
    return false
  }

  // MARK: Reading

  private readonly skipped: { eventId: string; skip: PlanSyncSkip }[] = []

  /** Reads the calendar and makes the entries intervals.icu made match it. */
  async read(): Promise<void> {
    const { db, profileId } = this.c
    const { oldest, newest } = this
    const present = new Set<string>(this.touched)
    const rideable = new Set<string>()
    const ours = new Set((db.prepare("SELECT event_id FROM intervals_events WHERE profile_id = ? AND origin = 'push' AND event_id IS NOT NULL").all(profileId) as { event_id: string }[]).map((row) => row.event_id))
    for (const event of this.events) {
      const eventId = event['id'] === undefined ? '' : String(event['id'])
      if (eventId === '') continue
      present.add(eventId)
      if (ours.has(eventId) || isOpenHammyEventId(event['external_id'])) continue
      const imported = this.convert(eventId, event)
      if (imported === null) continue
      rideable.add(eventId)
      this.take(eventId, imported)
    }
    this.dropGone(oldest, newest, present, rideable)
    await this.noticeDeleted(oldest, newest, present)
    db.transaction(() => {
      db.prepare('DELETE FROM intervals_skipped WHERE profile_id = ?').run(profileId)
      const insert = db.prepare('INSERT OR REPLACE INTO intervals_skipped (profile_id, event_id, day, name, reason) VALUES (?, ?, ?, ?, ?)')
      for (const { eventId, skip } of this.skipped) insert.run(profileId, eventId, skip.day, skip.name, skip.reason)
    })()
  }

  /** The workout an event stands for, or null (after noting why) when openHammy can't ride it. */
  private convert(eventId: string, event: Record<string, unknown>): { name: string; day: string; document: string } | null {
    const startDate = typeof event['start_date_local'] === 'string' ? event['start_date_local'].slice(0, 10) : ''
    const day = /^\d{4}-\d{2}-\d{2}$/u.test(startDate) ? startDate : this.today
    const eventName = typeof event['name'] === 'string' && event['name'].trim() !== '' ? event['name'] : null
    const name = importedWorkoutName(eventName, 'Workout from intervals.icu')
    const skip = (reason: string): null => {
      this.skipped.push({ eventId, skip: { direction: 'in', day, name, reason } })
      return null
    }
    const workout = isRecord(event['workout']) ? event['workout'] : {}
    const encoded = [event['workout_file_base64'], workout['workout_file_base64']].find((value): value is string => typeof value === 'string' && value !== '')
    const reason = eventSkipReason({ type: event['type'], hasFile: encoded !== undefined })
    if (reason !== null) return skip(reason)
    const decoded = FitWorkoutImport.decode(new Uint8Array(Buffer.from(encoded!, 'base64')), this.c.ftp)
    if (!decoded.ok) return skip(fitImportErrorText(decoded.error))
    return { name, day, document: JSON.stringify(workoutToJSON(makeWorkout(decoded.workout.steps))) }
  }

  /** Makes or changes the entry of an event. */
  private take(eventId: string, event: { name: string; day: string; document: string }): void {
    const { db, profileId } = this.c
    const held = db.prepare("SELECT * FROM intervals_events WHERE profile_id = ? AND origin = 'pull' AND event_id = ? AND state = 'synced'").get(profileId, eventId) as EventDb | undefined
    const key = sha(`${event.day}\n${event.name}\n${event.document}`)
    const body = (revision: number, entryId: string, ridden: string | null) => ({
      base_revision: revision,
      day: event.day,
      workout_source: 'mine',
      workout_id: entryId,
      name: event.name,
      focus: customFocus,
      detail: 'From intervals.icu',
      document: JSON.parse(event.document) as unknown,
      ...(ridden === null ? {} : { ride_id: ridden }),
    })
    if (held === undefined) {
      let entryId = pulledEntryId(eventId)
      // An earlier entry of this event was removed when the event went away; a removed entry's id stays taken.
      for (let n = 2; db.prepare('SELECT 1 FROM plan_entries WHERE profile_id = ? AND id = ?').get(profileId, entryId) !== undefined; n += 1) entryId = `${pulledEntryId(eventId)}-${n}`
      pushPlanEntry(db, this.c.now, profileId, entryId, body(0, entryId, null), 'intervals', true)
      this.record(entryId, 'pull', 'synced', eventId, key)
      return
    }
    if (held.sent_key === key) return
    const row = db.prepare('SELECT * FROM plan_entries WHERE profile_id = ? AND id = ?').get(profileId, held.entry_id) as PlanEntryDb | undefined
    // What has been ridden stays as it was ridden.
    if (row === undefined || row.deleted_at !== null || row.ride_id !== null) return
    pushPlanEntry(db, this.c.now, profileId, row.id, body(row.revision, row.workout_id, null), null, true)
    this.record(row.id, 'pull', 'synced', eventId, key)
  }

  /** Entries whose event is gone from the calendar, or can no longer be ridden, are removed, unless they were ridden. */
  private dropGone(oldest: string, newest: string, present: ReadonlySet<string>, rideable: ReadonlySet<string>): void {
    const { db, profileId } = this.c
    const held = db.prepare("SELECT * FROM intervals_events WHERE profile_id = ? AND origin = 'pull' AND state = 'synced'").all(profileId) as EventDb[]
    for (const mapping of held) {
      if (mapping.event_id === null || rideable.has(mapping.event_id)) continue
      const row = db.prepare('SELECT * FROM plan_entries WHERE profile_id = ? AND id = ?').get(profileId, mapping.entry_id) as PlanEntryDb | undefined
      if (row === undefined || row.deleted_at !== null) {
        this.forget(mapping.entry_id)
        continue
      }
      // An event moved outside the days read is not seen, and its entry stays until the rider's calendar says otherwise.
      if (!present.has(mapping.event_id) && (row.day < oldest || row.day > newest)) continue
      if (row.ride_id === null) pushPlanEntry(db, this.c.now, profileId, row.id, { base_revision: row.revision, day: row.day, workout_source: row.workout_source, workout_id: row.workout_id, name: row.name, focus: row.focus, detail: row.detail, document: JSON.parse(row.document) as unknown, deleted: true }, null, true)
      this.forget(mapping.entry_id)
    }
  }

  /**
   * An event openHammy made that is missing from the days read may have been deleted on intervals.icu or moved
   * out of view: asking for it by id tells which. Deleted, it stays deleted there and openHammy sends no more for it.
   */
  private async noticeDeleted(oldest: string, newest: string, present: ReadonlySet<string>): Promise<void> {
    const { db, profileId, api, apiKey } = this.c
    const sent = db
      .prepare("SELECT m.* FROM intervals_events m JOIN plan_entries e ON e.profile_id = m.profile_id AND e.id = m.entry_id WHERE m.profile_id = ? AND m.origin = 'push' AND m.state = 'synced' AND m.event_id IS NOT NULL AND e.deleted_at IS NULL AND e.day BETWEEN ? AND ?")
      .all(profileId, oldest, newest) as EventDb[]
    for (const mapping of sent) {
      if (present.has(mapping.event_id!)) continue
      const reply = await api.event(apiKey, mapping.event_id!)
      if (this.halts(reply)) return
      if (reply.status === 404) this.record(mapping.entry_id, 'push', 'detached', mapping.event_id, mapping.sent_key)
    }
  }
}

/** The entries openHammy could not send, with the reason, for the list in Plan. */
export function sendSkips(db: Db, profileId: string): PlanSyncSkip[] {
  const rows = db
    .prepare("SELECT e.day, e.name, m.detail FROM intervals_events m JOIN plan_entries e ON e.profile_id = m.profile_id AND e.id = m.entry_id WHERE m.profile_id = ? AND m.origin = 'push' AND m.state = 'failed' AND e.deleted_at IS NULL ORDER BY e.day, e.id")
    .all(profileId) as { day: string; name: string; detail: string | null }[]
  return rows.map((row) => ({ direction: 'out', day: row.day, name: row.name, reason: row.detail ?? 'It could not be sent' }))
}

/**
 * The rider disconnects: workouts read from the calendar are no longer intervals.icu's to edit. Those not
 * ridden leave the Plan; a ridden one stays, as the rider's own.
 */
export function releasePulledEntries(db: Db, now: Date, profileId: string): void {
  const rows = db.prepare("SELECT * FROM plan_entries WHERE profile_id = ? AND made_by = 'intervals' AND deleted_at IS NULL").all(profileId) as PlanEntryDb[]
  for (const row of rows) {
    if (row.ride_id === null) {
      pushPlanEntry(db, now, profileId, row.id, { base_revision: row.revision, day: row.day, workout_source: row.workout_source, workout_id: row.workout_id, name: row.name, focus: row.focus, detail: row.detail, document: JSON.parse(row.document) as unknown, deleted: true }, null, true)
    } else {
      db.prepare('UPDATE plan_entries SET made_by = NULL, revision = revision + 1, updated_at = ?, seq = ? WHERE profile_id = ? AND id = ?').run(timestamp(now), nextSeq(db), profileId, row.id)
    }
  }
}
