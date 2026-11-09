// A stand-in for Strava, for the server's tests and the end-to-end test: just enough of its OAuth and
// upload endpoints to connect an athlete, take a FIT file, say when it is processed, and be revoked.
// It speaks fetch's Request and Response, so the server's tests hand its `handle` to the server as its
// `fetch`, and the end-to-end test puts it behind a real port. It never touches the network itself.

export interface RecordedRequest {
  readonly method: string
  readonly path: string
  readonly headers: Headers
  /** The form fields (and, for a file, its bytes under the field's name). */
  readonly fields: Record<string, string>
  readonly file: Uint8Array | null
}

interface Grant {
  accessToken: string
  refreshToken: string
  expiresAt: number
}

interface Upload {
  id: number
  externalId: string
  polls: number
  activityId: number | null
  error: string | null
}

export interface FakeStravaOptions {
  readonly clientId?: string
  readonly clientSecret?: string
  /** Unix seconds; the tests pass their own clock. */
  readonly now?: () => number
}

export class FakeStrava {
  readonly clientId: string
  readonly clientSecret: string
  readonly requests: RecordedRequest[] = []
  /** Files Strava accepted, newest last. */
  readonly files: { readonly externalId: string; readonly name: string; readonly bytes: Uint8Array }[] = []
  /** The athlete who signs in; changing it signs in someone else. */
  athlete = { id: 9001, firstname: 'Ada', lastname: 'Rider' }
  /** How long an access token lasts, in seconds (Strava's is six hours). */
  tokenLifetime = 6 * 60 * 60
  /** What the authorize page does: send the browser back with a code, or with the athlete saying no. */
  approve = true
  /** The scope Strava reports back, as the athlete left it. */
  grantedScope = 'read,activity:write'
  /** Answer every API call with this status, as when Strava is down or rate limiting. */
  failWith: number | null = null
  /** Fail every call without an answer, as when the network is down. */
  unreachable = false
  /** Answer the next upload with this refusal instead of taking the file. */
  rejectNextUpload: string | null = null
  /** How many times an upload is asked about before it is done. */
  pollsUntilDone = 1
  /** Answer a repeated external id with `duplicate of activity <id>` instead of a new activity. */
  duplicateActivity = 777
  /** Answer the next upload with 401, as when Strava has ended an access token early. */
  refuseNextUpload = false
  /** Make the poll for the next upload report an error. */
  failNextProcessing: string | null = null

  private readonly now: () => number
  private codes = new Map<string, string>()
  private grants: Grant[] = []
  private revoked = new Set<string>()
  private uploads: Upload[] = []
  private counter = 0
  private nextActivity = 5000
  /** Athletes who took openHammy out of their settings on strava.com. */
  private athleteRevoked = false

  constructor(options: FakeStravaOptions = {}) {
    this.clientId = options.clientId ?? '123456'
    this.clientSecret = options.clientSecret ?? 'f'.repeat(40)
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000))
  }

  /** The athlete removes openHammy on strava.com: every token stops working. */
  revokeOnStrava(): void {
    this.athleteRevoked = true
  }

  /** The athlete connects again after having revoked. */
  reauthorize(): void {
    this.athleteRevoked = false
  }

  /** Requests to `path`, in order. */
  to(path: string): RecordedRequest[] {
    return this.requests.filter((request) => request.path === path)
  }

  /** The `fetch` the server's tests give the server. */
  readonly fetch: typeof fetch = async (input, init) => {
    if (this.unreachable) throw new TypeError('fetch failed')
    return this.handle(new Request(input as string, init))
  }

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const recorded = await this.record(request, url)
    const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

    if (request.method === 'GET' && url.pathname === '/oauth/authorize') return this.authorize(url)
    if (this.failWith !== null) return json(this.failWith, { message: 'down' })

    if (request.method === 'POST' && url.pathname === '/oauth/token') return this.token(recorded.fields, json)
    if (request.method === 'POST' && url.pathname === '/oauth/revoke') {
      const basic = `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64')}`
      if (request.headers.get('authorization') !== basic) return json(401, { message: 'Authorization Error' })
      const token = recorded.fields['token'] ?? ''
      this.revoked.add(token)
      if (this.grants.some((grant) => grant.accessToken === token)) this.athleteRevoked = true
      return json(200, {})
    }
    if (url.pathname.startsWith('/api/v3/uploads')) {
      if (!this.authorized(request)) return json(401, { message: 'Authorization Error' })
      if (request.method === 'POST' && url.pathname === '/api/v3/uploads' && this.refuseNextUpload) {
        this.refuseNextUpload = false
        return json(401, { message: 'Authorization Error' })
      }
      if (request.method === 'POST' && url.pathname === '/api/v3/uploads') return this.accept(recorded, json)
      const match = /^\/api\/v3\/uploads\/(\d+)$/u.exec(url.pathname)
      if (request.method === 'GET' && match !== null) return this.progress(Number(match[1]), json)
    }
    return json(404, { message: 'Not Found' })
  }

  private async record(request: Request, url: URL): Promise<RecordedRequest> {
    const fields: Record<string, string> = {}
    let file: Uint8Array | null = null
    if (request.method === 'POST') {
      const type = request.headers.get('content-type') ?? ''
      if (type.startsWith('multipart/form-data')) {
        for (const [name, value] of (await request.formData()).entries()) {
          if (typeof value === 'string') fields[name] = value
          else file = new Uint8Array(await value.arrayBuffer())
        }
      } else if (type.startsWith('application/x-www-form-urlencoded')) {
        for (const [name, value] of new URLSearchParams(await request.text())) fields[name] = value
      }
    }
    const recorded = { method: request.method, path: url.pathname, headers: request.headers, fields, file }
    this.requests.push(recorded)
    return recorded
  }

  private authorize(url: URL): Response {
    const redirect = url.searchParams.get('redirect_uri')
    if (redirect === null || url.searchParams.get('client_id') !== this.clientId) return new Response('Bad Request', { status: 400 })
    const back = new URL(redirect)
    const state = url.searchParams.get('state')
    if (state !== null) back.searchParams.set('state', state)
    if (!this.approve) {
      back.searchParams.set('error', 'access_denied')
    } else {
      const code = `code-${++this.counter}`
      this.codes.set(code, this.clientId)
      back.searchParams.set('code', code)
      back.searchParams.set('scope', this.grantedScope)
    }
    return new Response(null, { status: 302, headers: { Location: back.toString() } })
  }

  private issue(): Grant {
    const grant = { accessToken: `access-${++this.counter}`, refreshToken: `refresh-${++this.counter}`, expiresAt: this.now() + this.tokenLifetime }
    this.grants.push(grant)
    return grant
  }

  private token(fields: Record<string, string>, json: (status: number, body: unknown) => Response): Response {
    if (fields['client_id'] !== this.clientId || fields['client_secret'] !== this.clientSecret) return json(401, { message: 'Authorization Error' })
    if (fields['grant_type'] === 'authorization_code') {
      const code = fields['code'] ?? ''
      if (!this.codes.delete(code)) return json(400, { message: 'Bad Request' })
      this.athleteRevoked = false
      const grant = this.issue()
      return json(200, { token_type: 'Bearer', access_token: grant.accessToken, refresh_token: grant.refreshToken, expires_at: grant.expiresAt, athlete: this.athlete })
    }
    if (fields['grant_type'] === 'refresh_token') {
      // A refresh token is good once: Strava hands out a new one with every renewal.
      const latest = this.grants.at(-1)
      if (this.athleteRevoked || latest === undefined || latest.refreshToken !== fields['refresh_token']) return json(400, { message: 'Bad Request' })
      const grant = this.issue()
      return json(200, { token_type: 'Bearer', access_token: grant.accessToken, refresh_token: grant.refreshToken, expires_at: grant.expiresAt })
    }
    return json(400, { message: 'Bad Request' })
  }

  private authorized(request: Request): boolean {
    const header = request.headers.get('authorization') ?? ''
    const token = header.replace(/^Bearer\s+/iu, '')
    const latest = this.grants.at(-1)
    return !this.athleteRevoked && latest !== undefined && latest.accessToken === token && latest.expiresAt > this.now() && !this.revoked.has(token)
  }

  private accept(request: RecordedRequest, json: (status: number, body: unknown) => Response): Response {
    if (this.rejectNextUpload !== null) {
      const error = this.rejectNextUpload
      this.rejectNextUpload = null
      return json(400, { id: null, error, status: 'There was an error processing your activity.', activity_id: null })
    }
    const externalId = request.fields['external_id'] ?? ''
    if (this.uploads.some((upload) => upload.externalId === externalId)) {
      return json(200, { id: null, error: `${externalId} duplicate of activity ${this.duplicateActivity}`, status: 'There was an error processing your activity.', activity_id: null })
    }
    const upload: Upload = { id: 1000 + this.uploads.length, externalId, polls: 0, activityId: null, error: this.failNextProcessing }
    this.failNextProcessing = null
    this.uploads.push(upload)
    if (request.file !== null) this.files.push({ externalId, name: request.fields['name'] ?? '', bytes: request.file })
    return json(201, { id: upload.id, error: null, status: 'Your activity is still being processed.', activity_id: null })
  }

  private progress(id: number, json: (status: number, body: unknown) => Response): Response {
    const upload = this.uploads.find((candidate) => candidate.id === id)
    if (upload === undefined) return json(404, { message: 'Not Found' })
    upload.polls += 1
    if (upload.error !== null) return json(200, { id, error: upload.error, status: 'There was an error processing your activity.', activity_id: null })
    if (upload.polls >= this.pollsUntilDone) upload.activityId ??= this.nextActivity++
    return json(200, upload.activityId === null ? { id, error: null, status: 'Your activity is still being processed.', activity_id: null } : { id, error: null, status: 'Your activity is ready.', activity_id: upload.activityId })
  }
}
