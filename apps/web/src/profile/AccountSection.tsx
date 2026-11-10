import { type FormEvent, useState } from 'react'
import { useAccountState, useStore } from '../app-context'
import { MINIMUM_PASSWORD_LENGTH } from '@openhammy/domain'
import { TextField } from '../ui/controls/TextField'
import { Alert } from '../ui/sheet/Alert'
import { Sheet } from '../ui/sheet/Sheet'
import { rowTint } from '../ui/colors'
import { TileIcon } from '../ui/TileIcon'
import { Row } from './parts'

function ChangePasswordDialog({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const store = useStore()
  const { busy, error } = useAccountState()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (await store.changePassword(current, next)) onDone()
  }

  return (
    <Sheet title="Change household password" onClose={onClose} closeButton={false} initialFocus="first" dirty={current !== '' || next !== ''}>
      <form className="dialog-form" onSubmit={(event) => void submit(event)} noValidate>
        <TextField
          id="current-password"
          label="Current household password"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(event) => setCurrent(event.target.value)}
        />
        <TextField
          id="new-password-profile"
          label="New password"
          type="password"
          autoComplete="new-password"
          placeholder={`At least ${MINIMUM_PASSWORD_LENGTH} characters`}
          value={next}
          onChange={(event) => setNext(event.target.value)}
        />
        <p className="form-error" role="alert" hidden={error === null}>
          {error}
        </p>
        <div className="dialog-actions">
          <button type="submit" className="btn btn-primary" disabled={busy || current === '' || next === ''}>
            {busy ? 'One moment…' : 'Change password'}
          </button>
          <button type="button" className="btn btn-ghost btn-small" data-dismiss onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Sheet>
  )
}

/** The household's password and signing out. */
export function AccountSection() {
  const store = useStore()
  const [dialog, setDialog] = useState<'password' | 'everywhere' | null>(null)
  const [message, setMessage] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null)

  async function signOutEverywhere(): Promise<void> {
    if (await store.signOutEverywhere()) return
    setDialog(null)
    setMessage({ kind: 'error', text: store.getState().error ?? 'Nobody was signed out. Try again.' })
  }

  return (
    <section className="card" aria-labelledby="account-title">
      <div className="card-title">
        <TileIcon glyph="person" color={rowTint.account} />
        <h2 id="account-title">Household</h2>
      </div>
      <ul className="settings-rows">
        <Row glyph="key" color={rowTint.password} title="Household password" detail="Everyone in the household signs in with it.">
          <button
            type="button"
            className="btn btn-soft btn-small"
            onClick={() => {
              store.clearError()
              setDialog('password')
            }}
          >
            Change password
          </button>
        </Row>
      </ul>
      {message !== null && (
        <p className={message.kind === 'error' ? 'form-error' : 'form-notice'} role={message.kind === 'error' ? 'alert' : 'status'}>
          {message.text}
        </p>
      )}
      <div className="form-actions">
        <button type="button" className="btn btn-ghost btn-small" onClick={() => void store.signOut()}>
          Sign out
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-small danger-text"
          onClick={() => {
            store.clearError()
            setDialog('everywhere')
          }}
        >
          Sign out everywhere
        </button>
      </div>
      {dialog === 'everywhere' && (
        <Alert
          title="Sign out everywhere?"
          confirmLabel="Sign out everywhere"
          destructive
          onCancel={() => setDialog(null)}
          onConfirm={() => void signOutEverywhere()}
        >
          Every phone, tablet and computer signed in to this household, this one too, will need the household password again.
        </Alert>
      )}
      {dialog === 'password' && (
        <ChangePasswordDialog
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null)
            setMessage({ kind: 'notice', text: 'Your password was changed.' })
          }}
        />
      )}
    </section>
  )
}
