import { HOW_TO_CONNECT_AI_URL } from '@openhammy/domain'
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import { useAccountState, useServices } from '../app-context'
import type { AccessCall, AccessToken } from '../system/backend'
import { describeSystemError } from '../system/errors'
import { rowTint } from '../ui/colors'
import { InsetSection, Row } from '../ui/controls/InsetList'
import { TextField } from '../ui/controls/TextField'
import { Alert } from '../ui/sheet/Alert'
import { Sheet } from '../ui/sheet/Sheet'
import { TileIcon } from '../ui/TileIcon'
import { formatMoment } from './BackupsSection'

/** Where an AI app on another computer reaches openHammy: this page's own address and /mcp. */
const mcpAddress = (): string => `${window.location.origin}/mcp`

/**
 * What a new token is made with: a name. Once made, its secret is shown here, once: the server keeps only a
 * hash.
 */
function NewTokenSheet({ onClose, onMade }: { onClose: () => void; onMade: () => void }) {
  const { profile } = useServices()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [made, setMade] = useState<string | null>(null)
  const [copy, setCopy] = useState<'idle' | 'copied' | 'select'>('idle')
  const secret = useRef<HTMLInputElement>(null)
  const ready = name.trim() !== ''

  async function create(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (!ready) return
    setBusy(true)
    setError(null)
    try {
      const result = await profile.system.createAccessToken(name.trim())
      setMade(result.secret)
      onMade()
    } catch (failure) {
      setError(describeSystemError(failure))
    }
    setBusy(false)
  }

  async function copySecret(): Promise<void> {
    try {
      await navigator.clipboard.writeText(made ?? '')
      setCopy('copied')
    } catch {
      secret.current?.select()
      setCopy('select')
    }
  }

  if (made !== null) {
    return (
      <Sheet title="Your access token" onClose={onClose} closeButton={false} initialFocus="panel">
        <div className="dialog-form ai-token">
          <p className="muted">
            Copy it now: it is shown once and openHammy cannot show it again. If you lose it, revoke it and make another. Anyone who has it can read every rider in the household.
          </p>
          <div className="ai-secret">
            <input ref={secret} readOnly aria-label="Access token" value={made} onFocus={(event) => event.currentTarget.select()} />
            <button type="button" className="btn btn-soft btn-small" onClick={() => void copySecret()}>
              {copy === 'copied' ? 'Copied' : 'Copy'}
            </button>
          </div>
          {copy === 'select' && (
            <small className="muted" role="status">
              Selected. Copy it with your keyboard.
            </small>
          )}
          <p className="muted">
            Give your AI app this address too: <code>{mcpAddress()}</code>. For the steps for each app,{' '}
            <a href={HOW_TO_CONNECT_AI_URL} target="_blank" rel="noopener noreferrer">
              read how to connect an AI
            </a>
            .
          </p>
          <div className="dialog-actions">
            <button type="button" className="btn btn-primary" data-dismiss onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </Sheet>
    )
  }

  return (
    <Sheet title="New access token" onClose={onClose} closeButton={false} initialFocus="first" dirty={name.trim() !== ''}>
      <form className="dialog-form" onSubmit={(event) => void create(event)} noValidate>
        <TextField
          label="Name"
          placeholder="Claude Code on my MacBook"
          maxLength={60}
          autoComplete="off"
          value={name}
          hint="So you can tell it from the others, and revoke the right one."
          onChange={(event) => setName(event.target.value)}
        />
        <p className="form-error" role="alert" hidden={error === null}>
          {error}
        </p>
        <div className="dialog-actions">
          <button type="submit" className="btn btn-primary" disabled={busy || !ready}>
            {busy ? 'One moment…' : 'Make token'}
          </button>
          <button type="button" className="btn btn-ghost btn-small" data-dismiss onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Sheet>
  )
}

/** What an AI app did with one token: the newest calls. */
function ActivitySheet({ token, names, onClose }: { token: AccessToken; names: ReadonlyMap<string, string>; onClose: () => void }) {
  const { profile } = useServices()
  const [calls, setCalls] = useState<AccessCall[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    profile.system.accessTokenCalls(token.id).then(
      (value) => {
        if (alive) setCalls(value)
      },
      (failure: unknown) => {
        if (alive) setError(describeSystemError(failure))
      },
    )
    return () => {
      alive = false
    }
  }, [profile.system, token.id])

  return (
    <Sheet title={token.name} subtitle="What it asked for" onClose={onClose}>
      <div className="dialog-form">
        {error !== null && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {calls === null && error === null && (
          <p className="muted" role="status">
            Loading…
          </p>
        )}
        {calls?.length === 0 && <p className="muted">Nothing yet. No AI app has used this token.</p>}
        {calls !== null && calls.length > 0 && (
          <ul className="ai-calls" aria-label="Recent calls">
            {calls.map((call, index) => (
              <li key={`${call.at}-${index}`}>
                <b>{call.tool}</b>
                <span>
                  {call.riderId === null ? '' : `${names.get(call.riderId) ?? 'A rider'} · `}
                  {formatMoment(call.at)}
                  {call.outcome === 'error' ? ' · refused' : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="muted">The newest 50 calls, kept for 180 days.</p>
      </div>
    </Sheet>
  )
}

/**
 * The AI connection: personal access tokens for AI apps (Claude Code, Codex, Cursor and others) that run on
 * your own computer and read your rides, plan and workouts through openHammy's /mcp. An app can only read;
 * openHammy never calls an AI itself. A token is made here, shown once, and can be revoked at any time.
 */
export function AiSection() {
  const { profile } = useServices()
  const { riders } = useAccountState()
  const [tokens, setTokens] = useState<AccessToken[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [dialog, setDialog] = useState<{ kind: 'new' } | { kind: 'activity' | 'revoke'; token: AccessToken } | null>(null)
  const alive = useRef(true)
  const names = new Map(riders.map((rider) => [rider.id, rider.name]))

  const load = useCallback(() => {
    profile.system.accessTokens().then(
      (value) => {
        if (alive.current) setTokens(value)
      },
      (failure: unknown) => {
        if (alive.current) setProblem(describeSystemError(failure))
      },
    )
  }, [profile.system])

  useEffect(() => {
    alive.current = true
    load()
    window.addEventListener('focus', load)
    return () => {
      alive.current = false
      window.removeEventListener('focus', load)
    }
  }, [load])

  async function revoke(token: AccessToken): Promise<void> {
    setDialog(null)
    setProblem(null)
    try {
      await profile.system.revokeAccessToken(token.id)
      load()
    } catch (failure) {
      setProblem(describeSystemError(failure))
    }
  }

  return (
    <InsetSection
      header="AI connection"
      footer={
        <>
          {problem !== null && (
            <span className="form-error" role="alert">
              {problem}{' '}
            </span>
          )}
          <a href={HOW_TO_CONNECT_AI_URL} target="_blank" rel="noopener noreferrer">
            How to connect an AI
          </a>
        </>
      }
    >
      <Row
        title="Connect your own AI"
        subtitle="An AI app on your computer, such as Claude Code, Codex or Cursor, can read your rides, plan and workouts, and uses your own subscription. It can only read. openHammy never calls an AI itself."
        leading={<TileIcon glyph="bolt" color={rowTint.pro} />}
        trailing={
          <button type="button" className="btn btn-soft btn-small" onClick={() => setDialog({ kind: 'new' })}>
            Make a token
          </button>
        }
      />
      {tokens?.map((token) => (
        <Row
          key={token.id}
          title={token.name}
          subtitle={token.lastUsedAt === null ? 'Never used.' : `Last used ${formatMoment(token.lastUsedAt)}.`}
          leading={<TileIcon glyph="key" color={rowTint.password} />}
          trailing={
            <span className="ai-actions">
              <button type="button" className="btn btn-soft btn-small" aria-label={`What ${token.name} asked for`} onClick={() => setDialog({ kind: 'activity', token })}>
                Activity
              </button>
              <button type="button" className="btn btn-ghost btn-small danger-text" aria-label={`Revoke ${token.name}`} onClick={() => setDialog({ kind: 'revoke', token })}>
                Revoke
              </button>
            </span>
          }
        />
      ))}
      {tokens?.length === 0 && <Row title="No tokens yet" subtitle="Make one for each AI app you connect." />}
      {dialog?.kind === 'new' && <NewTokenSheet onClose={() => setDialog(null)} onMade={load} />}
      {dialog?.kind === 'activity' && <ActivitySheet token={dialog.token} names={names} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'revoke' && (
        <Alert title={`Revoke ${dialog.token.name}?`} confirmLabel="Revoke" destructive onCancel={() => setDialog(null)} onConfirm={() => void revoke(dialog.token)}>
          The AI app using this token stops working at once, and its log of calls is deleted. Making a new token takes a moment.
        </Alert>
      )}
    </InsetSection>
  )
}
