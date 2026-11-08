import { useState } from 'react'
import {
  type AdditionChoices,
  type ClashResolution,
  type PlanAddition,
  type WorkoutCollection,
  additionButtonTitle,
  additionTitle,
  additionTotals,
  availableWeekdays,
  canUseCollections,
  choicePlacements,
  clashNote,
  daysNote,
  dayHeading,
  firstMonday,
  isClash,
  pickedText,
  requiredFor,
  settleStart,
  startingChoices,
  thisWeekAllowed,
  toggleWeekday,
  weekStartOf,
  willAdd,
} from '@openhammy/domain'
import { Modal } from '../ui/Modal'
import type { PlanView } from './usePlan'

const weekdayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const

/**
 * Add a collection's week, or all of it, to the Plan: this week or next, the days to ride on (the long
 * ride takes the first weekend day), and for each day that already has a workout whether to keep it or
 * use the collection's. Nothing changes until Add.
 */
export function AddToPlanDialog({
  view,
  collection,
  week,
  onClose,
  onAdded,
}: {
  view: PlanView
  collection: WorkoutCollection
  /** The week to add (from 1), or null for the whole collection. */
  week: number | null
  onClose: () => void
  onAdded: (addition: PlanAddition) => void
}) {
  const { today, state, library } = view
  const hasFTP = library.ftpWatts !== null
  const [choices, setChoices] = useState<AdditionChoices>(() => startingChoices(collection, week, hasFTP))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const placements = choicePlacements(choices, state.plan, today, state.deletedRides)
  const totals = additionTotals(choices, placements, library.ftpWatts)
  const available = availableWeekdays(weekStartOf(today), today)
  const monday = firstMonday(choices, today)
  const clashes = placements?.filter(isClash) ?? []
  const count = placements === null ? 0 : willAdd(choices, placements)
  const required = requiredFor(choices)

  const toggle = (weekday: number): void => setChoices((current) => settleStart(toggleWeekday(current, weekday), today))
  const resolve = (day: string, value: ClashResolution): void => setChoices((current) => ({ ...current, resolutions: { ...current.resolutions, [day]: value } }))

  const add = async (): Promise<void> => {
    if (placements === null) return
    setBusy(true)
    const outcome = await view.store.addPlacements(placements, choices.resolutions)
    setBusy(false)
    if (outcome.kind === 'failed') return setError(outcome.message)
    onAdded(outcome.value)
  }

  return (
    <Modal title={additionTitle(choices)} subtitle={collection.name} onClose={onClose} wide>
      <fieldset className="field-group">
        <legend>Start</legend>
        <div className="tabs" role="radiogroup" aria-label="Start">
          <button type="button" role="radio" aria-checked={choices.start === 'thisWeek'} disabled={!thisWeekAllowed(choices, today)} onClick={() => setChoices({ ...choices, start: 'thisWeek' })}>
            This week
          </button>
          <button type="button" role="radio" aria-checked={choices.start === 'nextWeek'} onClick={() => setChoices({ ...choices, start: 'nextWeek' })}>
            Next week
          </button>
        </div>
        <p className="muted small">Starts {dayHeading(monday, monday === today)}.</p>
      </fieldset>

      <fieldset className="field-group">
        <legend>
          Days to ride <span className="muted t">{pickedText(choices)}</span>
        </legend>
        <div className="weekday-row" role="group" aria-label="Days to ride">
          {weekdayNames.map((name, index) => {
            const weekday = index + 1
            const on = choices.picked.includes(weekday)
            // A day that has passed this week can't be picked while the week starts now.
            const past = choices.start === 'thisWeek' && !available.includes(weekday)
            return (
              <button key={name} type="button" className={`weekday${on ? ' on' : ''}`} aria-pressed={on} disabled={(!on && choices.picked.length >= required) || past} onClick={() => toggle(weekday)}>
                {name}
              </button>
            )
          })}
        </div>
        <p className="muted small">{daysNote(choices)}</p>
      </fieldset>

      <div className="totals" data-testid="add-totals">
        <b>{totals.title}</b>
        <span className="t">{totals.figures}</span>
        {totals.detail !== null && <span className="muted t">{totals.detail}</span>}
      </div>

      {clashes.length > 0 && (
        <fieldset className="field-group">
          <legend>Days that already have a workout</legend>
          <ul className="clash-list">
            {clashes.map((placement) => (
              <li key={placement.day}>
                <b>{dayHeading(placement.day, placement.day === today)}</b>
                <span className="muted">{clashNote(placement)}</span>
                <span className="clash-choice" role="radiogroup" aria-label={`Day ${placement.day}`}>
                  <button type="button" role="radio" aria-checked={choices.resolutions[placement.day] !== 'useCollections'} onClick={() => resolve(placement.day, 'keepMine')}>
                    Keep mine
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={choices.resolutions[placement.day] === 'useCollections'}
                    disabled={!canUseCollections(placement)}
                    onClick={() => resolve(placement.day, 'useCollections')}
                  >
                    Use {placement.workout.name}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </fieldset>
      )}

      {error !== null && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="btn btn-soft btn-small" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary btn-small" disabled={busy || placements === null || count === 0} onClick={() => void add()}>
          {busy ? 'Adding…' : additionButtonTitle(choices, placements)}
        </button>
      </div>
    </Modal>
  )
}
