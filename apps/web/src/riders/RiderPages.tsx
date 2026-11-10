import { type FormEvent, useState } from 'react'
import { useAccountState, useStore } from '../app-context'
import { type Rider, initial } from '@openhammy/domain'
import { AppIcon } from '../ui/AppIcon'
import { AuthArt } from '../auth/AuthArt'
import { Button } from '../ui/controls/Button'
import { TextField } from '../ui/controls/TextField'

/** The account has no rider yet: ask for a name and create the first one. */
export function CreateRiderPage() {
  const store = useStore()
  const { busy, error } = useAccountState()
  const [name, setName] = useState('')

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    await store.createFirstRider(name)
  }

  return (
    <main className="auth-page">
      <div className="auth-top">
        <span className="wordmark">
          <AppIcon />
          openHammy
        </span>
        <button type="button" className="link-button" style={{ marginLeft: 'auto' }} onClick={() => void store.signOut()}>
          Sign out
        </button>
      </div>
      <form className="auth-card" onSubmit={(event) => void submit(event)} noValidate aria-labelledby="rider-title">
        <h1 id="rider-title">Who&apos;s riding?</h1>
        <p className="lead">
          Add the first rider in your household. Each rider keeps their own rides, FTP and plan.
        </p>
        <TextField
          id="rider-name"
          name="rider-name"
          label="Name"
          autoComplete="given-name"
          placeholder="Your name"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <p className="auth-error" role="alert" hidden={error === null}>
          {error}
        </p>
        <Button type="submit" disabled={busy}>
          {busy ? 'One moment…' : 'Start riding'}
        </Button>
      </form>
      <AuthArt />
    </main>
  )
}

/** The household's riders as choices. Used full-screen after sign-in and as a dialog from the shell. */
export function RiderChoices({ riders, preselected, onChoose }: {
  riders: readonly Rider[]
  preselected: string | null
  onChoose: (id: string) => void
}) {
  return (
    <ul className="rider-list">
      {riders.map((rider) => (
        <li key={rider.id}>
          <button
            type="button"
            className="rider-choice"
            aria-current={rider.id === preselected}
            onClick={() => onChoose(rider.id)}
          >
            <span className="avatar" aria-hidden="true">
              {initial(rider.name)}
            </span>
            <span>
              {rider.name}
              <small>Rider {rider.slot}</small>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/** "Who's riding?" after sign-in, when the household has more than one rider. */
export function ChooseRiderPage() {
  const store = useStore()
  const { riders, preselectedRiderId } = useAccountState()
  return (
    <main className="auth-page">
      <div className="auth-top">
        <span className="wordmark">
          <AppIcon />
          openHammy
        </span>
        <button type="button" className="link-button" style={{ marginLeft: 'auto' }} onClick={() => void store.signOut()}>
          Sign out
        </button>
      </div>
      <section className="auth-card" aria-labelledby="who-title">
        <h1 id="who-title">Who&apos;s riding?</h1>
        <p className="lead">Pick the rider. You can switch any time.</p>
        <RiderChoices riders={riders} preselected={preselectedRiderId} onChoose={(id) => store.chooseRider(id)} />
      </section>
      <AuthArt />
    </main>
  )
}
