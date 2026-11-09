/** What a failed call to the openHammy server carries: the HTTP status (0 when no answer came) and the server's machine-readable code, never anything the rider typed. */
export class HttpError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string) {
    super(code)
    this.name = 'HttpError'
    this.status = status
    this.code = code
  }
}

export interface Reply<T> {
  readonly status: number
  readonly body: T
}

export interface RequestOptions {
  /** Statuses besides 2xx whose body is returned instead of thrown: 409 for a compare-and-set conflict. */
  readonly accept?: readonly number[]
  /** A body of bytes (a ride's samples), sent as they are instead of the JSON `body`. */
  readonly bytes?: Uint8Array
  /** Headers besides the ones every request has. */
  readonly headers?: Readonly<Record<string, string>>
}

/** The codes of a 401 that mean "this browser is not signed in (any more)". */
const SIGNED_OUT_CODES = new Set(['not_signed_in', 'household_required'])

/**
 * The browser's one way to the server: same-origin `fetch` with JSON in and out. Anything that goes
 * wrong becomes an `HttpError` with the server's code (`network` when there was no answer). A 401 that
 * says the browser is not signed in is also announced to `onSignedOut` listeners, so the account
 * store can go back to the sign-in screen from wherever the call came from.
 */
export class HttpClient {
  private readonly send: typeof fetch
  private readonly listeners = new Set<() => void>()

  constructor(send: typeof fetch = (input, init) => fetch(input, init)) {
    this.send = send
  }

  /** Listens for "the server says this browser is signed out"; returns the unsubscribe function. */
  onSignedOut(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  async request<T>(method: string, path: string, body?: unknown, options: RequestOptions = {}): Promise<Reply<T>> {
    const headers: Record<string, string> = { Accept: 'application/json', ...options.headers }
    let payload: BodyInit | undefined
    if (options.bytes !== undefined) {
      headers['Content-Type'] = 'application/gzip'
      payload = options.bytes as BodyInit
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      payload = JSON.stringify(body)
    }
    let response: Response
    try {
      response = await this.send(path, { method, credentials: 'same-origin', headers, ...(payload === undefined ? {} : { body: payload }) })
    } catch {
      throw new HttpError(0, 'network')
    }
    let parsed: unknown
    try {
      parsed = await response.json()
    } catch {
      parsed = undefined
    }
    const code = errorCode(parsed)
    // A 409 can be a compare-and-set conflict (a body to read) or a refusal such as ride_already_planned (an error to throw).
    if (response.ok || (options.accept?.includes(response.status) === true && code === null)) return { status: response.status, body: parsed as T }
    throw this.failure(response.status, code)
  }

  get<T>(path: string): Promise<Reply<T>> {
    return this.request<T>('GET', path)
  }

  /** A GET whose answer is bytes, not JSON (a ride's samples). */
  async getBytes(path: string): Promise<Uint8Array> {
    let response: Response
    try {
      response = await this.send(path, { method: 'GET', credentials: 'same-origin' })
    } catch {
      throw new HttpError(0, 'network')
    }
    if (!response.ok) {
      let parsed: unknown
      try {
        parsed = await response.json()
      } catch {
        parsed = undefined
      }
      throw this.failure(response.status, errorCode(parsed))
    }
    try {
      return new Uint8Array(await response.arrayBuffer())
    } catch {
      throw new HttpError(0, 'network')
    }
  }

  private failure(status: number, code: string | null): HttpError {
    const failure = code ?? (status >= 500 ? 'server_error' : `http_${status}`)
    if (status === 401 && SIGNED_OUT_CODES.has(failure)) for (const listener of [...this.listeners]) listener()
    return new HttpError(status, failure)
  }
}

function errorCode(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null
  const error = (body as { error?: unknown }).error
  if (typeof error !== 'object' || error === null) return null
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : null
}
