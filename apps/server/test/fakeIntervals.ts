// A stand-in for intervals.icu, for the server's tests: just enough of its API to say whose key it is,
// take a FIT file once, take an FTP and a weight, and refuse or fail when asked. It speaks fetch's
// Request and Response, so the tests hand its `fetch` to the server. It never touches the network.

export interface RecordedRequest {
  readonly method: string
  readonly path: string
  readonly query: URLSearchParams
  readonly headers: Headers
  readonly json: Record<string, unknown> | null
  readonly file: Uint8Array | null
}

export class FakeIntervals {
  readonly requests: RecordedRequest[] = []
  /** The keys intervals.icu accepts, each for an athlete. */
  readonly keys = new Map<string, { id: string; name: string }>([['abc12345key', { id: 'i1001', name: 'Ada Rider' }]])
  /** Activities taken, by the hash of the file: a second send of the same bytes makes no new activity. */
  readonly activities = new Map<string, string>()
  /** Answer every API call with this status, as when intervals.icu is down. */
  failWith: number | null = null
  /** Seconds sent as Retry-After with a failWith answer, as when intervals.icu says 429. */
  retryAfter: number | null = null
  /** Answer FTP and weight writes with this status, as when intervals.icu does not know the request. */
  refuseBodyWith: number | null = null
  /** Runs while an FTP write is in flight, before it is answered: the rider changing something meanwhile. */
  duringFtpWrite: (() => Promise<void>) | null = null
  /** Runs while an event is being made, before it is answered: the rider changing the plan meanwhile. */
  duringEventCreate: (() => Promise<void>) | null = null
  /** Answer the next POST, PUT or DELETE of an event with this status, then answer normally: a listing still works. */
  failNextEventWrite: number | null = null
  /** Fail every call without an answer, as when the network is down. */
  unreachable = false
  /** Answer the next upload with this status and message instead of taking the file. */
  rejectNextUpload: { status: number; message: string } | null = null
  /** The rider's calendar, by event id. Events openHammy makes land here; a test adds the ones intervals.icu made. */
  readonly events = new Map<number, Record<string, unknown>>()
  private nextActivity = 5000
  private nextEvent = 9000

  /** An event made on intervals.icu itself, such as a coach's or the rider's own: it has no openHammy external id. */
  addEvent(event: Record<string, unknown>): number {
    const id = this.nextEvent++
    this.events.set(id, { id, category: 'WORKOUT', type: 'Ride', ...event })
    return id
  }

  /** Takes a key back, as when the rider deletes it in their settings. */
  revoke(key: string): void {
    this.keys.delete(key)
  }

  /** Requests whose path ends with `suffix`, in order. */
  to(method: string, suffix: string): RecordedRequest[] {
    return this.requests.filter((request) => request.method === method && request.path.endsWith(suffix))
  }

  readonly fetch: typeof fetch = async (input, init) => {
    if (this.unreachable) throw new TypeError('fetch failed')
    return this.handle(new Request(input as string, init))
  }

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
    let body: Record<string, unknown> | null = null
    let file: Uint8Array | null = null
    const type = request.headers.get('content-type') ?? ''
    if (type.startsWith('multipart/form-data')) {
      for (const [, value] of (await request.formData()).entries()) if (typeof value !== 'string') file = new Uint8Array(await value.arrayBuffer())
    } else if (type.startsWith('application/json')) {
      body = (await request.json()) as Record<string, unknown>
    }
    this.requests.push({ method: request.method, path: url.pathname, query: url.searchParams, headers: request.headers, json: body, file })
    if (this.failWith !== null) return new Response(JSON.stringify({ error: 'down' }), { status: this.failWith, headers: { 'Content-Type': 'application/json', ...(this.retryAfter === null ? {} : { 'Retry-After': String(this.retryAfter) }) } })

    const header = request.headers.get('authorization') ?? ''
    const expected = /^Basic (.+)$/u.exec(header)?.[1]
    const decoded = expected === undefined ? '' : Buffer.from(expected, 'base64').toString()
    const athlete = decoded.startsWith('API_KEY:') ? this.keys.get(decoded.slice('API_KEY:'.length)) : undefined
    if (athlete === undefined) return json(401, { error: 'Unauthorized' })

    if (request.method === 'GET' && url.pathname === '/api/v1/athlete/0') return json(200, { id: athlete.id, name: athlete.name })
    if (request.method === 'POST' && url.pathname === '/api/v1/athlete/0/activities') {
      if (this.rejectNextUpload !== null) {
        const { status, message } = this.rejectNextUpload
        this.rejectNextUpload = null
        return json(status, { error: message })
      }
      const hash = Buffer.from(file ?? new Uint8Array()).toString('base64')
      // The real service answers a repeated file with 200 and the activity it already has (seen live), not an empty list.
      const known = this.activities.get(hash)
      if (known !== undefined) return json(200, { icu_athlete_id: athlete.id, id: known, activities: [{ id: known }] })
      const id = `i${this.nextActivity++}`
      this.activities.set(hash, id)
      return json(201, { icu_athlete_id: athlete.id, activities: [{ id }] })
    }
    const eventPath = /^\/api\/v1\/athlete\/0\/events(?:\/(\d+))?$/u.exec(url.pathname)
    if (eventPath !== null) {
      const id = eventPath[1] === undefined ? null : Number(eventPath[1])
      if (id === null && request.method === 'GET') {
        const [oldest, newest] = [url.searchParams.get('oldest') ?? '', url.searchParams.get('newest') ?? '']
        const inside = [...this.events.values()].filter((event) => String(event['start_date_local']).slice(0, 10) >= oldest && String(event['start_date_local']).slice(0, 10) <= newest)
        return new Response(JSON.stringify(inside), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (this.failNextEventWrite !== null && request.method !== 'GET') {
        const status = this.failNextEventWrite
        this.failNextEventWrite = null
        return json(status, { error: 'down' })
      }
      if (id === null && request.method === 'POST') {
        await this.duringEventCreate?.()
        const made = this.nextEvent++
        this.events.set(made, { ...body, id: made })
        return json(201, { ...body, id: made })
      }
      const held = id === null ? undefined : this.events.get(id)
      if (id !== null && held === undefined) return json(404, { error: 'Not Found' })
      if (id !== null && request.method === 'GET') return json(200, held)
      if (id !== null && request.method === 'PUT') {
        this.events.set(id, { ...held, ...body, id })
        return json(200, this.events.get(id))
      }
      if (id !== null && request.method === 'DELETE') {
        this.events.delete(id)
        return json(200, {})
      }
    }
    if (request.method === 'PUT' && this.refuseBodyWith !== null) return json(this.refuseBodyWith, { error: 'Not accepted' })
    if (request.method === 'PUT' && url.pathname === '/api/v1/athlete/0/sport-settings/Ride') {
      await this.duringFtpWrite?.()
      return json(200, body ?? {})
    }
    if (request.method === 'PUT' && /^\/api\/v1\/athlete\/0\/wellness\/\d{4}-\d{2}-\d{2}$/u.test(url.pathname)) return json(200, body ?? {})
    return json(404, { error: 'Not Found' })
  }
}
