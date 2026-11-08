import { type FormEvent, useState } from 'react'
import { useAccountState, useServices, useStore } from '../app-context'
import {
  type Rider,
  canAddRider,
  checkedName,
  defaultUnit,
  initial,
  riderMessage,
  RiderError,
  sortedBySlot,
} from '@openhammy/domain'
import { Dialog } from '../ui/Dialog'
import { rowTint } from '../ui/colors'
import { TileIcon } from '../ui/TileIcon'
import { Footnote } from './parts'
import { type NewRiderEntry, parseNewRider, saveNewRiderExtras } from './newRider'

function nameProblem(name: string, riders: readonly Rider[], exceptId?: string): string | null {
  if (name.trim() === '') return null
  try {
    checkedName(name, riders, exceptId)
    return null
  } catch (error) {
    return error instanceof RiderError ? error.message : riderMessage('nameTaken')
  }
}

function RenameDialog({ rider, onClose }: { rider: Rider; onClose: () => void }) {
  const store = useStore()
  const { riders, busy, error } = useAccountState()
  const [name, setName] = useState(rider.name)
  const problem = nameProblem(name, riders, rider.id)

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (await store.renameRider(rider.id, name)) onClose()
  }

  return (
    <Dialog title="Rename rider" onClose={onClose}>
      <form className="dialog-form" onSubmit={(event) => void submit(event)} noValidate>
        <div className="field">
          <label htmlFor="rename-rider">Name</label>
          <input id="rename-rider" autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <p className="form-error" role="alert" hidden={(problem ?? error) === null}>
          {problem ?? error}
        </p>
        <div className="dialog-actions">
          <button type="submit" className="btn btn-primary" disabled={busy || name.trim() === '' || problem !== null}>
            {busy ? 'One moment…' : 'Save name'}
          </button>
          <button type="button" className="btn btn-ghost btn-small" data-dismiss onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  )
}

function AddRiderDialog({ onClose }: { onClose: () => void }) {
  const store = useStore()
  const { profile } = useServices()
  const { riders, busy, error } = useAccountState()
  const [name, setName] = useState('')
  const [entry, setEntry] = useState<NewRiderEntry>({ ftp: '', weight: '', age: '' })
  const [extrasError, setExtrasError] = useState<string | null>(null)
  const unit = defaultUnit()
  const { value, problems } = parseNewRider(entry, unit)
  const problem = nameProblem(name, riders)
  const invalid = problem !== null || Object.keys(problems).length > 0 || name.trim() === ''

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (invalid) return
    setExtrasError(null)
    const rider = await store.addRider(name)
    if (rider === null) return
    try {
      await saveNewRiderExtras({ backend: profile.backend, riderId: rider.id, value, now: new Date(), newId: () => crypto.randomUUID() })
    } catch {
      // The rider exists; only what was typed besides the name did not save. It can be entered on their profile.
      setExtrasError(`${rider.name} was added, but the FTP, weight or age couldn’t be saved. Switch to ${rider.name} and enter them on Profile.`)
      return
    }
    onClose()
  }

  const field = (id: keyof NewRiderEntry, label: string, placeholder: string, mode: 'numeric' | 'decimal') => (
    <div className="field">
      <label htmlFor={`new-rider-${id}`}>{label}</label>
      <input
        id={`new-rider-${id}`}
        inputMode={mode}
        autoComplete="off"
        placeholder={placeholder}
        value={entry[id]}
        onChange={(event) => setEntry({ ...entry, [id]: event.target.value })}
      />
      {problems[id] !== undefined && <small className="field-problem">{problems[id]}</small>}
    </div>
  )

  return (
    <Dialog title="Add a rider" onClose={onClose} wide>
      <form className="dialog-form" onSubmit={(event) => void submit(event)} noValidate>
        <div className="field">
          <label htmlFor="new-rider-name">Name</label>
          <input id="new-rider-name" autoComplete="off" placeholder="Their name" value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        {field('ftp', 'FTP (optional)', 'Watts', 'numeric')}
        {field('weight', `Weight in ${unit === 'metric' ? 'kg' : 'lb'} (optional)`, unit === 'metric' ? '72.5' : '160', 'decimal')}
        {field('age', 'Age (optional)', 'Years', 'numeric')}
        <p className="muted">
          {name.trim() === ''
            ? 'A new rider keeps their own rides, FTP, zones and plan.'
            : `Rides, FTP, zones and plan belong to ${name.trim()} alone.`}
        </p>
        <p className="form-error" role="alert" hidden={(problem ?? extrasError ?? error) === null}>
          {problem ?? extrasError ?? error}
        </p>
        <div className="dialog-actions">
          <button type="submit" className="btn btn-primary" disabled={busy || invalid}>
            {busy ? 'One moment…' : 'Add rider'}
          </button>
          <button type="button" className="btn btn-ghost btn-small" data-dismiss onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/**
 * The household's riders: who is riding now, switching, renaming, and adding the second.
 */
export function RidersSection() {
  const store = useStore()
  const { riders, activeRiderId } = useAccountState()
  const [dialog, setDialog] = useState<{ kind: 'rename'; rider: Rider } | { kind: 'add' } | null>(null)
  const room = canAddRider(riders)

  return (
    <section className="card" aria-labelledby="riders-title">
      <div className="card-title">
        <TileIcon glyph="people" color={rowTint.riders} />
        <h2 id="riders-title">Riders</h2>
      </div>
      <ul className="settings-rows" aria-label="Riders">
        {sortedBySlot(riders).map((rider) => (
          <li key={rider.id} className="row">
            <span className="avatar" aria-hidden="true">
              {initial(rider.name)}
            </span>
            <div className="grow">
              <b>{rider.name}</b>
              <span>{rider.id === activeRiderId ? 'Riding now' : `Rider ${rider.slot}`}</span>
            </div>
            {rider.id !== activeRiderId && (
              <button type="button" className="btn btn-soft btn-small" aria-label={`Switch to ${rider.name}`} onClick={() => store.chooseRider(rider.id)}>
                Switch
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-small"
              aria-label={`Rename ${rider.name}`}
              onClick={() => {
                store.clearError()
                setDialog({ kind: 'rename', rider })
              }}
            >
              Rename
            </button>
          </li>
        ))}
      </ul>
      {room && (
        <button
          type="button"
          className="btn btn-soft btn-small self-start"
          onClick={() => {
            store.clearError()
            setDialog({ kind: 'add' })
          }}
        >
          Add rider
        </button>
      )}
      {!room && <Footnote>{riderMessage('limitReached')}</Footnote>}
      {dialog?.kind === 'rename' && <RenameDialog rider={dialog.rider} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'add' && <AddRiderDialog onClose={() => setDialog(null)} />}
    </section>
  )
}
