import { RideIcon } from './glyphs'
import { rideStrip } from './rideBoard'
import type { ActiveRide, RideHost } from './rideHost'
import styles from './ride.module.css'

/**
 * The strip above the tab bar while a ride runs behind the tabs: what it is doing and Resume, which brings
 * the ride screen back exactly where it is. The ride kept running meanwhile; the strip only reads it.
 */
export function RideStrip({ host, ride }: { host: RideHost; ride: ActiveRide }) {
  const { engine } = ride
  const state = engine.snapshot?.workout ?? null
  return (
    <aside className={styles.strip} aria-label="Ride in progress" data-testid="ride-strip">
      <span className={styles.stripGlyph}>
        <RideIcon name={state?.completed === true ? 'check-circle' : 'play'} size={22} />
      </span>
      <span className={styles.stripText} data-testid="ride-in-progress">
        <b>{rideStrip.title(state)}</b>
        <span>{rideStrip.detail(state, engine.waitingForPedalling, false)}</span>
      </span>
      <button type="button" className={styles.stripResume} onClick={() => host.expand()} data-testid="ride-resume">
        {rideStrip.action(state)}
      </button>
    </aside>
  )
}
