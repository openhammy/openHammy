import { VERSION } from '../version'

/**
 * Why a call to intervals.icu did not give an answer to act on:
 * - `rejected`: intervals.icu does not accept the key (HTTP 401 or 403), which no retry mends;
 * - `unavailable`: it could not be reached, was slow, or said to come back later.
 */
export class IntervalsFailure extends Error {
  readonly kind: 'rejected' | 'unavailable'

  constructor(kind: IntervalsFailure['kind']) {
    super(kind)
    this.name = 'IntervalsFailure'
    this.kind = kind
  }
}

/** intervals.icu's answer to a call. `body` is whatever JSON it sent (or empty). */
export interface IntervalsReply {
  readonly status: number
  readonly ok: boolean
  /** Seconds a Retry-After header asked to wait (a 429's way of saying when); null when there is none. */
  readonly retryAfterSeconds: number | null
  readonly body: Record<string, unknown>
  /** What intervals.icu sent when it sent a list; empty otherwise. */
  readonly items: readonly unknown[]
}

const TIMEOUT_MS = 20_000

/** The seconds in a Retry-After header, as the delay form; its date form is not used by intervals.icu and counts as none. */
function retryAfter(header: string | null): number | null {
  if (header === null || !/^\d{1,6}$/u.test(header.trim())) return null
  return Number(header.trim())
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The server's calls to intervals.icu: the rider's own account, reached with the rider's own API key
 * (`0` as the athlete id means the key's owner). Nothing is sent until a rider connects, a ride uploads
 * or an FTP or weight changes, and nothing intervals.icu sends is passed on to the browser except the
 * athlete's name and the state of an upload.
 */
export class IntervalsApi {
  constructor(
    private readonly baseUrl: string,
    private readonly send: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  private async call(apiKey: string, path: string, init: RequestInit): Promise<IntervalsReply> {
    // The key goes in the Authorization header with the fixed user name API_KEY, never in an address.
    const basic = Buffer.from(`API_KEY:${apiKey}`).toString('base64')
    let response: Response
    try {
      response = await this.send(`${this.baseUrl}/api/v1${path}`, { ...init, headers: { ...init.headers, Authorization: `Basic ${basic}`, 'User-Agent': `openHammy/${VERSION}` }, signal: AbortSignal.timeout(TIMEOUT_MS) })
    } catch {
      throw new IntervalsFailure('unavailable')
    }
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      // not JSON, or empty
    }
    return { status: response.status, ok: response.ok, retryAfterSeconds: retryAfter(response.headers.get('retry-after')), body: isRecord(body) ? body : {}, items: Array.isArray(body) ? body : [] }
  }

  /** The athlete the key belongs to, or a failure: `rejected` for a key intervals.icu does not accept. */
  async athlete(apiKey: string): Promise<{ readonly id: string; readonly name: string }> {
    const reply = await this.call(apiKey, '/athlete/0', {})
    if (reply.status === 401 || reply.status === 403) throw new IntervalsFailure('rejected')
    const { id, name } = reply.body
    if (!reply.ok || (typeof id !== 'string' && typeof id !== 'number')) throw new IntervalsFailure('unavailable')
    return { id: String(id), name: typeof name === 'string' && name.trim() !== '' ? name.trim() : String(id) }
  }

  /** Sends a FIT file as an activity. `externalId` is what a later look at it can tell it by; the file's own hash is what removes a second send. */
  upload(apiKey: string, file: { readonly bytes: Uint8Array; readonly name: string; readonly externalId: string; readonly pairedEventId?: string }): Promise<IntervalsReply> {
    const query = new URLSearchParams({ name: file.name.slice(0, 200), external_id: file.externalId, device_name: 'openHammy' })
    // The planned workout the ride followed, so intervals.icu shows how the ride matched it.
    if (file.pairedEventId !== undefined) query.set('paired_event_id', file.pairedEventId)
    const form = new FormData()
    form.set('file', new Blob([new Uint8Array(file.bytes)], { type: 'application/octet-stream' }), `${file.externalId}.fit`)
    return this.call(apiKey, `/athlete/0/activities?${query.toString()}`, { method: 'POST', body: form })
  }

  /** Sets the indoor FTP of the Ride sport settings, which cover virtual rides too. */
  setIndoorFtp(apiKey: string, watts: number): Promise<IntervalsReply> {
    return this.call(apiKey, '/athlete/0/sport-settings/Ride?recalcHrZones=false', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ indoor_ftp: watts }),
    })
  }

  /** Sets the weight of one day (YYYY-MM-DD) in the wellness record; only that field changes. */
  setWeight(apiKey: string, date: string, kilograms: number): Promise<IntervalsReply> {
    return this.call(apiKey, `/athlete/0/wellness/${date}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ weight: kilograms }) })
  }

  /** The workout events of a calendar span (YYYY-MM-DD, both days included), each with its FIT workout file. */
  workouts(apiKey: string, oldest: string, newest: string): Promise<IntervalsReply> {
    const query = new URLSearchParams({ oldest, newest, category: 'WORKOUT', ext: 'fit' })
    return this.call(apiKey, `/athlete/0/events?${query.toString()}`, {})
  }

  event(apiKey: string, eventId: string): Promise<IntervalsReply> {
    return this.call(apiKey, `/athlete/0/events/${encodeURIComponent(eventId)}`, {})
  }

  createEvent(apiKey: string, event: Record<string, unknown>): Promise<IntervalsReply> {
    return this.call(apiKey, '/athlete/0/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(event) })
  }

  updateEvent(apiKey: string, eventId: string, event: Record<string, unknown>): Promise<IntervalsReply> {
    return this.call(apiKey, `/athlete/0/events/${encodeURIComponent(eventId)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(event) })
  }

  deleteEvent(apiKey: string, eventId: string): Promise<IntervalsReply> {
    return this.call(apiKey, `/athlete/0/events/${encodeURIComponent(eventId)}`, { method: 'DELETE' })
  }
}
