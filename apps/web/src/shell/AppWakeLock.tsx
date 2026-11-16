import { useEffect } from 'react'
import { ScreenWakeLock } from '../ride/wakeLock'
import { useKeepScreenAwake } from '../system/deviceSettings'

/**
 * Keeps the screen on while the app is open, unless the rider turned Keep screen awake off in Settings:
 * the Screen Wake Lock where the browser has it. (A ride keeps the screen on whatever this says, by its own
 * lock; where the browser has no Wake Lock this does nothing, since the ride's video trick is for rides.)
 * The browser drops a lock when the page is hidden, and it is asked for again when the page is back.
 */
export function AppWakeLock() {
  const [on] = useKeepScreenAwake()
  useEffect(() => {
    if (!on) return
    const lock = new ScreenWakeLock(undefined, false)
    void lock.acquire()
    return () => lock.dispose()
  }, [on])
  return null
}
