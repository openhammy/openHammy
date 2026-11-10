import { useState } from 'react'
import {
  type CollectionSources,
  type CustomCollection,
  type LibraryMenuAction,
  type LibraryWorkout,
  type PlanDay,
  type PlanEntry,
  type WorkoutCollection,
  addDays,
  collectionKicker,
  collectionRowLine,
  collectionSummaryLine,
  dayDate,
  entriesOn,
  goalsText,
  hoursBand,
  libraryMenu,
  movingWeeks,
  plannedFromLibrary,
  ridesFigure,
  upcomingText,
  weekRange,
  weekStartOf,
} from '@openhammy/domain'
import { weekdaysShort } from '@openhammy/domain/shortDates'
import { followInApp } from '../history/links'
import { Chevron, spokenDay } from '../plan/PlanRows'
import type { PlanView } from '../plan/usePlan'
import { navigate } from '../router'
import { Inspector } from '../shell/Inspector'
import { type CollectionPlanning, stripSegments } from './CollectionViews'
import { CollectionBars } from './CustomCollectionViews'
import { ProfileChart } from './ProfileChart'
import { type LibraryRoute, libraryPath } from './routes'
import { actionLabels } from './WorkoutCard'
import { FigureStrip, WorkoutPreview } from './WorkoutPreview'

// The Library's inspector on a computer: the workout or the collection whose row is picked, with what
// its page leads with (the profile, the planned load, the steps; a collection's weeks at a glance), and
// what is done most from a list: put it on the Plan, edit it, open its page.

/** A workout's main edit: a copy of a curated one, the rider's own as it is. FTP tests have neither. */
const editActions: readonly LibraryMenuAction[] = ['editCopy', 'edit']

/**
 * The day a workout goes on: this week's seven days, and the weeks after with the chevrons. A day says
 * what it holds already; the workout is added to the one that is chosen, beside whatever is there.
 */
function DayChooser({ view, workout, onAdded, onCancel }: { view: PlanView; workout: LibraryWorkout; onAdded: (entry: PlanEntry) => void; onCancel: () => void }) {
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
        <h4 className="eyebrow">Add to a day</h4>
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
              </button>
            </li>
          )
        })}
      </ul>
      <button type="button" className="link-button" onClick={onCancel}>
        Cancel
      </button>
    </section>
  )
}

/** The workout whose row is picked: Add to Plan (to a day that is chosen here), its edit, and its page. */
export function WorkoutInspector({
  workout,
  mine,
  ftpWatts,
  plan,
  onAction,
  onAdded,
  onClose,
}: {
  workout: LibraryWorkout
  /** One of the rider's own workouts. */
  mine: boolean
  ftpWatts: number | null
  /** The rider's plan, for Add to plan. */
  plan: PlanView
  onAction: (action: LibraryMenuAction) => void
  /** The workout is on the Plan, as `entry`. */
  onAdded: (entry: PlanEntry) => void
  onClose: () => void
}) {
  const [adding, setAdding] = useState(false)
  const path = libraryPath({ kind: 'workout', id: workout.id })
  const edit = libraryMenu(workout, mine, true).find((action) => editActions.includes(action))
  return (
    <Inspector label="Workout" title="Preview" onClose={onClose}>
      <WorkoutPreview workout={workout} ftpWatts={ftpWatts}>
        <div className="pane-actions">
          <button type="button" className="btn btn-primary btn-small" aria-expanded={adding} disabled={plan.state.status !== 'ready'} onClick={() => setAdding(!adding)}>
            Add to Plan
          </button>
          {edit !== undefined && (
            <button type="button" className="btn btn-soft btn-small" onClick={() => onAction(edit)}>
              {actionLabels[edit]}
            </button>
          )}
          <a className="btn btn-soft btn-small" href={path} onClick={(event) => followInApp(event, path, navigate)}>
            Details
          </a>
        </div>
        {adding && (
          <DayChooser
            view={plan}
            workout={workout}
            onCancel={() => setAdding(false)}
            onAdded={(entry) => {
              setAdding(false)
              onAdded(entry)
            }}
          />
        )}
      </WorkoutPreview>
    </Inspector>
  )
}

/** What the Plan holds of a collection, then Add to Plan (the sheet that chooses the start week and the days), Remove, and the collection's page. */
function CollectionActions({ planning, route }: { planning: CollectionPlanning | null; route: LibraryRoute }) {
  const path = libraryPath(route)
  return (
    <>
      {planning !== null && (
        <p className="pane-note" data-testid="collection-plan-status">
          {planning.upcoming > 0 ? upcomingText(planning.upcoming) : 'Not on your Plan yet'}
        </p>
      )}
      <div className="pane-actions">
        <button type="button" className="btn btn-primary btn-small" disabled={planning === null} onClick={() => planning?.onAdd(null)}>
          Add to Plan
        </button>
        <a className="btn btn-soft btn-small" href={path} onClick={(event) => followInApp(event, path, navigate)}>
          Details
        </a>
        {planning !== null && planning.upcoming > 0 && (
          <button type="button" className="btn btn-soft btn-small" onClick={planning.onRemove}>
            Remove from Plan
          </button>
        )}
      </div>
    </>
  )
}

/** A premade collection whose row is picked: what it is for, its weeks at a glance and its size. */
export function CollectionInspector({ collection, suggested, planning, onClose }: { collection: WorkoutCollection; suggested: boolean; planning: CollectionPlanning | null; onClose: () => void }) {
  return (
    <Inspector label="Collection" title="Collection" onClose={onClose}>
      <div className="preview">
        <div className="preview-titles">
          <h3 className="preview-title">{collection.name}</h3>
          <p className="preview-caption">
            {goalsText(collection)}
            {suggested && <span className="row-tag">Suggested</span>}
          </p>
        </div>
        <div className="preview-chart">
          <h4 className="eyebrow">Weeks at a glance</h4>
          <ProfileChart segments={stripSegments(collection)} label={`${collection.weeks.length} weeks at a glance`} height={96} ceiling={1.05} />
        </div>
        <FigureStrip
          label={collectionSummaryLine(collection)}
          figures={[
            { label: 'Weeks', value: collection.weeks.length },
            { label: 'Rides a week', value: ridesFigure(collection) },
            { label: 'Hours a week', value: hoursBand(collection) },
          ]}
        />
        <CollectionActions planning={planning} route={{ kind: 'collection', id: collection.id }} />
        <p className="pane-about">{collection.about}</p>
        <p className="muted small">{collection.basedOn}</p>
      </div>
    </Inspector>
  )
}

/** One of the rider's own collections whose row is picked: its workouts as bars, how many and how long. */
export function CustomCollectionInspector({
  collection,
  sources,
  planning,
  onClose,
}: {
  collection: CustomCollection
  sources: CollectionSources
  planning: CollectionPlanning | null
  onClose: () => void
}) {
  const empty = collection.items.length === 0
  return (
    <Inspector label="Collection" title="Collection" onClose={onClose}>
      <div className="preview">
        <div className="preview-titles">
          <h3 className="preview-title">{collection.name}</h3>
          <p className="preview-caption">{collectionKicker(collection)}</p>
        </div>
        {!empty && (
          <div className="preview-chart bars">
            <CollectionBars collection={collection} sources={sources} height={72} />
          </div>
        )}
        <p className="pane-note t">{collectionRowLine(collection, sources)}</p>
        <CollectionActions planning={empty ? null : planning} route={{ kind: 'collection', id: collection.id }} />
        {empty && <p className="muted small">Add workouts to it from a workout&apos;s menu, then it can go on your Plan.</p>}
      </div>
    </Inspector>
  )
}
