import { createContext, useContext, useSyncExternalStore } from 'react'
import type { AccountState, AccountStore } from './auth/accountStore'
import type { HistoryBackend } from './history/backend'
import type { IntervalsBackend } from './intervals/backend'
import type { ProfileServices } from './profile/services'
import type { StravaBackend } from './strava/backend'

export interface AppServices {
  readonly store: AccountStore
  /** The rider's rides: History and the ride page. */
  readonly history: HistoryBackend
  readonly profile: ProfileServices
  /** The household's Strava app, each rider's connection and their uploads, all held by the server. */
  readonly strava: StravaBackend
  /** Each rider's own intervals.icu connection and their uploads, held by the server. */
  readonly intervals: IntervalsBackend
}

export const AppContext = createContext<AppServices | null>(null)

export function useServices(): AppServices {
  const services = useContext(AppContext)
  if (services === null) throw new Error('AppContext is missing: wrap the app in <AppContext.Provider>.')
  return services
}

export function useStore(): AccountStore {
  return useServices().store
}

/** The account's current state; the component re-renders whenever it changes. */
export function useAccountState(): AccountState {
  const store = useStore()
  return useSyncExternalStore(store.subscribe, store.getState)
}
