import { useState } from 'react'
import { clock } from '@openhammy/domain'
import { rideRecord } from '@openhammy/ride/journal'
import { RideRecovery } from '@openhammy/ride/recovery'
import { recordedSecondsOf } from '@openhammy/ride/summary'
import { Button } from '../ui/controls/Button'
import { Alert } from '../ui/sheet/Alert'
import { Sheet } from '../ui/sheet/Sheet'
import type { RecoveryOffer, RideHost } from './rideHost'
import styles from './recovery.module.css'

/** "Mon 12 Oct, 18:04". */
function startedLine(startedAt: number): string {
  return new Date(startedAt * 1000).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/**
 * "We saved your last ride": a ride whose session ended without saving (the tab was closed or crashed
 * mid-ride) is offered at the next visit, never resumed. Save keeps what was recorded as a partial ride;
 * Discard asks first and leaves nothing in History. "Not now" puts it off to the next visit.
 */
export function RecoverySheet({ host, offer }: { host: RideHost; offer: RecoveryOffer }) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const record = rideRecord(offer.ride)
  const workoutName = offer.ride.context?.workoutName ?? 'Ride'
  const simulated = offer.ride.context?.source === 'simulated'
  const stoppedAt = offer.ride.samples.at(-1)?.t

  const resolve = async (save: boolean): Promise<void> => {
    setBusy(true)
    await host.resolveRecovery(save)
    setBusy(false)
    setConfirming(false)
  }

  return (
    <Sheet title="We saved your last ride" subtitle={offer.ownerName} onClose={() => host.postponeRecovery()} closeButton={false} bodyClassName={styles.body ?? ''}>
      <p className={styles.explanation} data-testid="recovery-explanation">
        {RideRecovery.explanation(workoutName)}
      </p>
      <div className={styles.card}>
        <p className={styles.when}>
          <b>{startedLine(offer.ride.startedAt)}</b>
          {stoppedAt !== undefined && <span> · stopped {new Date(stoppedAt * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>}
        </p>
        <dl className={styles.tiles}>
          <div>
            <dt>Recorded</dt>
            <dd>{clock(recordedSecondsOf(record) ?? 0)}</dd>
          </div>
          <div>
            <dt>Samples</dt>
            <dd>{offer.ride.samples.length}</dd>
          </div>
          <div>
            <dt>Events</dt>
            <dd>{offer.ride.events.length}</dd>
          </div>
        </dl>
        <p className={styles.note}>{RideRecovery.note(simulated)}</p>
      </div>
      {offer.error !== undefined && (
        <p className={styles.error} role="alert">
          {offer.error}
        </p>
      )}
      <div className={styles.actions}>
        <Button disabled={busy} onClick={() => void resolve(true)} data-testid="recovery-save">
          Save ride
        </Button>
        <Button variant="destructive" disabled={busy} onClick={() => setConfirming(true)} data-testid="recovery-discard">
          Discard…
        </Button>
        <Button variant="plain" disabled={busy} onClick={() => host.postponeRecovery()}>
          Not now
        </Button>
      </div>
      {confirming && (
        <Alert title="Discard this ride?" confirmLabel="Discard ride" destructive busy={busy} onConfirm={() => void resolve(false)} onCancel={() => setConfirming(false)}>
          <p>It won’t appear in History. The recorded file stays on this device.</p>
        </Alert>
      )}
    </Sheet>
  )
}
