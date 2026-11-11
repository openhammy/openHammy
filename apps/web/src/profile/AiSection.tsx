import { AI_APPS, type AiApp, HOW_TO_CONNECT_AI_URL, type McpAddress, aiSetupSnippets, mcpAddresses } from '@openhammy/domain'
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import { useAccountState, useServices } from '../app-context'
import type { AccessCall, AccessChange, AccessToken } from '../system/backend'
import { describeSystemError } from '../system/errors'
import { rowTint } from '../ui/colors'
import { InsetSection, Row } from '../ui/controls/InsetList'
import { TextField } from '../ui/controls/TextField'
import { Alert } from '../ui/sheet/Alert'
import { Sheet } from '../ui/sheet/Sheet'
import { TileIcon } from '../ui/TileIcon'
import { formatMoment } from './BackupsSection'

/** The addresses to offer before the server has said which others it knows: this page's own address and /mcp. */
const pageAddresses = (): McpAddress[] => mcpAddresses({ pageOrigin: window.location.origin, local: null, remote: [] })

/** Selects the text of a node, for a browser that will not let the page use the clipboard. */
function selectText(node: HTMLElement | null): void {
  if (node === null) return
  const range = document.createRange()
  range.selectNodeContents(node)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

/** One command or file of an AI app's setup, with the address and token written in, and a button that copies it. */
function SnippetBox({ label, name, text }: { label: string | undefined; name: string; text: string }) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'select'>('idle')
  const code = useRef<HTMLElement>(null)

  async function copyText(): Promise<void> {
    try {
      await navigator.clipboard.writeText(text)
      setCopy('copied')
    } catch {
      selectText(code.current)
      setCopy('select')
    }
  }

  return (
    <div className="ai-snippet">
      <div className="ai-snippet-head">
        <span className="ai-snippet-label">{label ?? ''}</span>
        <button type="button" className="btn btn-soft btn-small" aria-label={`Copy ${label ?? `${name} setup`}`} onClick={() => void copyText()}>
          {copy === 'copied' ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre tabIndex={0} aria-label={label ?? `${name} setup`}>
        <code ref={code}>{text}</code>
      </pre>
      {copy === 'select' && (
        <small className="muted" role="status">
          Selected. Copy it with your keyboard.
        </small>
      )}
    </div>
  )
}

/**
 * "Set up in…": the apps that can connect. Choosing one shows what to paste into it, with the address and the
 * token already written in, and where it goes. The text is the same as docs/ai.md's.
 */
function SetupInApps({ token, addresses }: { token: string; addresses: readonly McpAddress[] }) {
  const [app, setApp] = useState<AiApp | null>(null)
  const [chosenUrl, setChosenUrl] = useState<string | null>(null)
  const address = addresses.find((candidate) => candidate.url === chosenUrl) ?? addresses[0]!
  const setup = app === null ? null : aiSetupSnippets(app, { address: address.url, token })
  const name = AI_APPS.find((candidate) => candidate.id === app)?.name ?? ''

  return (
    <section className="ai-setup" aria-labelledby="ai-setup-title">
      <h3 id="ai-setup-title">Set up in…</h3>
      <div className="ai-apps" role="group" aria-labelledby="ai-setup-title">
        {AI_APPS.map((candidate) => (
          <button key={candidate.id} type="button" className="btn btn-soft btn-small" aria-pressed={app === candidate.id} onClick={() => setApp(candidate.id)}>
            {candidate.name}
          </button>
        ))}
      </div>
      {addresses.length > 1 ? (
        <fieldset className="ai-addresses">
          <legend>Address</legend>
          {addresses.map((candidate) => (
            <label key={candidate.url}>
              <input type="radio" name="ai-address" checked={candidate.url === address.url} onChange={() => setChosenUrl(candidate.url)} />
              <span>
                {candidate.label}
                <code>{candidate.url}</code>
              </span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="muted">
          Address: <code>{address.url}</code>
        </p>
      )}
      {setup !== null && (
        <div className="ai-steps">
          <p>{setup.hint}</p>
          {setup.snippets.map((snippet) => (
            <SnippetBox key={`${app}-${address.url}-${snippet.text}`} label={snippet.label} name={name} text={snippet.text} />
          ))}
        </div>
      )}
    </section>
  )
}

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
  const [addresses, setAddresses] = useState<McpAddress[]>(pageAddresses)
  const secret = useRef<HTMLInputElement>(null)
  const ready = name.trim() !== ''

  // The server knows its published port and the HTTPS address the household set; without them the page's own address is offered.
  useEffect(() => {
    let alive = true
    profile.system.mcpAddresses().then(
      (known) => {
        if (alive) setAddresses(mcpAddresses({ pageOrigin: window.location.origin, local: known.local, remote: known.remote }))
      },
      () => undefined,
    )
    return () => {
      alive = false
    }
  }, [profile.system])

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
            Copy it now: it is shown once and openHammy cannot show it again. If you lose it, revoke it and make another. Anyone who has it can read every rider in the household, add workouts, plan entries and collections for them, change or remove what it added itself, and suggest an FTP. It cannot change or delete anything a rider made, change an FTP, start a ride or change a setting.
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
          <SetupInApps token={made} addresses={addresses} />
          <p className="muted">
            Other apps take the same address and token.{' '}
            <a href={HOW_TO_CONNECT_AI_URL} target="_blank" rel="noopener noreferrer">
              Read how to connect an AI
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

/** What an AI app changed in the items it had created, each with an Undo while the item is as the change left it. */
function ChangesByAi({ token, names }: { token: AccessToken; names: ReadonlyMap<string, string> }) {
  const { profile } = useServices()
  const [changes, setChanges] = useState<AccessChange[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const alive = useRef(true)

  const load = useCallback(() => {
    profile.system.accessTokenChanges(token.id).then(
      (value) => {
        if (alive.current) setChanges(value)
      },
      (failure: unknown) => {
        if (alive.current) setError(describeSystemError(failure))
      },
    )
  }, [profile.system, token.id])

  useEffect(() => {
    alive.current = true
    load()
    return () => {
      alive.current = false
    }
  }, [load])

  async function undo(change: AccessChange): Promise<void> {
    setBusy(change.id)
    setError(null)
    try {
      await profile.system.undoAccessTokenChange(token.id, change.id)
    } catch (failure) {
      if (alive.current) setError(describeSystemError(failure))
    }
    if (alive.current) setBusy(null)
    load()
  }

  return (
    <section className="ai-changes" aria-labelledby="ai-changes-title">
      <h3 id="ai-changes-title">Changes by AI</h3>
      {error !== null && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {changes === null && error === null && (
        <p className="muted" role="status">
          Loading…
        </p>
      )}
      {changes?.length === 0 && <p className="muted">None. It has not changed or removed anything it added.</p>}
      {changes !== null && changes.length > 0 && (
        <ul className="ai-calls" aria-label="Changes by AI">
          {changes.map((change) => (
            <li key={change.id}>
              <b>{change.summary}</b>
              <span>
                {names.get(change.riderId) ?? 'A rider'} · {formatMoment(change.at)}
                {change.state === 'undone' ? ' · undone' : ''}
                {change.state === 'changed' ? ' · changed since, so it cannot be undone here' : ''}
              </span>
              {change.state === 'available' && (
                <button type="button" className="btn btn-soft btn-small ai-undo" aria-label={`Undo: ${change.summary}`} disabled={busy !== null} onClick={() => void undo(change)}>
                  Undo
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="muted">It can change or remove only what it added itself, never what you made. Undoing puts it back as it was; a removed item comes back as a copy.</p>
    </section>
  )
}

/** What an AI app did with one token: what it changed, and the newest calls. */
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
        <ChangesByAi token={token} names={names} />
        <h3>Calls</h3>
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
                {call.detail != null && call.detail !== '' && <span className="ai-made">{madeBy(call.tool)}: {call.detail}</span>}
                <span>
                  {call.riderId === null ? '' : `${names.get(call.riderId) ?? 'A rider'} · `}
                  {formatMoment(call.at)}
                  {call.outcome === 'error' ? ' · refused' : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="muted">The newest 50 calls and changes, kept for 180 days.</p>
      </div>
    </Sheet>
  )
}

/** "Made" for a call that added something; "Did" for one that changed or removed what it had added. */
const madeBy = (tool: string): string => (/^(update|delete|move|remove)_/u.test(tool) ? 'Did' : 'Made')

/**
 * The AI connection: personal access tokens for AI apps (Claude Code, Codex, Cursor and others) that run on
 * your own computer and read your rides, plan and workouts through openHammy's /mcp, add workouts, plan
 * entries and collections, change or remove only what they added themselves (each change can be undone from
 * Activity) and suggest an FTP that changes only if the rider accepts it. openHammy never calls an AI itself.
 * A token is made here, shown once, and can be revoked at any time.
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
        subtitle="An AI app on your computer, such as Claude Code, Codex or Cursor, can read your rides (down to their samples, best powers and time in zones), plan and workouts, and add workouts, plan entries and collections for any rider in the household. It can change or remove only what it added itself, and you can undo each change under Activity. It can suggest a new FTP, which changes only if you accept it on Profile. It cannot start a ride, delete rides, or change anything else of yours, such as weight, heart-rate sharing, Strava or the password. It uses your own subscription, and openHammy never calls an AI itself."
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
          The AI app using this token stops working at once, and its log of calls and changes (and so their undo) is deleted. Making a new token takes a moment.
        </Alert>
      )}
    </InsetSection>
  )
}
