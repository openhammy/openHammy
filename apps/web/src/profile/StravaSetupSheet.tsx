import { type FormEvent, useRef, useState } from 'react'
import { type StravaAppStatus, STRAVA_API_SETTINGS_URL, isStravaClientId, isStravaClientSecret } from '@openhammy/domain'
import { useServices } from '../app-context'
import { describeStravaError } from '../strava/errors'
import { TextField } from '../ui/controls/TextField'
import { Sheet } from '../ui/sheet/Sheet'

/**
 * The numbered helper for the household's own Strava app: where to create it, the exact callback domain
 * (with a copy button), and where to paste the Client ID and Client Secret. The secret goes to the server
 * and is never shown again, here or anywhere else.
 */
export function StravaSetupSheet({ app, onClose, onSaved }: { app: StravaAppStatus; onClose: () => void; onSaved: () => void }) {
  const { strava } = useServices()
  const [clientId, setClientId] = useState(app.clientId ?? '')
  const [secret, setSecret] = useState('')
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copy, setCopy] = useState<'idle' | 'copied' | 'select'>('idle')
  const domain = useRef<HTMLInputElement>(null)

  const idProblem = tried && !isStravaClientId(clientId.trim()) ? 'The Client ID is a number, such as 123456.' : undefined
  const secretProblem = tried && !isStravaClientSecret(secret.trim()) ? 'Paste the Client Secret from Strava’s page: letters and numbers only.' : undefined

  async function copyDomain(): Promise<void> {
    try {
      await navigator.clipboard.writeText(app.callbackDomain)
      setCopy('copied')
    } catch {
      // No clipboard here (an address without HTTPS, an older browser): select it so it can be copied by hand.
      domain.current?.select()
      setCopy('select')
    }
  }

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault()
    setTried(true)
    setError(null)
    if (!isStravaClientId(clientId.trim()) || !isStravaClientSecret(secret.trim())) return
    setBusy(true)
    try {
      await strava.saveApp(clientId.trim(), secret.trim())
      onSaved()
    } catch (failure) {
      setError(describeStravaError(failure))
      setBusy(false)
    }
  }

  return (
    <Sheet title="Set up Strava" onClose={onClose} closeButton={false} initialFocus="panel" dirty={secret !== '' || clientId.trim() !== (app.clientId ?? '')}>
      <form className="dialog-form strava-setup" onSubmit={(event) => void save(event)} noValidate>
        <p className="muted">
          openHammy uploads through a Strava app that you create yourself, so the connection is yours alone. Creating one needs a Strava subscription.
        </p>
        <ol className="strava-steps">
          <li>
            <b>Create an app.</b> Go to{' '}
            <a href={STRAVA_API_SETTINGS_URL} target="_blank" rel="noopener noreferrer">
              strava.com/settings/api
            </a>
            . Name it anything without “Strava” in it, such as “openHammy at home”. For Website, give your openHammy address or the project’s page on GitHub.
          </li>
          <li>
            <b>Tell Strava where openHammy is.</b> Enter this as Authorization Callback Domain, exactly (no https:// and no port):
            <div className="strava-domain">
              <input ref={domain} readOnly aria-label="Authorization Callback Domain" value={app.callbackDomain} onFocus={(event) => event.currentTarget.select()} />
              <button type="button" className="btn btn-soft btn-small" onClick={() => void copyDomain()}>
                {copy === 'copied' ? 'Copied' : 'Copy'}
              </button>
            </div>
            {copy === 'select' && (
              <small className="muted" role="status">
                Selected. Copy it with your keyboard.
              </small>
            )}
          </li>
          <li>
            <b>Paste what Strava shows you.</b> The server keeps the Client Secret and never shows it again.
            <TextField
              label="Client ID"
              inputMode="numeric"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={clientId}
              problem={idProblem}
              onChange={(event) => setClientId(event.target.value)}
            />
            <TextField
              label="Client Secret"
              type="password"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={secret}
              placeholder={app.configured ? 'Type it again to save' : undefined}
              problem={secretProblem}
              onChange={(event) => setSecret(event.target.value)}
            />
          </li>
        </ol>
        <p className="form-error" role="alert" hidden={error === null}>
          {error}
        </p>
        <div className="dialog-actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'One moment…' : 'Save'}
          </button>
          <button type="button" className="btn btn-ghost btn-small" data-dismiss onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Sheet>
  )
}
