import { type FormEvent, useState } from 'react'
import { INTERVALS_SETTINGS_URL, type Rider, isIntervalsApiKey } from '@openhammy/domain'
import { useServices } from '../app-context'
import { describeIntervalsError } from '../intervals/errors'
import { useIntervalsState } from '../intervals/useIntervals'
import { rowTint } from '../ui/colors'
import { TextField } from '../ui/controls/TextField'
import { Alert } from '../ui/sheet/Alert'
import { TileIcon } from '../ui/TileIcon'
import { Footnote } from './parts'

/**
 * intervals.icu for the riding rider. Each rider brings their own account: they paste their own API key
 * once. The server checks it, keeps it and never sends it back; this page never sees it again.
 */
export function IntervalsSection({ rider }: { rider: Rider }) {
  const { intervals } = useServices()
  const { state, reload } = useIntervalsState(rider.id)
  const [apiKey, setApiKey] = useState('')
  const [tried, setTried] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run(work: () => Promise<unknown>): Promise<boolean> {
    setBusy(true)
    setError(null)
    try {
      await work()
      reload()
      return true
    } catch (failure) {
      setError(describeIntervalsError(failure))
      return false
    } finally {
      setBusy(false)
    }
  }

  async function connect(event: FormEvent): Promise<void> {
    event.preventDefault()
    setTried(true)
    if (!isIntervalsApiKey(apiKey.trim())) return
    if (await run(() => intervals.connect(rider.id, apiKey.trim()))) {
      // Nothing keeps the key on this page once the server has it.
      setApiKey('')
      setTried(false)
    }
  }

  const header = (
    <div className="card-title">
      <TileIcon glyph="link" color={rowTint.intervals} />
      <h2 id="intervals-icu-title">intervals.icu</h2>
    </div>
  )

  if (state.status !== 'loaded') {
    return (
      <section className="card" aria-labelledby="intervals-icu-title">
        {header}
        {state.status === 'loading' ? (
          <p className="muted" role="status">
            Loading…
          </p>
        ) : (
          <div role="alert">
            <p className="form-error">{describeIntervalsError(state.error)}</p>
            <button type="button" className="btn btn-soft btn-small" onClick={reload}>
              Try again
            </button>
          </div>
        )}
      </section>
    )
  }

  const { status, uploads } = state.value
  const waiting = uploads.filter((upload) => upload.state === 'queued' || upload.state === 'reconnect').length
  const refused = uploads.filter((upload) => upload.state === 'failed').length

  return (
    <section className="card" aria-labelledby="intervals-icu-title">
      {header}
      <p className="value-line">
        <span>{rider.name}’s rides</span>
        <b data-testid="intervals-status">{status.connected ? `Connected as ${status.athleteName ?? 'an intervals.icu athlete'}` : 'Not connected'}</b>
      </p>

      {status.connected ? (
        <>
          <p className="muted">New rides upload automatically; older rides have Upload to intervals.icu on their page. Your FTP and weight are sent too, as the indoor FTP and the weight of the day.</p>
          <Footnote>To get planned workouts onto a watch or bike computer, turn on Upload planned workouts in intervals.icu’s settings for your device. Without intervals.icu, export a workout as a FIT file from its ⋯ menu in Plan.</Footnote>
          {waiting > 0 && (
            <p className="muted" data-testid="intervals-waiting">
              {waiting === 1 ? '1 ride is waiting to upload.' : `${waiting} rides are waiting to upload.`}
            </p>
          )}
          {refused > 0 && (
            <p className="form-error" data-testid="intervals-refused">
              {refused === 1 ? 'intervals.icu refused 1 ride.' : `intervals.icu refused ${refused} rides.`} Open it in History and tap Retry.
            </p>
          )}
          <button type="button" className="btn btn-soft btn-small self-start" disabled={busy} onClick={() => setConfirming(true)}>
            Disconnect
          </button>
        </>
      ) : (
        <form className="dialog-form" onSubmit={(event) => void connect(event)} noValidate>
          {status.reconnectNeeded && (
            <>
              <p className="form-error">intervals.icu stopped accepting your key. Connect again to upload the waiting rides.</p>
              <button type="button" className="btn btn-soft btn-small self-start" disabled={busy} onClick={() => setConfirming(true)}>
                Disconnect
              </button>
            </>
          )}
          <p className="muted">
            Bring your own intervals.icu account. On intervals.icu open{' '}
            <a href={INTERVALS_SETTINGS_URL} target="_blank" rel="noopener noreferrer">
              Settings
            </a>
            , scroll to Developer Settings, press Generate API Key (or copy the one there) and paste it here. openHammy keeps it on your server only.
          </p>
          <TextField
            label="API key"
            type="password"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={apiKey}
            disabled={busy}
            onChange={(event) => setApiKey(event.target.value)}
            problem={tried && !isIntervalsApiKey(apiKey.trim()) ? 'Paste the API key from intervals.icu: letters and numbers only.' : undefined}
          />
          <button type="submit" className="btn btn-primary btn-small self-start" disabled={busy}>
            {busy ? 'Connecting…' : 'Connect'}
          </button>
          <Footnote>Free accounts work. Without a connection you can still download a ride’s FIT file and upload it on intervals.icu by hand.</Footnote>
        </form>
      )}

      {error !== null && !confirming && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {confirming && (
        <Alert
          title="Disconnect intervals.icu?"
          confirmLabel="Disconnect"
          busyLabel="Disconnecting…"
          busy={busy}
          destructive
          onCancel={() => {
            setConfirming(false)
            setError(null)
          }}
          onConfirm={() =>
            void run(() => intervals.disconnect(rider.id)).then((done) => {
              if (done) setConfirming(false)
            })
          }
        >
          <p>openHammy forgets your key and stops uploading. Workouts read from intervals.icu leave Plan, except ones you rode, and rides still waiting to upload stop waiting. Activities already on intervals.icu stay. To end the key itself, generate a new one in intervals.icu’s Developer Settings.</p>
          {error !== null && <p className="form-error">{error}</p>}
        </Alert>
      )}
    </section>
  )
}
