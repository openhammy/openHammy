import { STRAVA_SCOPE } from '@openhammy/domain'

/** The household's own Strava app: the client id and secret from strava.com/settings/api. */
export interface AppCredentials {
  readonly clientId: string
  readonly clientSecret: string
}

/**
 * Why a call to Strava did not give an answer to act on:
 * - `rejected`: Strava refused the grant or the app's credentials (HTTP 400 or 401 from the token endpoint), which no retry mends;
 * - `unavailable`: it could not be reached, was slow, or said to come back later.
 */
export class StravaFailure extends Error {
  readonly kind: 'rejected' | 'unavailable'

  constructor(kind: StravaFailure['kind']) {
    super(kind)
    this.name = 'StravaFailure'
    this.kind = kind
  }
}

export interface TokenReply {
  readonly accessToken: string
  readonly refreshToken: string
  /** Unix seconds. */
  readonly expiresAt: number
  readonly athlete: { readonly id: number; readonly name: string } | null
}

/** Strava's answer to an upload or to asking about one. `body` is whatever JSON it sent (or null). */
export interface StravaReply {
  readonly status: number
  readonly ok: boolean
  readonly body: Record<string, unknown>
}

const TIMEOUT_MS = 20_000

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The server's only outbound calls: the household's own Strava app, at strava.com. Nothing is sent
 * until a rider connects or a ride uploads, and nothing that Strava sends is passed on to the browser
 * except the athlete's name and the state of an upload.
 */
export class StravaApi {
  constructor(
    private readonly baseUrl: string,
    private readonly send: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  /** Where the rider's browser goes to allow openHammy to add activities. */
  authorizeUrl(clientId: string, redirectUri: string, state: string): string {
    const query = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', approval_prompt: 'auto', scope: STRAVA_SCOPE, state })
    return `${this.baseUrl}/oauth/authorize?${query.toString()}`
  }

  private async call(path: string, init: RequestInit): Promise<Response> {
    try {
      return await this.send(`${this.baseUrl}${path}`, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
    } catch {
      throw new StravaFailure('unavailable')
    }
  }

  private async read(response: Response): Promise<StravaReply> {
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      // not JSON, or empty
    }
    return { status: response.status, ok: response.ok, body: isRecord(body) ? body : {} }
  }

  /** Trades a one-time code, or a refresh token, for tokens. */
  async token(credentials: AppCredentials, grant: Readonly<Record<string, string>>): Promise<TokenReply> {
    const response = await this.call('/oauth/token', {
      method: 'POST',
      body: new URLSearchParams({ client_id: credentials.clientId, client_secret: credentials.clientSecret, ...grant }),
    })
    if (response.status === 400 || response.status === 401) throw new StravaFailure('rejected')
    if (!response.ok) throw new StravaFailure('unavailable')
    const { body } = await this.read(response)
    const expiresAt = body['expires_at']
    if (typeof body['access_token'] !== 'string' || typeof body['refresh_token'] !== 'string' || typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) throw new StravaFailure('unavailable')
    const athlete = body['athlete']
    const named = isRecord(athlete) && typeof athlete['id'] === 'number' ? athlete : null
    return {
      accessToken: body['access_token'],
      refreshToken: body['refresh_token'],
      expiresAt,
      athlete:
        named === null
          ? null
          : { id: named['id'] as number, name: [named['firstname'], named['lastname']].filter((part): part is string => typeof part === 'string' && part !== '').join(' ') },
    }
  }

  /**
   * Takes openHammy out of the athlete's authorized apps (`POST oauth/revoke`, which replaces the old
   * deauthorize call that stops working on 2027-06-01). The app's credentials go in a Basic header.
   * Strava answers 200 even for a token it no longer knows; anything else, a 401 for wrong credentials
   * included, is a failure the caller keeps the rider's tokens for.
   */
  async revoke(credentials: AppCredentials, token: string): Promise<boolean> {
    const basic = Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString('base64')
    const response = await this.call('/oauth/revoke', {
      method: 'POST',
      headers: { Authorization: `Basic ${basic}` },
      body: new URLSearchParams({ token, token_type_hint: 'access_token' }),
    })
    return response.ok
  }

  /** Sends a FIT file as a trainer ride. `externalId` is what makes a second send a duplicate. */
  async upload(token: string, file: { readonly bytes: Uint8Array; readonly name: string; readonly externalId: string }): Promise<StravaReply> {
    const form = new FormData()
    form.set('file', new Blob([new Uint8Array(file.bytes)], { type: 'application/octet-stream' }), file.externalId)
    form.set('data_type', 'fit')
    form.set('trainer', '1')
    form.set('name', file.name.slice(0, 200))
    form.set('external_id', file.externalId)
    return this.read(await this.call('/api/v3/uploads', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form }))
  }

  /** Asks how an upload is getting on. */
  async progress(token: string, uploadId: number): Promise<StravaReply> {
    return this.read(await this.call(`/api/v3/uploads/${uploadId}`, { headers: { Authorization: `Bearer ${token}` } }))
  }
}
