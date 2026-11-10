import { type FormEvent, useState } from 'react'
import {
  currentWeight,
  dateOf,
  defaultUnit,
  kilogramsFromTyped,
  unitOf,
  weightHistory,
  weightSymbol,
  weightText,
} from '@openhammy/domain'
import { rowTint } from '../ui/colors'
import { TileIcon } from '../ui/TileIcon'
import { Footnote, Status } from './parts'
import { useProfileState, useProfileStore } from './profile-context'

/** The rider's weight: enter a new one and see or correct the earlier ones. A new weight is dated today and becomes the one W/kg uses; a wrong one is removed, never edited. */
export function WeightSection() {
  const store = useProfileStore()
  const { details, saving } = useProfileState()
  const [text, setText] = useState('')
  const unit = unitOf(details, defaultUnit())
  const now = currentWeight(details)
  const history = weightHistory(details)

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault()
    const entered = text
    if (await store.addWeight(entered, unit)) setText((current) => (current === entered ? '' : current))
  }

  return (
    <section className="card" aria-labelledby="weight-title">
      <div className="card-title">
        <TileIcon glyph="weight" color={rowTint.weight} />
        <h2 id="weight-title">Weight</h2>
      </div>
      <p className="value-line current-value">
        <span>Current weight</span>
        <b data-testid="current-weight">{now === null ? 'Not entered' : weightText(unit, now.kilograms)}</b>
      </p>
      <div className="entry-row">
      <form className="inline-form" onSubmit={(event) => void save(event)} noValidate>
        <div className="field">
          <label htmlFor="weight-entry">Enter weight</label>
          <div className="with-unit">
            <input
              id="weight-entry"
              inputMode="decimal"
              autoComplete="off"
              placeholder={unit === 'metric' ? '72.5' : '160'}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            <span aria-hidden="true">{weightSymbol(unit)}</span>
          </div>
        </div>
        <button type="submit" className="btn btn-primary btn-small" disabled={kilogramsFromTyped(unit, text) === null || saving}>
          Save weight
        </button>
      </form>
      <Status source="weight" />
      <Footnote>Used for watts per kilo. Saved with today’s date and synced to your account.</Footnote>
      </div>
      {history.length > 0 && (
        <div className="subsection">
          <h3>History</h3>
          <ul className="plain-list" aria-label="Weight entries">
            {history.map((entry) => {
              const label = dateOf(entry.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
              return (
                <li key={entry.id}>
                  <span>{label}</span>
                  <b>{weightText(unit, entry.kilograms)}</b>
                  <button
                    type="button"
                    className="link-button danger"
                    disabled={saving}
                    aria-label={`Remove ${weightText(unit, entry.kilograms)} from ${label}`}
                    onClick={() => void store.removeWeight(entry.id)}
                  >
                    Remove
                  </button>
                </li>
              )
            })}
          </ul>
          <Footnote>Remove a wrong entry. Entries are never edited.</Footnote>
        </div>
      )}
    </section>
  )
}
