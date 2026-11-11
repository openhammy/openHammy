import { type FormEvent, useState } from 'react'
import { useAccountState, useStore } from '../app-context'
import { MINIMUM_PASSWORD_LENGTH } from '@openhammy/domain'
import { InsetSection, Row as ListRow } from '../ui/controls/InsetList'
import { TextField } from '../ui/controls/TextField'
import { Alert } from '../ui/sheet/Alert'
import { Sheet } from '../ui/sheet/Sheet'
import { usePhone } from '../ui/useMediaQuery'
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

/**
 * The household's password and signing out. On a phone they are list rows: Change password with what it does under
 * the list, then Sign out and, in red, Sign out everywhere, so no text is squeezed into a column beside a button.
 */
export function AccountSection() {
  const store = useStore()
  const phone = usePhone()
  const [dialog, setDialog] = useState<'password' | 'everywhere' | null>(null)
  const [message, setMessage] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null)

  async function signOutEverywhere(): Promise<void> {
    if (await store.signOutEverywhere()) return
    setDialog(null)
    setMessage({ kind: 'error', text: store.getState().error ?? 'Nobody was signed out. Try again.' })
  }

  const changePassword = (): void => {
    store.clearError()
    setDialog('password')
  }
  const signOutEverywhereAsk = (): void => {
    store.clearError()
    setDialog('everywhere')
  }
  const notice = message !== null && (
    <p className={message.kind === 'error' ? 'form-error' : 'form-notice'} role={message.kind === 'error' ? 'alert' : 'status'}>
      {message.text}
    </p>
  )

  return (
    <section className={phone ? 'account-phone' : 'card'} aria-labelledby="account-title">
      <div className="card-title">
        <TileIcon glyph="person" color={rowTint.account} />
        <h2 id="account-title">Household</h2>
      </div>
      {phone ? (
        <>
          <InsetSection footer="Everyone in the household signs in with the household password.">
            <ListRow title="Change password" leading={<TileIcon glyph="key" color={rowTint.password} />} onSelect={changePassword} />
          </InsetSection>
          {notice}
          <InsetSection>
            <ListRow title="Sign out" trailing={null} onSelect={() => void store.signOut()} />
            <ListRow title="Sign out everywhere" destructive onSelect={signOutEverywhereAsk} />
          </InsetSection>
        </>
      ) : (
        <>
          <ul className="settings-rows">
            <Row glyph="key" color={rowTint.password} title="Household password" detail="Everyone in the household signs in with it.">
              <button type="button" className="btn btn-soft btn-small" onClick={changePassword}>
                Change password
              </button>
            </Row>
          </ul>
          {notice}
          <div className="form-actions">
            <button type="button" className="btn btn-ghost btn-small" onClick={() => void store.signOut()}>
              Sign out
            </button>
            <button type="button" className="btn btn-ghost btn-small danger-text" onClick={signOutEverywhereAsk}>
              Sign out everywhere
            </button>
          </div>
        </>
      )}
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
