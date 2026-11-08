import { type ReactNode, createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react'
import { useAccountState, useServices } from '../app-context'
import type { Rider } from '@openhammy/domain'
import { type ProfileState, ProfileStore } from './profileStore'

const ProfileContext = createContext<ProfileStore | null>(null)

/** Loads the riding rider's details and FTP history, and gives the page below the store that changes them. Starts over for another rider. */
export function ProfileProvider({ rider, children }: { rider: Rider; children: ReactNode }) {
  const { profile } = useServices()
  const { identity } = useAccountState()
  const accountId = identity?.id ?? ''
  const store = useMemo(
    () => new ProfileStore({ backend: profile.backend, accountId, profileId: rider.id }),
    [profile.backend, accountId, rider.id],
  )
  useEffect(() => {
    void store.load()
  }, [store])
  return <ProfileContext.Provider value={store}>{children}</ProfileContext.Provider>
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
