import { type FormEvent, useState } from 'react'
import { useAccountState, useStore } from '../app-context'
import { MINIMUM_PASSWORD_LENGTH } from '@openhammy/domain'
import { Icon } from '../ui/Icon'
import { AppIcon } from '../ui/AppIcon'

/**
 * The household's one login. On a server's first run nothing else is reachable until a password is
 * created; after that everyone in the household signs in with it, then picks who is riding.
 */
export function AuthPage() {
  const store = useStore()
  const { busy, error, householdExists } = useAccountState()
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const creating = householdExists === false

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (creating) await store.createHousehold(password, again)
    else await store.signIn(password)
  }

  return (
    <main className="auth-page">
      <div className="auth-top">
        <span className="wordmark">
          <AppIcon />
          openHammy
        </span>
      </div>
      <form className="auth-card" onSubmit={(event) => void submit(event)} noValidate aria-labelledby="auth-title">
        <h1 id="auth-title">{creating ? 'Create your household password' : 'Sign in'}</h1>
        <p className="lead">
          {creating
            ? 'Everyone in your household signs in with this one password. There is no email, and no account anywhere else.'
            : 'Enter the household password.'}
        </p>

        <div className="field">
          <label htmlFor="password">{creating ? 'Household password' : 'Password'}</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete={creating ? 'new-password' : 'current-password'}
            placeholder={creating ? `At least ${MINIMUM_PASSWORD_LENGTH} characters` : 'Household password'}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>

        {creating && (
          <div className="field">
            <label htmlFor="password-again">Type it again</label>
            <input
              id="password-again"
              name="password-again"
              type="password"
              autoComplete="new-password"
              value={again}
              onChange={(event) => setAgain(event.target.value)}
            />
          </div>
        )}

        <p className="auth-error" role="alert" hidden={error === null}>
          {error}
        </p>

        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? 'One moment…' : creating ? 'Create password' : 'Sign in'}
        </button>

        {!creating && <p className="auth-fine">Forgot it? The person who runs the server can reset it there.</p>}
      </form>
      <div className="auth-perks">
        <span>
          <Icon name="check" size={18} /> Your data stays on your own computer
        </span>
        <span>
          <Icon name="check" size={18} /> No ads, no tracking
        </span>
      </div>
    </main>
  )
}
