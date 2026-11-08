import { useEffect, useRef } from 'react'

/** How often a visible page asks the server what changed. */
export const PULSE_INTERVAL_MS = 60_000

/**
 * There is no push channel: the server never calls the browser. The browser pulls instead, and this
 * is its clock. Every 60 seconds while the page is visible, and when it becomes visible again, the
 * screens that are showing household data reload it (`usePulse`). The other two moments are
 * handled where the data is shown: a screen reloads when the window gets focus, and the stores
 * reload after each of their own writes. A hidden page does nothing, so a phone in a pocket is quiet.
 */
export class SyncPulse {
  private readonly listeners = new Set<() => void>()

  /** Listens for pulses; returns the unsubscribe function. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Tells every listener to pull now. */
  fire(): void {
    for (const listener of [...this.listeners]) listener()
  }

  /** Starts the clock on `page`; returns the function that stops it. */
  start(page: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> = document): () => void {
    const visible = (): boolean => page.visibilityState === 'visible'
    const timer = setInterval(() => {
      if (visible()) this.fire()
    }, PULSE_INTERVAL_MS)
    const onVisibility = (): void => {
      if (visible()) this.fire()
    }
    page.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearInterval(timer)
      page.removeEventListener('visibilitychange', onVisibility)
    }
  }
}

/** The one clock of the running app; main.tsx starts it. Tests leave it stopped. */
export const syncPulse = new SyncPulse()

/** Runs `pull` at every pulse while the component is mounted. */
export function usePulse(pull: () => void): void {
  const latest = useRef(pull)
  latest.current = pull
  useEffect(() => syncPulse.subscribe(() => latest.current()), [])
}
