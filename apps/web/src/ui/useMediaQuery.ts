import { useCallback, useSyncExternalStore } from 'react'

/** The compact layout's breakpoint: a phone, or an iPad in portrait (the tab bar at the bottom, sheets from the bottom). */
export const compactQuery = '(max-width: 920px)'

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
