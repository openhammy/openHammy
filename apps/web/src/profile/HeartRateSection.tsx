import { useState } from 'react'
import { savesHeartRate } from '@openhammy/domain'
import { rowTint } from '../ui/colors'
import { Switch } from '../ui/controls/Switch'
import { Alert } from '../ui/sheet/Alert'
import { TileIcon } from '../ui/TileIcon'
import { Footnote, Status } from './parts'
import { useProfileState, useProfileStore } from './profile-context'

/**
 * Whether this rider's heart rate is saved, for this rider only, with the heart rate consent
 * rules: a yes saves it with each ride;
 * turning it off deletes it from the rides already saved, in the account and so on every other device, once the
 * rider confirms; while it is off, a rider can delete it from rides saved before they were asked.
 */
export function HeartRateSection({ riderName }: { riderName: string }) {
  const store = useProfileStore()
  const { details, saving, erasing } = useProfileState()
  const [confirming, setConfirming] = useState<'off' | 'delete' | null>(null)
  const consent = details.heartRateConsent
  const on = savesHeartRate(details)
  const busy = saving || erasing !== null

  async function run(action: () => Promise<boolean>): Promise<void> {
    setConfirming(null)
    await action()
  }

  return (
    <section className="card" aria-labelledby="heart-title">
      <div className="card-title">
        <TileIcon glyph="heart" color={rowTint.heartRate} />
        <h2 id="heart-title">Heart rate</h2>
      </div>
      <div className="entry-row">
      <div className="switch-row">
        <label htmlFor="save-heart-rate">Save heart rate</label>
        <Switch
          id="save-heart-rate"
          checked={on}
          disabled={busy}
          onChange={(next) => {
            if (!next) setConfirming('off')
            else void store.answerHeartRate(true)
          }}
        />
      </div>
      {consent !== null && !on && (
        <button type="button" className="btn btn-danger-soft btn-small" disabled={busy} onClick={() => setConfirming('delete')}>
          {erasing === null ? 'Delete heart rate from past rides' : 'Deleting heart rate…'}
        </button>
      )}
      {erasing !== null && (
        <p className="form-notice" role="status">
          {erasing.total === 0 ? 'Looking for rides with heart rate…' : `Deleting heart rate: ${erasing.done} of ${erasing.total} rides`}
        </p>
      )}
      <Status source="heartRate" />
      <Footnote>
        {on
          ? 'Saves your heart rate with each ride you record, and in Strava if that is connected. Turning it off deletes it from your past rides.'
          : consent === null
            ? 'openHammy asks the first time a heart rate strap connects, and you can answer here. Without a yes it shows your heart rate live but doesn’t save it.'
            : 'openHammy shows your heart rate live but doesn’t save it. Turning this on saves it with your next rides.'}
      </Footnote>
      </div>

      {confirming === 'off' && (
        <Alert
          role="dialog"
          destructive
          title={`Turn off saving ${riderName}’s heart rate?`}
          confirmLabel="Turn off and delete"
          onConfirm={() => void run(() => store.withdrawHeartRate())}
          onCancel={() => setConfirming(null)}
        >
          <p>openHammy stops saving heart rate and deletes the heart rate already saved in past rides, in your account and so on your other devices. It can’t be brought back. Strava keeps what it already has.</p>
        </Alert>
      )}
      {confirming === 'delete' && (
        <Alert
          role="dialog"
          destructive
          title={`Delete ${riderName}’s heart rate from past rides?`}
          confirmLabel="Delete heart rate"
          onConfirm={() => void run(() => store.deleteHeartRate())}
          onCancel={() => setConfirming(null)}
        >
          <p>It is removed from the rides in your account, and so from your other devices, and can’t be brought back. Strava keeps what it already has.</p>
        </Alert>
      )}
    </section>
  )
}
