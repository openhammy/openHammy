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
    let response: Response
    try {
      response = await this.send(path, {
        method,
        credentials: 'same-origin',
        headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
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
    const failure = code ?? (response.status >= 500 ? 'server_error' : `http_${response.status}`)
    if (response.status === 401 && SIGNED_OUT_CODES.has(failure)) for (const listener of [...this.listeners]) listener()
    throw new HttpError(response.status, failure)
  }

  get<T>(path: string): Promise<Reply<T>> {
    return this.request<T>('GET', path)
  }
}

function errorCode(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null
  const error = (body as { error?: unknown }).error
  if (typeof error !== 'object' || error === null) return null
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : null
}
