import { type FormEvent, useState } from 'react'
import { useAccountState, useServices, useStore } from '../app-context'
import { MINIMUM_PASSWORD_LENGTH } from '@openhammy/domain'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { Dialog } from '../ui/Dialog'
import { rowTint } from '../ui/colors'
import { TileIcon } from '../ui/TileIcon'
import { buildAccountExport, exportFileName } from './accountExport'
import { describeProfileError } from './errors'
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
    <Dialog title="Change household password" onClose={onClose}>
      <form className="dialog-form" onSubmit={(event) => void submit(event)} noValidate>
        <div className="field">
          <label htmlFor="current-password">Current household password</label>
          <input id="current-password" type="password" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="new-password-profile">New password</label>
          <input
            id="new-password-profile"
            type="password"
            autoComplete="new-password"
            placeholder={`At least ${MINIMUM_PASSWORD_LENGTH} characters`}
            value={next}
            onChange={(event) => setNext(event.target.value)}
          />
        </div>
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
    </Dialog>
  )
}

/** The household's password, the data export and sign out. */
export function AccountSection() {
  const store = useStore()
  const { profile } = useServices()
  const { identity, riders } = useAccountState()
  const [dialog, setDialog] = useState<'password' | 'everywhere' | null>(null)
  const [message, setMessage] = useState<{ kind: 'notice' | 'error'; text: string } | null>(null)
  const [exporting, setExporting] = useState<string | null>(null)

  async function exportData(): Promise<void> {
    if (identity === null) return
    setMessage(null)
    setExporting('Preparing…')
    try {
      const now = new Date()
      const blob = await buildAccountExport({
        backend: profile.backend,
        account: { id: identity.id },
        riders,
        now,
        onProgress: (progress) =>
          setExporting(progress.total === 0 ? `Reading ${progress.rider}’s data…` : `${progress.rider}: ride ${Math.min(progress.done + 1, progress.total)} of ${progress.total}`),
      })
      const filename = exportFileName(now)
      profile.download(blob, filename)
      setMessage({ kind: 'notice', text: `Saved ${filename} to your downloads.` })
    } catch (failure) {
      setMessage({ kind: 'error', text: describeProfileError(failure) })
    }
    setExporting(null)
  }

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
        <Row
          glyph="download"
          color={rowTint.export}
          title="Export my data"
          detail="Rides with their samples, workouts, plan and rider details as one JSON file, built in your browser."
        >
          <button type="button" className="btn btn-soft btn-small" disabled={exporting !== null} onClick={() => void exportData()}>
            {exporting ?? 'Export'}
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
          className="btn btn-ghost btn-small"
          onClick={() => {
            store.clearError()
            setDialog('everywhere')
          }}
        >
          Sign out everywhere
        </button>
      </div>
      {dialog === 'everywhere' && (
        <ConfirmDialog
          title="Sign out everywhere?"
          confirmLabel="Sign out everywhere"
          destructive
          onCancel={() => setDialog(null)}
          onConfirm={() => void signOutEverywhere()}
        >
          Every phone, tablet and computer signed in to this household, this one too, will need the household password again.
        </ConfirmDialog>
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
