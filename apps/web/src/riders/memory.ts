// Which rider is riding now is per-browser state, not server state (as it is per-device in the
// app), stored per account so a shared laptop remembers each account's choice separately.

export interface RiderMemory {
  get(accountId: string): string | null
  set(accountId: string, riderId: string): void
}

const PREFIX = 'openhammy.activeRider.'

/** localStorage, wrapped so a blocked or full store (private windows, disabled storage) never breaks sign-in. */
export function browserRiderMemory(storage: () => Storage = () => window.localStorage): RiderMemory {
  return {
    get(accountId) {
      try {
        return storage().getItem(PREFIX + accountId)
      } catch {
        return null
      }
    },
    set(accountId, riderId) {
      try {
        storage().setItem(PREFIX + accountId, riderId)
      } catch {
        // Nothing to do: the rider is asked again next time.
      }
    },
  }
}

/** For tests and for browsers without storage. */
export function inMemoryRiderMemory(initial: Record<string, string> = {}): RiderMemory {
  const map = new Map(Object.entries(initial))
  return {
    get: (accountId) => map.get(accountId) ?? null,
    set: (accountId, riderId) => {
      map.set(accountId, riderId)
    },
  }
}
