import type { FtpCondition } from './preflightChecks'
import { CompletionScreen } from './CompletionScreen'
import { PreflightSheet } from './PreflightSheet'
import { RecoverySheet } from './RecoverySheet'
import { RideScreen } from './RideScreen'
import { RideStrip } from './RideStrip'
import type { RideHost, RideHostState } from './rideHost'
import type { RiderFigures } from './rideModel'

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
  return (
    <>
      {state.recovery !== null && <RecoverySheet host={host} offer={state.recovery} />}
      {state.preflight !== null && <PreflightSheet host={host} state={state} request={state.preflight} ftp={ftp} figures={figures} ftpLoading={ftpLoading} riderName={riderName} />}
      {state.ride !== null && !state.ride.minimised && <RideScreen host={host} ride={state.ride} />}
      {state.ride !== null && state.ride.minimised && <RideStrip host={host} ride={state.ride} />}
      {state.completion !== null && <CompletionScreen host={host} completion={state.completion} riderId={riderId} />}
    </>
  )
}
