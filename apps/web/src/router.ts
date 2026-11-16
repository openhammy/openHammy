import { useCallback, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { askToLeave, isHeld } from './nav/leaveGuard'
import { appPathname, browserPath } from './nav/base'
import { directionBetween, pathOnly, tabOf } from './nav/stack'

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

/** History's own page for the weekly chart, which no ride id (a UUID) can be. */
const trainingLoadSegment = 'training-load'

/** History's address for the weekly chart that opens from the Training load row. */
export const trainingLoadPath = `/history/${trainingLoadSegment}`

/** Whether a path is History's Training load page. */
export function isTrainingLoadPath(path: string): boolean {
  return cleanPath(path) === trainingLoadPath
}

/** The ride a `/history/<ride id>` path names, or null for every other path. */
export function rideIdForPath(path: string): string | null {
  const match = /^\/history\/([^/]+)$/u.exec(cleanPath(path))
  if (match === null || match[1] === trainingLoadSegment) return null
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

// ---------- moving between screens ----------
//
// Every address the app puts in the browser's history carries its place in this session's list of
// entries (`history.state.openhammy.index`), so Back can tell whether the screen it goes to is the
// entry just behind (then it is the browser's own Back, and the system's back gesture agrees) or not
// (then it replaces the address). A move one level deeper or shallower in a section slides with the View
// Transitions API where the browser has it; each screen's scroll position is kept for when it comes back.

export interface EntryState {
  readonly index: number
  /** Set on an entry an open sheet added (Android's back closes the sheet; see ui/sheet/useSheetHistory). */
  readonly sheet?: string
}

const listeners = new Set<() => void>()
/** The paths of this session's entries, by index; holes where the app was reloaded. */
const entries: string[] = []
const scrolls = new Map<string, number>()
let shownPath: string | null = null
let poppingListener: ((event: PopStateEvent) => void) | null = null
/** The next Back has been drawn already (a swipe), so it doesn't slide again. */
let drawnBack = false

const currentPath = (): string => appPathname() + window.location.search

/** This entry's state, or a fresh one for an entry the app didn't make. */
export function entryState(state: unknown = window.history.state): EntryState {
  const own = (state as { openhammy?: EntryState } | null)?.openhammy
  return own !== undefined && typeof own.index === 'number' ? own : { index: 0 }
}

/** The history state for `entry`, keeping whatever else the entry carried. */
export function withEntry(entry: EntryState, state: unknown = window.history.state): Record<string, unknown> {
  const base = typeof state === 'object' && state !== null ? (state as Record<string, unknown>) : {}
  return { ...base, openhammy: entry }
}

/** The path of the entry just behind this one, when this session made it. */
export function previousEntry(): string | undefined {
  return entries[entryState().index - 1]
}

function remember(path: string): void {
  entries.length = entryState().index + 1
  entries[entryState().index] = path
}

function notify(): void {
  for (const listener of [...listeners]) listener()
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** How long a screen that comes back is held at its old scroll position while its content loads in. */
const scrollHoldMs = 2000
/** What a person does to scroll for themselves, which ends the hold. */
const scrollInputs = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
let stopHolding: (() => void) | null = null

/**
 * Scrolls to `y` and holds it there for a moment. A screen that loads its list when it is shown is
 * short at first, so the browser stops the scroll early (and back at the top while it shows its
 * loading state); holding it brings the screen back where it was left once the content is in. The
 * person's own wheel, touch, click or key ends the hold, as does the next move.
 */
function scrollAndHold(y: number): void {
  stopHolding?.()
  if (window.scrollY !== y) window.scrollTo(0, y)
  if (y === 0) return
  const until = performance.now() + scrollHoldMs
  let frame = 0
  const stop = (): void => {
    window.cancelAnimationFrame(frame)
    for (const input of scrollInputs) window.removeEventListener(input, stop)
    if (stopHolding === stop) stopHolding = null
  }
  const hold = (): void => {
    if (window.scrollY !== y) window.scrollTo(0, y)
    if (performance.now() < until) frame = window.requestAnimationFrame(hold)
    else stop()
  }
  for (const input of scrollInputs) window.addEventListener(input, stop, { passive: true })
  stopHolding = stop
  frame = window.requestAnimationFrame(hold)
}

/** Draws the move from `from` to the address now in the browser: a slide for a push or pop, a swap otherwise. */
function show(from: string | null, animate: boolean): void {
  const to = currentPath()
  stopHolding?.()
  shownPath = to
  if (from !== null && pathOnly(from) === pathOnly(to)) {
    notify()
    return
  }
  if (from !== null) scrolls.set(from, window.scrollY)
  const direction = from === null ? 'none' : directionBetween(from, to)
  const tabSwitch = from !== null && tabOf(from) !== tabOf(to)
  const update = (sync: boolean): void => {
    // Inside a view transition the new screen must be on the page before the callback returns.
    if (sync) flushSync(notify)
    else notify()
    // A pushed screen starts at its top; a screen coming back, or another section, where it was left.
    const y = direction === 'push' ? 0 : direction === 'pop' || tabSwitch ? (scrolls.get(to) ?? 0) : null
    if (y !== null) scrollAndHold(y)
  }
  const doc = document as Document & { startViewTransition?: (update: () => void) => { finished: Promise<void> } }
  if (!animate || direction === 'none' || typeof doc.startViewTransition !== 'function' || prefersReducedMotion()) {
    update(false)
    return
  }
  const root = document.documentElement
  root.dataset['navDirection'] = direction
  void doc
    .startViewTransition(() => update(true))
    .finished.catch(() => undefined)
    .finally(() => {
      if (root.dataset['navDirection'] === direction) delete root.dataset['navDirection']
    })
}

function subscribe(listener: () => void): () => void {
  if (poppingListener === null) {
    // The browser's Back and Forward, and the system's back gesture.
    poppingListener = () => {
      const animate = !drawnBack
      drawnBack = false
      entries[entryState().index] = currentPath()
      show(shownPath, animate)
    }
    window.addEventListener('popstate', poppingListener)
    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual'
  }
  if (shownPath === null) shownPath = currentPath()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && poppingListener !== null) {
      window.removeEventListener('popstate', poppingListener)
      poppingListener = null
      shownPath = null
    }
  }
}

export interface NavigateOptions {
  /** Replace this entry instead of adding one. */
  readonly replace?: boolean
  /** No slide: the move has been drawn already (a swipe back). */
  readonly animate?: boolean
}

export function navigate(path: string, options: NavigateOptions = {}): void {
  if (currentPath() === path) return
  // A screen with unsaved work is asked first (nav/leaveGuard.ts), and the move goes on when it lets go.
  if (isHeld()) return askToLeave(() => navigate(path, options))
  const from = shownPath ?? currentPath()
  const here = entryState()
  // An entry an open sheet added is replaced, not built on: the sheet is closing as the screen changes.
  const replace = options.replace === true || here.sheet !== undefined
  entries[here.index] = from
  if (replace) {
    window.history.replaceState(withEntry({ index: here.index }), '', browserPath(path))
  } else {
    window.history.pushState(withEntry({ index: here.index + 1 }, null), '', browserPath(path))
  }
  remember(path)
  show(from, options.animate !== false)
}

/**
 * Back from a pushed screen to `to`, the screen under it. When that is the entry just behind, it is the
 * browser's own Back, so the next Forward and the system's gesture agree; otherwise (the app was opened
 * on this screen) the address is replaced, so Back doesn't leave the app or loop.
 */
export function goBack(to: string, options: Pick<NavigateOptions, 'animate'> = {}): void {
  if (previousEntry() === to) {
    drawnBack = options.animate === false
    window.history.back()
    return
  }
  navigate(to, { ...options, replace: true })
}

/** Changes the address without adding a step to the browser's history (the Plan page keeps its week there). */
export function replaceAddress(path: string): void {
  navigate(path, { replace: true })
}

export function usePage(): { page: PageInfo; go: (path: string) => void; rideId: string | null } {
  const path = useSyncExternalStore(subscribe, appPathname)
  const go = useCallback((target: string) => navigate(target), [])
  return { page: pageForPath(path), go, rideId: rideIdForPath(path) }
}

/** The address bar's path, for pages that read their own sub-paths. */
export function usePathname(): string {
  return useSyncExternalStore(subscribe, appPathname)
}

/** The address bar's query string ("?day=2026-10-12", or an empty string), for pages that keep their place in it. */
export function useSearch(): string {
  return useSyncExternalStore(subscribe, () => window.location.search)
}
