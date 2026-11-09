import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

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
  listeners.get('fetch')?.({ request: { url, method: options.method ?? 'GET', mode: options.mode ?? 'same-origin' }, respondWith: () => void (responded = true) })
  return responded
}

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
      listeners.get('fetch')?.({ request: { url, method: 'GET', mode, headers: new Headers({ Origin: 'https://openhammy.example.test' }) }, respondWith: (r: Promise<Response>) => void (response = r) })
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
      listeners.get('fetch')?.({ request: { url, method: 'GET', mode: 'cors' }, respondWith: () => undefined })
    }
    expect(puts).toEqual([])
  })

  it('leaves writes and other origins alone', () => {
    expect(handles('https://openhammy.example.test/api/profiles', { method: 'PUT' })).toBe(false)
    expect(handles('https://elsewhere.example.test/app.js')).toBe(false)
  })
})
