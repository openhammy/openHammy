import { type PlanDay, type PlanDayModel, type PlanEntry, type PlanItem, type PlanRow, comingUp, dayHeading, libraryWorkoutOf, roundHalfAway, rowsOf } from '@openhammy/domain'
import { weekdaysShort } from '@openhammy/domain/shortDates'
import { dayDate } from '@openhammy/domain'
import { followInApp } from '../history/links'
import { WorkoutPreview } from '../library/WorkoutPreview'
import { navigate } from '../router'
import { Inspector } from '../shell/Inspector'
import { Icon } from '../ui/Icon'
import { type EntryActions, StateBadge, rowPath } from './PlanRows'
import type { PlanView } from './usePlan'
import { AiBadge } from '../ui/AiBadge'

// The Plan's inspector on a computer: the planned workout picked on the week's board, or the day picked
// in the month's grid, with what can be done with it. Details opens its page (its ride once it is
// ridden), Move its day chooser, Remove takes it off the Plan with Undo.

export interface InspectorActions extends EntryActions {
  readonly add: (day: PlanDay) => void
}

/** A planned workout in the pane: its profile and planned load, then Details, Ride, Move and Remove. */
function EntryPreview({ row, item, view, actions, structure }: { row: PlanRow; item: PlanItem; view: PlanView; actions: InspectorActions; structure: boolean }) {
  const workout = libraryWorkoutOf(item.entry.workout, view.catalog)
  const path = rowPath(row)
  const entry: PlanEntry = item.entry
  const ride = actions.ride
  return (
    <WorkoutPreview workout={workout} ftpWatts={view.library.ftpWatts} structure={structure} badge={<StateBadge status={item.status} />}>
      <div className="pane-actions" data-entry={entry.id}>
        {path !== null && (
          <a className="btn btn-primary btn-small" href={path} onClick={(event) => followInApp(event, path, navigate)}>
            {row.action.kind === 'openRide' ? 'Open the ride' : 'Details'}
          </a>
        )}
        {row.isMovable && ride !== undefined && (
          <button type="button" className="btn btn-soft btn-small" onClick={() => ride(entry)}>
            Ride
          </button>
        )}
        {row.isMovable && (
          <button type="button" className="btn btn-soft btn-small" onClick={() => actions.move(entry)}>
            Move
          </button>
        )}
        <button type="button" className="btn btn-soft btn-small" onClick={() => actions.remove(entry)}>
          Remove
        </button>
      </div>
    </WorkoutPreview>
  )
}

/** The workout picked on the week's board. */
export function EntryInspector({ row, item, view, actions, onClose }: { row: PlanRow; item: PlanItem; view: PlanView; actions: InspectorActions; onClose: () => void }) {
  return (
    <Inspector label="Planned workout" title={<span data-testid="inspector-day">{dayHeading(row.day.day, row.day.isToday)}</span>} onClose={onClose}>
      <EntryPreview row={row} item={item} view={view} actions={actions} structure />
    </Inspector>
  )
}

/**
 * The day picked in the month's grid: each of its workouts with Details, Move and Remove (a rest day
 * offers a workout instead), then what is coming up after it. A day coming up is picked from its line.
 */
export function DayInspector({
  day,
  view,
  actions,
  pathFor,
  onClose,
}: {
  day: PlanDayModel
  view: PlanView
  actions: InspectorActions
  /** The Plan's address with a day picked, for the lines of Coming up. */
  pathFor: (day: PlanDay) => string
  onClose: () => void
}) {
  const rows = rowsOf([day])
  const coming = comingUp(day.day, view.inputs, 4)
  const heading = dayHeading(day.day, day.isToday)
  return (
    <Inspector label="Day" title={<span data-testid="month-day-heading">{heading}</span>} onClose={onClose}>
      <section className="pane-day" aria-label={heading}>
        {rows.map((row) =>
          row.item === null ? (
            <div key={row.id} className="pane-empty">
              <p>
                <b>Rest day</b>
                <span className="muted">Nothing is planned.</span>
              </p>
              <button type="button" className="btn btn-primary btn-small" onClick={() => actions.add(day.day)}>
                <Icon name="plus" size={16} /> Add workout
              </button>
            </div>
          ) : (
            <EntryPreview key={row.id} row={row} item={row.item} view={view} actions={actions} structure={rows.length === 1} />
          ),
        )}
      </section>
      {coming.length > 0 && (
        <section className="pane-list" aria-labelledby="coming-up">
          <h3 id="coming-up" className="eyebrow">
            Coming up
          </h3>
          <ul>
            {coming.map((item) => {
              const path = pathFor(item.entry.day)
              const date = dayDate(item.entry.day)
              return (
                <li key={item.entry.id}>
                  <a href={path} onClick={(event) => followInApp(event, path, (to) => navigate(to, { replace: true }))}>
                    <span className="t">
                      {weekdaysShort[date.getDay()]} {date.getDate()}
                    </span>
                    <b>
                      {item.entry.workout.name}
                      {item.entry.madeBy === 'ai' && <AiBadge />}
                    </b>
                    {item.plannedStress !== null && <span className="t figure">{roundHalfAway(item.plannedStress)} TSS</span>}
                  </a>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </Inspector>
  )
}
