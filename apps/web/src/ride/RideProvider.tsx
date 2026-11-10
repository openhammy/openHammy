import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from 'react'
import { type LibraryWorkout, type Rider, currentFtp, currentWeight, dateOf, defaultUnit, savesHeartRate } from '@openhammy/domain'
import { useAccountState } from '../app-context'
import { ProfileProvider, useProfileState, useProfileStore } from '../profile/profile-context'
import { RideLayer } from './RideLayer'
import type { RideHost, RideHostState } from './rideHost'

const HostContext = createContext<RideHost | null>(null)

/** Gives the app its ride: Preflight, the ride screen, its strip and Completion. Without one, nothing offers a ride. */
export function RideHostProvider({ host, children }: { host: RideHost | null; children: ReactNode }) {
  return <HostContext.Provider value={host}>{children}</HostContext.Provider>
}

/** The app's ride host, or null where riding isn't offered (the pages' tests, and any build without one). */
export function useRideHost(): RideHost | null {
  return useContext(HostContext)
}

const idle: RideHostState = {
  preflight: null,
  ride: null,
  completion: null,
  recovery: null,
  support: { available: false, reason: 'noBrowser', message: '' },
  pairing: null,
  pairingMessage: null,
  version: 0,
}

/** The ride's state; the component re-renders whenever it, the engine or the sensors change. */
export function useRideState(host: RideHost): RideHostState {
  return useSyncExternalStore(host.subscribe, host.getState)
}

/** Starts a ride of a workout: opens Preflight for it. */
export type RideLauncher = (workout: LibraryWorkout, planEntryId?: string) => void

const LauncherContext = createContext<RideLauncher | null>(null)

/** Gives the screens below it a way to start a ride (RideScope does, for the app; a test gives its own). */
export function RideLauncherProvider({ launch, children }: { launch: RideLauncher | null; children: ReactNode }) {
  return <LauncherContext.Provider value={launch}>{children}</LauncherContext.Provider>
}

/** What starts a ride from a screen, or null where riding isn't offered. */
export function useRideLauncher(): RideLauncher | null {
  return useContext(LauncherContext)
}

/** Whether a ride is on (Preflight open, riding, or minimised), so a screen can say "Ride in progress" instead of offering another. */
export function useRideBusy(): boolean {
  const host = useRideHost()
  const state = useSyncExternalStore(host?.subscribe ?? noSubscribe, host?.getState ?? (() => idle))
  return state.preflight !== null || state.ride !== null
}

const noSubscribe = (): (() => void) => () => undefined

/**
 * Wraps the signed-in app with its ride. The rider's FTP and heart rate consent come from their profile
 * (loaded here, so Preflight has them without a visit to Profile); the screens are drawn above the app
 * and the strip above its tab bar.
 */
export function RideScope({ rider, children }: { rider: Rider; children: ReactNode }) {
  const host = useRideHost()
  if (host === null) return <>{children}</>
  return (
    <ProfileProvider rider={rider}>
      <RideScopeInner host={host} rider={rider}>
        {children}
      </RideScopeInner>
    </ProfileProvider>
  )
}

function RideScopeInner({ host, rider, children }: { host: RideHost; rider: Rider; children: ReactNode }) {
  const profile = useProfileStore()
  const account = useAccountState()
  const state = useRideState(host)
  const profileState = useProfileState()
  const entry = currentFtp(profileState.ftp)
  const ftp = useMemo(() => (entry === null ? null : { watts: entry.watts, setOn: dateOf(entry.date) }), [entry])

  const figures = useMemo(() => ({ weight: currentWeight(profileState.details), unit: profileState.details.unit ?? defaultUnit() }), [profileState.details])

  const launch = useCallback<RideLauncher>(
    (workout, planEntryId) => {
      // Preflight reads the FTP from the profile as it stands, so the profile is brought up to date as it opens.
      void profile.refresh()
      host.openPreflight({ workout, planEntryId, riderId: rider.id, savesHeartRate: () => savesHeartRate(profile.getState().details) })
    },
    [host, profile, rider.id],
  )

  // A ride that was interrupted is offered once, when the app is open for a rider.
  const riders = useMemo(() => account.riders.map((each) => ({ id: each.id, name: each.name })), [account.riders])
  useEffect(() => {
    void host.checkRecovery(riders, rider.id)
  }, [host, riders, rider.id])

  return (
    <RideLauncherProvider launch={launch}>
      {children}
      <RideLayer host={host} state={state} ftp={ftp} figures={figures} ftpLoading={profileState.status === 'loading'} riderName={account.riders.length > 1 ? rider.name : null} riderId={rider.id} />
    </RideLauncherProvider>
  )
}
