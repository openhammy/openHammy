import type { CapabilityStorage } from '@openhammy/ride/ftms'

/** What `localStorage` offers that is used here. */
export interface KeyValueStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/**
 * Where the paired devices and what each trainer supports are kept: this browser's `localStorage`, under
 * one prefix. A few short strings (a device's id and name, a trainer's capabilities as JSON); nothing
 * about the rider's body or rides, and nothing leaves the browser. Where storage is blocked it keeps
 * them in memory for the page's lifetime, so pairing still works, it just isn't remembered.
 */
export class BrowserCapabilityStorage implements CapabilityStorage {
  private readonly memory = new Map<string, string>()

  constructor(
    private readonly store: KeyValueStore | undefined = browserStore(),
    private readonly prefix = 'openhammy.ride.',
  ) {}

  async get(key: string): Promise<string | undefined> {
    try {
      const value = this.store?.getItem(this.prefix + key)
      if (value !== null && value !== undefined) return value
    } catch {
      // Blocked: fall through to what this page set.
    }
    return this.memory.get(key)
  }

  async set(key: string, value: string): Promise<void> {
    this.memory.set(key, value)
    try {
      this.store?.setItem(this.prefix + key, value)
    } catch {
      // Blocked or full: it lives in memory.
    }
  }

  async remove(key: string): Promise<void> {
    this.memory.delete(key)
    try {
      this.store?.removeItem(this.prefix + key)
    } catch {
      // Nothing to undo.
    }
  }
}

function browserStore(): KeyValueStore | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}
