import { type ReactNode, createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react'
import { useAccountState, useServices } from '../app-context'
import type { Rider } from '@openhammy/domain'
import { usePulse } from '../sync/pulse'
import { FtpSuggestions, type SuggestionsState } from './ftpSuggestions'
import { type ProfileState, ProfileStore } from './profileStore'

const ProfileContext = createContext<ProfileStore | null>(null)
const SuggestionsContext = createContext<FtpSuggestions | null>(null)

/** Loads the riding rider's details and FTP history, and gives the page below the store that changes them. Starts over for another rider. */
export function ProfileProvider({ rider, children }: { rider: Rider; children: ReactNode }) {
  const { profile } = useServices()
  const { identity } = useAccountState()
  const accountId = identity?.id ?? ''
  const store = useMemo(
    () => new ProfileStore({ backend: profile.backend, accountId, profileId: rider.id }),
    [profile.backend, accountId, rider.id],
  )
  const suggestions = useMemo(
    () => new FtpSuggestions({ backend: profile.backend, profileId: rider.id, profile: { addManual: (watts, date, rideId) => store.addAcceptedFtp(watts, date, rideId) } }),
    [profile.backend, rider.id, store],
  )
  useEffect(() => {
    void store.load()
    void suggestions.open()
  }, [store, suggestions])
  // Pull what other devices changed: when the window is back in front, and on the clock.
  useEffect(() => {
    const refresh = (): void => {
      void store.refresh()
      void suggestions.refresh()
    }
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [store, suggestions])
  usePulse(() => {
    void store.refresh()
    void suggestions.refresh()
  })
  return (
    <ProfileContext.Provider value={store}>
      <SuggestionsContext.Provider value={suggestions}>{children}</SuggestionsContext.Provider>
    </ProfileContext.Provider>
  )
}

/** The rider's profile for what is below it: the one the app already loaded for the ride, or else its own (a screen read in a test, a build with no ride). */
export function ProfileScope({ rider, children }: { rider: Rider; children: ReactNode }) {
  return useContext(ProfileContext) === null ? <ProfileProvider rider={rider}>{children}</ProfileProvider> : <>{children}</>
}

export function useProfileStore(): ProfileStore {
  const store = useContext(ProfileContext)
  if (store === null) throw new Error('ProfileContext is missing: wrap the page in <ProfileProvider>.')
  return store
}

/** The riding rider's profile state; the component re-renders whenever it changes. */
export function useProfileState(): ProfileState {
  const store = useProfileStore()
  return useSyncExternalStore(store.subscribe, store.getState)
}

/** The riding rider's answers to FTP test suggestions, and what accepts or dismisses one. */
export function useFtpSuggestions(): FtpSuggestions {
  const suggestions = useContext(SuggestionsContext)
  if (suggestions === null) throw new Error('ProfileContext is missing: wrap the page in <ProfileProvider>.')
  return suggestions
}

/** The answers' state; the component re-renders whenever it changes. */
export function useSuggestionsState(): SuggestionsState {
  const suggestions = useFtpSuggestions()
  return useSyncExternalStore(suggestions.subscribe, suggestions.getState)
}

const noSubscribe = (): (() => void) => () => undefined
const neverState = (): null => null

/** The answers' state, or null where there is no profile around (a screen's test): nothing then waits for an answer. */
export function useSuggestionsStateIfAny(): SuggestionsState | null {
  const suggestions = useContext(SuggestionsContext)
  return useSyncExternalStore(suggestions?.subscribe ?? noSubscribe, suggestions?.getState ?? neverState)
}
