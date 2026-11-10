import { type FormEvent, useState } from 'react'
import { useAccountState, useStore } from '../app-context'
import { MINIMUM_PASSWORD_LENGTH } from '@openhammy/domain'
import { Button } from '../ui/controls/Button'
import { TextField } from '../ui/controls/TextField'
import { Icon } from '../ui/Icon'
import { AppIcon } from '../ui/AppIcon'
import { AuthArt } from './AuthArt'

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

        <TextField
          id="password"
          name="password"
          label={creating ? 'Household password' : 'Password'}
          type="password"
          autoComplete={creating ? 'new-password' : 'current-password'}
          placeholder={creating ? `At least ${MINIMUM_PASSWORD_LENGTH} characters` : 'Household password'}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />

        {creating && (
          <TextField
            id="password-again"
            name="password-again"
            label="Type it again"
            type="password"
            autoComplete="new-password"
            value={again}
            onChange={(event) => setAgain(event.target.value)}
          />
        )}

        <p className="auth-error" role="alert" hidden={error === null}>
          {error}
        </p>

        <Button type="submit" disabled={busy}>
          {busy ? 'One moment…' : creating ? 'Create password' : 'Sign in'}
        </Button>

        {!creating && <p className="auth-fine">Forgot it? On the computer that runs openHammy, run <code>docker compose exec openhammy openhammy reset-password</code>.</p>}
      </form>
      <div className="auth-perks">
        <span>
          <Icon name="check" size={18} /> Your data stays on your own computer
        </span>
        <span>
          <Icon name="check" size={18} /> No ads, no tracking
        </span>
      </div>
      <AuthArt />
    </main>
  )
}
