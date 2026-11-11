import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'

type Listener = (event: unknown) => void

/** Runs the worker's source against a stand-in for the service worker scope and returns its listeners. */
function loadWorker(options: { stored?: Map<string, Response>; fetch?: () => Promise<Response>; onPut?: (key: string) => void } = {}) {
  const listeners = new Map<string, Listener>()
  const cached: string[][] = []
  const stored = options.stored ?? new Map<string, Response>()
  // Like Cache Storage behind a server that sends `Vary: Origin`: the stored entries were made
  // without an Origin header, so a lookup that honours Vary misses them.
  const match = (request: string | { url: string }, matchOptions?: { ignoreVary?: boolean }) => {
    const key = typeof request === 'string' ? request : new URL(request.url).pathname
    return Promise.resolve(matchOptions?.ignoreVary === true ? stored.get(key) : undefined)
  }
  const cache = { addAll: (urls: string[]) => Promise.resolve(void cached.push(urls)), match, put: (key: string | { url: string }) => Promise.resolve(options.onPut?.(typeof key === 'string' ? key : key.url)) }
  const scope = {
    location: new URL('https://openhammy.example.test/'),
    addEventListener: (type: string, listener: Listener) => void listeners.set(type, listener),
    skipWaiting: () => Promise.resolve(),
    clients: { claim: () => Promise.resolve() },
  }
  const caches = { open: () => Promise.resolve(cache), keys: () => Promise.resolve([] as string[]), delete: () => Promise.resolve(true) }
  const source = readFileSync(new URL('./sw.js', import.meta.url), 'utf8')
  new Function('self', 'caches', 'fetch', 'URL', source)(scope, caches, options.fetch ?? (() => Promise.resolve(new Response('ok'))), URL)
  return { listeners, cached }
}

/** Whether the worker takes over this request (calls `respondWith`). */
function handles(url: string, options: { method?: string; mode?: string } = {}): boolean {
  const { listeners } = loadWorker()
  let responded = false
  listeners.get('fetch')?.({ request: { url, method: options.method ?? 'GET', mode: options.mode ?? 'same-origin' }, respondWith: () => void (responded = true), waitUntil: () => undefined })
  return responded
}

afterEach(() => vi.useRealTimers())

describe('the service worker', () => {
  it('precaches the app shell when it installs', async () => {
    const { listeners, cached } = loadWorker()
    let pending: Promise<unknown> = Promise.resolve()
    listeners.get('install')?.({ waitUntil: (promise: Promise<unknown>) => void (pending = promise) })
    await pending
    expect(cached[0]?.[0]).toBe('/')
  })

  it('serves the app shell and its files', () => {
    expect(handles('https://openhammy.example.test/', { mode: 'navigate' })).toBe(true)
    expect(handles('https://openhammy.example.test/assets/index-abc.js')).toBe(true)
  })

  it('serves cached files and the shell offline even when the server sent Vary: Origin', async () => {
    const stored = new Map([
      ['/', new Response('shell')],
      ['/assets/index-abc.js', new Response('script')],
    ])
    const offline = () => Promise.reject(new TypeError('Failed to fetch'))
    const respond = async (url: string, mode: string) => {
      const { listeners } = loadWorker({ stored, fetch: offline })
      let response: Promise<Response> | undefined
      listeners.get('fetch')?.({ request: { url, method: 'GET', mode, headers: new Headers({ Origin: 'https://openhammy.example.test' }) }, respondWith: (r: Promise<Response>) => void (response = r), waitUntil: () => undefined })
      return (await response)?.text()
    }
    expect(await respond('https://openhammy.example.test/assets/index-abc.js', 'cors')).toBe('script')
    expect(await respond('https://openhammy.example.test/today', 'navigate')).toBe('shell')
  })

  it('leaves the API alone, so no household data is kept in the browser', () => {
    expect(handles('https://openhammy.example.test/api/profiles')).toBe(false)
    expect(handles('https://openhammy.example.test/api/export')).toBe(false)
    expect(handles('https://openhammy.example.test/api')).toBe(false)
  })

  it('leaves the Strava callback to the server, which answers it with a redirect and never with the app shell', () => {
    expect(handles('https://openhammy.example.test/strava/callback?state=x&code=y', { mode: 'navigate' })).toBe(false)
  })

  it('never stores an API answer, so there is nothing to clear at sign-out or when the rider changes', async () => {
    const puts: string[] = []
    const { listeners } = loadWorker({ onPut: (key) => puts.push(key) })
    for (const url of ['https://openhammy.example.test/api/profiles', 'https://openhammy.example.test/api/profiles/p/changes?after=0']) {
      listeners.get('fetch')?.({ request: { url, method: 'GET', mode: 'cors' }, respondWith: () => undefined, waitUntil: () => undefined })
    }
    expect(puts).toEqual([])
  })

  it('leaves writes and other origins alone', () => {
    expect(handles('https://openhammy.example.test/api/profiles', { method: 'PUT' })).toBe(false)
    expect(handles('https://elsewhere.example.test/app.js')).toBe(false)
  })

  describe('a page load when the network is slow or gone', () => {
    const shell = () => new Map([['/', new Response('shell')]])

    /** Loads a page through the worker; `fetched` is what the network does, and `updates` collects what the worker keeps running after it has answered. */
    async function load(fetched: () => Promise<Response>, stored = shell()) {
      const puts: string[] = []
      const { listeners } = loadWorker({ stored, fetch: fetched, onPut: (key) => puts.push(key) })
      let response: Promise<Response> | undefined
      const updates: Promise<unknown>[] = []
      listeners.get('fetch')?.({
        request: { url: 'https://openhammy.example.test/plan', method: 'GET', mode: 'navigate' },
        respondWith: (r: Promise<Response>) => void (response = r),
        waitUntil: (p: Promise<unknown>) => void updates.push(p),
      })
      return { response: response!, updates, puts }
    }

    it('shows the page the network sends when it answers in time, and keeps it for next time', async () => {
      const { response, puts } = await load(() => Promise.resolve(new Response('fresh shell')))
      expect(await (await response).text()).toBe('fresh shell')
      expect(puts).toEqual(['/'])
    })

    it('opens the cached shell once the network has been quiet for four seconds, and still brings the cache up to date when it answers', async () => {
      vi.useFakeTimers()
      let answer: (response: Response) => void = () => undefined
      const { response, updates, puts } = await load(() => new Promise<Response>((resolve) => (answer = resolve)))
      const settled = vi.fn()
      void response.then(settled)
      await vi.advanceTimersByTimeAsync(3900)
      expect(settled).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(200)
      expect(await (await response).text()).toBe('shell')
      expect(puts).toEqual([])
      answer(new Response('late shell'))
      await Promise.all(updates)
      expect(puts).toEqual(['/'])
    })

    it('waits for the network when there is no cached shell to open', async () => {
      vi.useFakeTimers()
      let answer: (response: Response) => void = () => undefined
      const { response } = await load(() => new Promise<Response>((resolve) => (answer = resolve)), new Map())
      const settled = vi.fn()
      void response.then(settled)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(settled).not.toHaveBeenCalled()
      answer(new Response('first shell'))
      expect(await (await response).text()).toBe('first shell')
    })

    it('fails when the network fails and nothing is cached', async () => {
      const { response } = await load(() => Promise.reject(new TypeError('Failed to fetch')), new Map())
      await expect(response).rejects.toThrow('Failed to fetch')
    })
  })
})
