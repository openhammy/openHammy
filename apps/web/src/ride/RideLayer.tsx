import { useEffect } from 'react'
import type { FtpCondition } from './preflightChecks'
import { ScreenBoundary } from '../ui/ScreenBoundary'
import { lazyScreen } from '../ui/lazyScreen'
import { RideStrip } from './RideStrip'
import type { RideHost, RideHostState } from './rideHost'
import type { RiderFigures } from './rideModel'

// The screens are drawn only once a ride is offered, started or finished; they are fetched right after the app
// starts (preloadScreensWhenIdle), well before Start workout is pressed. The host, the engine and the sensors
// stay in the first download: they run the ride.
const CompletionScreen = lazyScreen(() => import('./CompletionScreen').then((module) => module.CompletionScreen))
const PreflightSheet = lazyScreen(() => import('./PreflightSheet').then((module) => module.PreflightSheet))
const RecoverySheet = lazyScreen(() => import('./RecoverySheet').then((module) => module.RecoverySheet))
const RideScreen = lazyScreen(() => import('./RideScreen').then((module) => module.RideScreen))

/**
 * The ride's screens, by where the ride stands: the offer of an interrupted ride, Preflight, the ride (or
 * its strip once it is put away) and Completion. They are drawn above the app and are all the host's state.
 */
export function RideLayer({
  host,
  state,
  ftp,
  figures,
  ftpLoading,
  riderName,
  riderId,
}: {
  host: RideHost
  state: RideHostState
  ftp: FtpCondition | null
  figures: RiderFigures
  ftpLoading: boolean
  /** Named when two riders share the device. */
  riderName: string | null
  /** Whose plan Completion reads for what is next; left out where there is no plan to read (a test of the ride alone). */
  riderId?: string
}) {
  // Preflight is open: the ride is next, so make sure its screens are on their way.
  const preparing = state.preflight !== null
  useEffect(() => {
    if (preparing) void Promise.all([RideScreen.preload(), CompletionScreen.preload()]).catch(() => undefined)
  }, [preparing])
  // The ride screen is open: fetch Completion now (again, if an earlier fetch failed), so the end of the ride does not wait on the network.
  const riding = state.ride !== null && !state.ride.minimised
  useEffect(() => {
    if (riding) void CompletionScreen.preload().catch(() => undefined)
  }, [riding])
  return (
    <>
      {state.recovery !== null && (
        <ScreenBoundary overlay>
          <RecoverySheet host={host} offer={state.recovery} />
        </ScreenBoundary>
      )}
      {state.preflight !== null && (
        <ScreenBoundary overlay>
          <PreflightSheet host={host} state={state} request={state.preflight} ftp={ftp} figures={figures} ftpLoading={ftpLoading} riderName={riderName} />
        </ScreenBoundary>
      )}
      {state.ride !== null && !state.ride.minimised && (
        <ScreenBoundary overlay>
          <RideScreen host={host} ride={state.ride} />
        </ScreenBoundary>
      )}
      {state.ride !== null && state.ride.minimised && <RideStrip host={host} ride={state.ride} />}
      {state.completion !== null && (
        <ScreenBoundary overlay>
          <CompletionScreen host={host} completion={state.completion} riderId={riderId} />
        </ScreenBoundary>
      )}
    </>
  )
}
