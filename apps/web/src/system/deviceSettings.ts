import { useCallback, useSyncExternalStore } from 'react'

// What this browser keeps for itself, not for the household: settings of this device. They live in its
// `localStorage` and nowhere else, so each phone, tablet or computer has its own.

const keepAwakeKey = 'openhammy.keepScreenAwake'
const changed = new EventTarget()

/** What `localStorage` offers that is used here. */
export interface DeviceStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function browserStore(): DeviceStore | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    // Blocked storage throws on access.
    return undefined
  }
}

/** Keep screen awake: on unless the rider turns it off. Where storage is blocked it stays on. */
export function readKeepScreenAwake(store: DeviceStore | undefined = browserStore()): boolean {
  try {
    return store?.getItem(keepAwakeKey) !== 'off'
  } catch {
    return true
  }
}

export function writeKeepScreenAwake(on: boolean, store: DeviceStore | undefined = browserStore()): void {
  try {
    store?.setItem(keepAwakeKey, on ? 'on' : 'off')
  } catch {
    // Blocked: it holds until the page is closed.
  }
  memory = on
  changed.dispatchEvent(new Event('change'))
}

/** What this page set when storage can't hold it. */
let memory: boolean | null = null

function current(): boolean {
  const stored = readKeepScreenAwake()
  return memory === null ? stored : browserStore() === undefined ? memory : stored
}

/** The Keep screen awake setting of this device, and how to change it. A change in another tab of the app is followed. */
export function useKeepScreenAwake(): [boolean, (on: boolean) => void] {
  const subscribe = useCallback((notify: () => void) => {
    changed.addEventListener('change', notify)
    window.addEventListener('storage', notify)
    return () => {
      changed.removeEventListener('change', notify)
      window.removeEventListener('storage', notify)
    }
  }, [])
  const on = useSyncExternalStore(subscribe, current, () => true)
  return [on, useCallback((next: boolean) => writeKeepScreenAwake(next), [])]
}
