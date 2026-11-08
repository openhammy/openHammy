import { useCallback, useSyncExternalStore } from 'react'

// A small router for the shell's five pages. The app is a static single-page app: Cloudflare Pages
// answers every unknown path with index.html, and this picks the page from the path.

export type PageId = 'today' | 'plan' | 'library' | 'history' | 'profile'

export interface PageInfo {
  readonly id: PageId
  readonly path: string
  readonly title: string
}

export const pages: readonly PageInfo[] = [
  { id: 'today', path: '/', title: 'Today' },
  { id: 'plan', path: '/plan', title: 'Plan' },
  { id: 'library', path: '/library', title: 'Library' },
  { id: 'history', path: '/history', title: 'History' },
  { id: 'profile', path: '/profile', title: 'Profile' },
]

function cleanPath(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/u, '') : path
}

/** The ride a `/history/<ride id>` path names, or null for every other path. */
export function rideIdForPath(path: string): string | null {
  const match = /^\/history\/([^/]+)$/u.exec(cleanPath(path))
  if (match === null) return null
  try {
    return decodeURIComponent(match[1]!)
  } catch {
    return null
  }
}

export function ridePath(rideId: string): string {
  return `/history/${encodeURIComponent(rideId)}`
}

/** The page for a path; anything unknown is Today. A trailing slash is ignored, and a ride's page belongs to History. */
export function pageForPath(path: string): PageInfo {
  const clean = cleanPath(path)
  if (rideIdForPath(clean) !== null) return pages.find((page) => page.id === 'history')!
  return pages.find((page) => page.path === clean || (page.path !== '/' && clean.startsWith(`${page.path}/`))) ?? pages[0]!
}

function subscribe(listener: () => void): () => void {
  window.addEventListener('popstate', listener)
  return () => window.removeEventListener('popstate', listener)
}

export function navigate(path: string): void {
  if (window.location.pathname + window.location.search === path) return
  window.history.pushState(null, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

/** Changes the address without adding a step to the browser's history (the Plan page keeps its week there). */
export function replaceAddress(path: string): void {
  if (window.location.pathname + window.location.search === path) return
  window.history.replaceState(null, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

export function usePage(): { page: PageInfo; go: (path: string) => void; rideId: string | null } {
  const path = useSyncExternalStore(subscribe, () => window.location.pathname)
  const go = useCallback((target: string) => navigate(target), [])
  return { page: pageForPath(path), go, rideId: rideIdForPath(path) }
}

/** The address bar's path, for pages that read their own sub-paths. */
export function usePathname(): string {
  return useSyncExternalStore(subscribe, () => window.location.pathname)
}

/** The address bar's query string ("?day=2026-10-12", or an empty string), for pages that keep their place in it. */
export function useSearch(): string {
  return useSyncExternalStore(subscribe, () => window.location.search)
}
