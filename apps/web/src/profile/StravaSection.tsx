import { useEffect, useState } from 'react'
import { type Rider, stravaConnectOutcomeWords } from '@openhammy/domain'
import { useServices } from '../app-context'
import connectButton from '../assets/third-party/strava/connect-with-strava.png'
import poweredBlack from '../assets/third-party/strava/powered-by-strava-black.png'
import poweredWhite from '../assets/third-party/strava/powered-by-strava-white.png'
import { replaceAddress, usePathname, useSearch } from '../router'
import { describeStravaError } from '../strava/errors'
import { useStravaState } from '../strava/useStrava'
import { rowTint } from '../ui/colors'
import { Alert } from '../ui/sheet/Alert'
import { TileIcon } from '../ui/TileIcon'
import { Footnote, Row } from './parts'
import { StravaSetupSheet } from './StravaSetupSheet'

/** What the server tells the browser when it sends it back from Strava: `?strava=<outcome>`. */
function useReturnFromStrava(): { outcome: string | null; dismiss: () => void } {
  const search = useSearch()
  const pathname = usePathname()
  const [outcome, setOutcome] = useState<string | null>(null)
  useEffect(() => {
    const value = new URLSearchParams(search).get('strava')
    if (value === null) return
    setOutcome(value)
    // The address goes back to the page, so a reload doesn't show it again.
    replaceAddress(pathname)
  }, [search, pathname])
  return { outcome, dismiss: () => setOutcome(null) }
}

/** "Powered by Strava", Strava's own image, light or dark with the system. */
function PoweredByStrava() {
  return (
    <picture className="strava-powered">
      <source media="(prefers-color-scheme: dark)" srcSet={poweredWhite} />
      <img src={poweredBlack} alt="Powered by Strava" width={182} height={18} />
    </picture>
  )
}

/**
 * Strava for the riding rider and for the household: the app the household created at strava.com, each
 * rider's own connection, and how their rides are getting on. The server holds the app's secret and the
 * rider's tokens; this page never sees either.
 */
export function StravaSection({ rider }: { rider: Rider }) {
  const { strava } = useServices()
  const { state, reload } = useStravaState(rider.id)
  const { outcome, dismiss } = useReturnFromStrava()
  const [sheet, setSheet] = useState(false)
  const [confirming, setConfirming] = useState<'disconnect' | 'remove' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Back from Strava with a new connection: show it.
  useEffect(() => {
    if (outcome !== null) reload()
  }, [outcome, reload])

  async function run(work: () => Promise<unknown>): Promise<boolean> {
    setBusy(true)
    setError(null)
    try {
      await work()
      reload()
      return true
    } catch (failure) {
      setError(describeStravaError(failure))
      return false
    } finally {
      setBusy(false)
    }
  }

  async function connect(): Promise<void> {
    dismiss()
    setBusy(true)
    setError(null)
    try {
      // Strava's page is a navigation, not a request: this browser only ever talks to its own server.
      window.location.assign(await strava.authorize(rider.id))
    } catch (failure) {
      setError(describeStravaError(failure))
      setBusy(false)
    }
  }

  const header = (
    <div className="card-title">
      <TileIcon glyph="link" color={rowTint.strava} />
      <h2 id="strava-title">Strava</h2>
    </div>
  )

  if (state.status !== 'loaded') {
    return (
      <section className="card" aria-labelledby="strava-title">
        {header}
        {state.status === 'loading' ? (
          <p className="muted" role="status">
            Loading…
          </p>
        ) : (
          <div role="alert">
            <p className="form-error">{describeStravaError(state.error)}</p>
            <button type="button" className="btn btn-soft btn-small" onClick={reload}>
              Try again
            </button>
          </div>
        )}
      </section>
    )
  }

  const { app, status, uploads } = state.value
  const waiting = uploads.filter((upload) => upload.state === 'queued' || upload.state === 'processing' || upload.state === 'reconnect').length
  const refused = uploads.filter((upload) => upload.state === 'failed').length
  const message = outcome === null ? null : outcome === 'connected' ? { kind: 'notice' as const, text: 'Connected to Strava.' } : { kind: 'error' as const, text: stravaConnectOutcomeWords(outcome) ?? '' }

  return (
    <section className="card" aria-labelledby="strava-title">
      {header}
      <p className="value-line">
        <span>{rider.name}’s rides</span>
        <b data-testid="strava-status">{status.connected ? `Connected as ${status.athleteName ?? 'a Strava athlete'}` : 'Not connected'}</b>
      </p>

      {message !== null && message.text !== '' && (
        <p className={message.kind === 'error' ? 'form-error' : 'form-notice'} role={message.kind === 'error' ? 'alert' : 'status'}>
          {message.text}
        </p>
      )}

      {!app.configured ? (
        <>
          <p className="muted">
            openHammy uploads your rides to Strava through a Strava app that your household creates itself. That needs a Strava subscription. Without one, you can still download a ride’s FIT file and upload it on strava.com by hand.
          </p>
          <button type="button" className="btn btn-primary btn-small self-start" onClick={() => setSheet(true)}>
            Set up Strava
          </button>
        </>
      ) : (
        <>
          {status.connected ? (
            <>
              <p className="muted">New rides upload automatically; older rides have Upload to Strava on their page.</p>
              {waiting > 0 && (
                <p className="muted" data-testid="strava-waiting">
                  {waiting === 1 ? '1 ride is waiting to upload.' : `${waiting} rides are waiting to upload.`}
                </p>
              )}
              {refused > 0 && (
                <p className="form-error" data-testid="strava-refused">
                  {refused === 1 ? 'Strava refused 1 ride.' : `Strava refused ${refused} rides.`} Open it in History and tap Retry.
                </p>
              )}
              <button type="button" className="btn btn-soft btn-small self-start" disabled={busy} onClick={() => setConfirming('disconnect')}>
                Disconnect
              </button>
            </>
          ) : (
            <>
              {status.reconnectNeeded && <p className="form-error">Strava stopped accepting openHammy. Reconnect Strava to upload the waiting rides.</p>}
              <button type="button" className="strava-connect" disabled={busy} onClick={() => void connect()}>
                <img src={connectButton} alt="Connect with Strava" width={237} height={48} />
              </button>
              {status.othersConnected > 0 && (
                <Footnote>
                  A new Strava app connects only its owner’s athlete. To connect another rider with their own Strava account, raise your app’s athlete capacity to 10 in its settings on strava.com (no review needed), then connect.
                </Footnote>
              )}
            </>
          )}
          <ul className="settings-rows">
            <Row glyph="key" color={rowTint.password} title="Strava app" detail={`Client ID ${app.clientId ?? ''}`}>
              <button type="button" className="btn btn-soft btn-small" disabled={busy} onClick={() => setSheet(true)}>
                Edit
              </button>
              <button type="button" className="btn btn-soft btn-small" disabled={busy} onClick={() => setConfirming('remove')}>
                Remove
              </button>
            </Row>
          </ul>
          <PoweredByStrava />
        </>
      )}

      {error !== null && confirming === null && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {sheet && (
        <StravaSetupSheet
          app={app}
          onClose={() => setSheet(false)}
          onSaved={() => {
            setSheet(false)
            reload()
          }}
        />
      )}
      {confirming === 'disconnect' && (
        <Alert
          title="Disconnect Strava?"
          confirmLabel="Disconnect"
          busyLabel="Disconnecting…"
          busy={busy}
          destructive
          onCancel={() => {
            setConfirming(null)
            setError(null)
          }}
          onConfirm={() =>
            void run(() => strava.disconnect(rider.id)).then((done) => {
              if (done) setConfirming(null)
            })
          }
        >
          <p>openHammy will be removed from your Strava apps and stop uploading. Activities already on Strava stay.</p>
          {error !== null && <p className="form-error">{error}</p>}
        </Alert>
      )}
      {confirming === 'remove' && (
        <Alert
          title="Remove the Strava app?"
          confirmLabel="Remove"
          busyLabel="Removing…"
          busy={busy}
          destructive
          onCancel={() => {
            setConfirming(null)
            setError(null)
          }}
          onConfirm={() =>
            void run(() => strava.removeApp()).then((done) => {
              if (done) setConfirming(null)
            })
          }
        >
          <p>openHammy forgets the Client ID and Client Secret. Riders have to be disconnected first, and you can set the app up again later.</p>
          {error !== null && <p className="form-error">{error}</p>}
        </Alert>
      )}
    </section>
  )
}
