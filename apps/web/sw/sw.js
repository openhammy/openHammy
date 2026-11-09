// The openHammy service worker: it keeps the app shell and the curated catalog available offline.
// A plain script, no library. `vite build` copies it to dist/sw.js and fills in PRECACHE with the
// built files (see vite.config.ts); it is never registered by `vite dev`.
//
//   app files        cached when the worker installs, served from the cache first
//   page navigations the network first, the cached shell when offline
//   everything else  untouched (/api/*, /strava/*, other origins, writes)
//
// Nothing under /api is ever cached, on purpose: the household's data would otherwise stay in the
// browser after "Sign out" or a switch of rider, and could be shown to the next person. Because the
// worker never stores an API response, there is nothing to clear at sign-out or on a profile
// switch. If /api caching is ever added, it must come with clearing at both.

const VERSION = '__BUILD_VERSION__'
const CACHE = `openhammy-${VERSION}`
const PRECACHE = /*__PRECACHE__*/ []
const SHELL = '/'

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([SHELL, ...PRECACHE])).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('openhammy-') && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

async function networkFirst(request, fallbackKey) {
  const cache = await caches.open(CACHE)
  try {
    const response = await fetch(request)
    if (response.ok) await cache.put(fallbackKey, response.clone())
    return response
  } catch (error) {
    const cached = await cache.match(fallbackKey, { ignoreVary: true })
    if (cached !== undefined) return cached
    throw error
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE)
  // The precache was filled without an Origin header; the page's crossorigin script and stylesheet
  // requests carry one, so honouring `Vary: Origin` would miss every cached file offline.
  const cached = await cache.match(request, { ignoreVary: true })
  if (cached !== undefined) return cached
  const response = await fetch(request)
  if (response.ok) await cache.put(request, response.clone())
  return response
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return
  // Strava sends the browser back to /strava/callback; the server answers it with a redirect, never the app shell.
  if (url.pathname.startsWith('/strava/')) return
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, SHELL))
    return
  }
  event.respondWith(cacheFirst(request))
})
