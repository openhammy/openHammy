import { useState } from 'react'
import { type LibraryWorkout, type PlanDay, type PlanEntry, addDays, dayDate, entriesOn, movingWeeks, plannedFromLibrary, weekRange, weekStartOf } from '@openhammy/domain'
import { weekdaysShort } from '@openhammy/domain/shortDates'
import { Chevron, spokenDay } from '../plan/PlanRows'
import type { PlanView } from '../plan/usePlan'

/**
 * The day a workout goes on: this week's seven days, and the weeks after with the chevrons. A day says
 * what it holds already; the workout is added to the one that is chosen, beside whatever is there.
 * A day that can take it says Add at its end.
 */
export function DayChooser({
  view,
  workout,
  heading = 'Add to a day',
  onAdded,
  onCancel,
}: {
  view: PlanView
  workout: LibraryWorkout
  /** The line over the days. */
  heading?: string
  onAdded: (entry: PlanEntry) => void
  /** Puts the chooser away; without it there is no Cancel (the chooser belongs to its pane). */
  onCancel?: (() => void) | undefined
}) {
  const thisWeek = weekStartOf(view.today)
  const [monday, setMonday] = useState<PlanDay>(thisWeek)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const choose = async (day: PlanDay): Promise<void> => {
    setBusy(true)
    setError(null)
    const outcome = await view.store.add(plannedFromLibrary(workout), day)
    setBusy(false)
    if (outcome.kind === 'failed') return setError(outcome.message)
    onAdded(outcome.value)
  }
  return (
    <section className="day-chooser" aria-label={`Add ${workout.name} to a day`}>
      <div className="day-chooser-head">
        <h4 className="eyebrow">{heading}</h4>
        <div className="period-stepper" role="group" aria-label="Week">
          <button type="button" className="bar-button square" aria-label="Previous week" disabled={monday <= thisWeek} onClick={() => setMonday(movingWeeks(monday, -1))}>
            <Chevron direction="left" size={16} />
          </button>
          <span className="period-title t" data-testid="add-week-range">
            {weekRange(monday)}
          </span>
          <button type="button" className="bar-button square" aria-label="Next week" onClick={() => setMonday(movingWeeks(monday, 1))}>
            <Chevron size={16} />
          </button>
        </div>
      </div>
      {error !== null && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <ul className="day-picks">
        {Array.from({ length: 7 }, (_, offset) => {
          const day = addDays(monday, offset)
          const date = dayDate(day)
          const names = entriesOn(view.state.plan, day).map((entry) => entry.workout.name)
          return (
            <li key={day}>
              {/* A day that has passed can't be planned. */}
              <button type="button" className="day-pick" data-day={day} disabled={busy || day < view.today} aria-label={`Add to ${spokenDay(day)}`} onClick={() => void choose(day)}>
                <span className="t day-pick-date">
                  {weekdaysShort[date.getDay()]} {date.getDate()}
                </span>
                <span className="day-pick-holds">{names.length === 0 ? 'Rest' : names.join(', ')}</span>
                {day === view.today && <span className="day-pick-today">Today</span>}
                {day >= view.today && (
                  <span className="day-pick-add" aria-hidden="true">
                    Add
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ul>
      {onCancel !== undefined && (
        <button type="button" className="link-button" onClick={onCancel}>
          Cancel
        </button>
      )}
    </section>
  )
}
