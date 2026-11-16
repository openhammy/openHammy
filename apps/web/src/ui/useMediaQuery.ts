import { useCallback, useSyncExternalStore } from 'react'
import { currentPlatform } from '../platform'

/** The compact layout's breakpoint: a phone, or an iPad in portrait (the tab bar at the bottom, sheets from the bottom). */
export const compactQuery = '(max-width: 920px)'

/** The regular layout's breakpoint: the sidebar beside the page. The other side of `compactQuery`. */
export const regularQuery = '(min-width: 921px)'

/**
 * A phone: the compact layout on a screen the width of one, or a phone turned on its side (too short to be a tablet).
 * Today, Plan and History have a layout of their own here (shell/TodayPhone.tsx, plan/PlanPhone.tsx,
 * history/HistoryPhone.tsx); an iPad in portrait keeps the compact layout the iPad has always had.
 */
export const phoneQuery = '(max-width: 600px), (max-height: 520px) and (max-width: 920px)'

/** A touch screen: a finger, not a mouse, is what points. */
export const coarsePointerQuery = '(pointer: coarse)'

function matches(query: string): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(query).matches
}

/** Whether a media query matches now, following it as it changes. False where the browser can't tell (a test's jsdom). */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (notify: () => void) => {
      if (typeof window.matchMedia !== 'function') return () => undefined
      const list = window.matchMedia(query)
      list.addEventListener?.('change', notify)
      return () => list.removeEventListener?.('change', notify)
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => matches(query), () => false)
}

/**
 * The desktop look: a computer's browser (not an iPhone, an iPad or Android) at regular width. It is what
 * styles/desktop.css draws, for the screens whose markup differs there. False where the browser can't tell
 * (a test's jsdom), which then shows the regular layout an iPad in landscape has.
 */
export function useDesktop(): boolean {
  const regular = useMediaQuery(regularQuery)
  return regular && currentPlatform() === 'web'
}

/** The phone layout: see `phoneQuery`. False where the browser can't tell (a test's jsdom), which then shows the regular layout. */
export function usePhone(): boolean {
  return useMediaQuery(phoneQuery)
}

/**
 * The wide layout: the regular width, on a computer or an iPad in landscape. Plan and History are a column beside a pane here
 * (plan/PlanWide.tsx, history/HistoryWide.tsx), as the iPad's and the Mac's Hammy has them. False where the browser can't tell
 * (a test's jsdom), which then shows the single column an iPad in portrait has.
 */
export function useWide(): boolean {
  return useMediaQuery(regularQuery)
}
