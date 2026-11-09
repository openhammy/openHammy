import {
  type CollectionPhase,
  type CollectionWorkout,
  type LibraryWorkout,
  type ProfileSegment,
  type WorkoutCollection,
  collectionSummaryLine,
  goalsText,
  hoursBand,
  phaseLabel,
  phaseRuns,
  ridesFigure,
  slotSubtitle,
  stripLabel,
  stripLevels,
  summaryParts,
  upcomingText,
  weekHeading,
  workoutsInWeek,
} from '@openhammy/domain'
import { Icon } from '../ui/Icon'
import { ProfileChart } from './ProfileChart'
import { type LibraryRoute, libraryPath } from './routes'
import { safeSegments } from './WorkoutCard'

/** The zone colour each phase takes: green base, yellow build, orange peak, grey easy. */
const phaseZone: Record<CollectionPhase, number> = { base: 3, build: 4, peak: 5, easy: 1 }

/** A collection's weeks at a glance as chart blocks: a week as tall as its hours against the busiest week, in its phase's colour. */
export function stripSegments(collection: WorkoutCollection): ProfileSegment[] {
  const levels = stripLevels(collection)
  return collection.weeks.map((week, index) => ({
    start: index,
    duration: 1,
    startIntensity: Math.max(levels[index] ?? 0, 0.06),
    endIntensity: Math.max(levels[index] ?? 0, 0.06),
    zone: phaseZone[week.phase],
  }))
}

function WeeksStrip({ collection }: { collection: WorkoutCollection }) {
  const runs = phaseRuns(collection)
  return (
    <div className="weeks-strip">
      <ProfileChart segments={stripSegments(collection)} label={`${collection.weeks.length} weeks at a glance`} height={96} ceiling={1.05} />
      <div className="strip-labels" aria-hidden="true">
        {collection.weeks.map((_, index) => (
          <span key={index} style={{ width: `${100 / collection.weeks.length}%` }}>
            {stripLabel(collection, index + 1)}
          </span>
        ))}
      </div>
      <ul className="phase-runs">
        {runs.map((run) => (
          <li key={`${run.phase}-${run.from}`}>
            <i style={{ background: `var(--z${phaseZone[run.phase]})` }} aria-hidden="true" />
            {phaseLabel(run)} · {run.from === run.to ? `week ${run.from}` : `weeks ${run.from}–${run.to}`}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** What the Plan holds of a collection, and what the page can do with it. Null while the plan is loading. */
export interface CollectionPlanning {
  /** The collection's workouts the Plan still holds to ride; the collection counts as added while there are any. */
  readonly upcoming: number
  /** Opens the sheet that adds a week (from 1) or, with null, the whole collection. */
  readonly onAdd: (week: number | null) => void
  readonly onRemove: () => void
}

export function CollectionDetail({
  collection,
  ftpWatts,
  go,
  planning = null,
}: {
  collection: WorkoutCollection
  ftpWatts: number | null
  go: (route: LibraryRoute) => void
  planning?: CollectionPlanning | null
}) {
  return (
    <>
      <header className="detail-head">
        <div className="detail-titles">
          <p className="detail-caption">Collection · {goalsText(collection)}</p>
          <h2 className="detail-title" data-large-title="">
            {collection.name}
          </h2>
          <p className="detail-about">{collection.about}</p>
          <p className="muted small">{collection.basedOn}</p>
        </div>
      </header>

      <dl className="stats stat-tiles three" aria-label={collectionSummaryLine(collection)}>
        <div className="stat">
          <dt>Weeks</dt>
          <dd className="t">{collection.weeks.length}</dd>
        </div>
        <div className="stat">
          <dt>Rides a week</dt>
          <dd className="t">{ridesFigure(collection)}</dd>
        </div>
        <div className="stat">
          <dt>Hours a week</dt>
          <dd className="t">{hoursBand(collection)}</dd>
        </div>
      </dl>

      <section className="card chart-card" aria-label="Weeks at a glance">
        <WeeksStrip collection={collection} />
      </section>

      {planning !== null && (
        <section className="card plan-status" aria-label="Your Plan">
          <p data-testid="collection-plan-status">{planning.upcoming > 0 ? upcomingText(planning.upcoming) : 'Not on your Plan yet'}</p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary btn-small" onClick={() => planning.onAdd(null)}>
              <Icon name="plan" size={18} /> Add all to Plan
            </button>
            {planning.upcoming > 0 && (
              <button type="button" className="btn btn-soft danger btn-small" onClick={planning.onRemove}>
                Remove from Plan
              </button>
            )}
          </div>
        </section>
      )}

      {collection.weeks.map((_week, index) => {
        const number = index + 1
        const workouts = workoutsInWeek(collection, number, ftpWatts !== null)
        return (
          <section key={number} className="grouped week-section" aria-labelledby={`week-${number}`}>
            <header className="week-head">
              <div>
                <h3 id={`week-${number}`}>{weekHeading(collection, number)}</h3>
                <p className="muted t">{summaryParts(workouts, ftpWatts).join(' · ')}</p>
              </div>
              {planning !== null && (
                <button type="button" className="btn btn-soft btn-small" onClick={() => planning.onAdd(number)}>
                  Add Week {number} to Plan
                </button>
              )}
            </header>
            <ul className="inset-list slot-list">
              {workouts.map((item) => (
                <li key={item.id}>
                  <a
                    className="slot-link"
                    href={libraryPath({ kind: 'collectionWorkout', collectionId: collection.id, workoutId: item.id })}
                    onClick={(event) => {
                      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                      event.preventDefault()
                      go({ kind: 'collectionWorkout', collectionId: collection.id, workoutId: item.id })
                    }}
                  >
                    <span className="slot-chart">
                      <ProfileChart segments={safeSegments(item.workout, ftpWatts)} label="Workout profile" decorative height={32} />
                    </span>
                    <span className="slot-text">
                      <b>{item.name}</b>
                      <span className="t">{slotSubtitle(item, ftpWatts)}</span>
                    </span>
                    <svg className="row-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M9 5l7 7-7 7" />
                    </svg>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </>
  )
}

/** The workout a collection slot opens, found by its id in the collection's weeks and start test. */
export function findCollectionWorkout(collection: WorkoutCollection, workoutId: string): { workout: LibraryWorkout; week: number | null; slot: CollectionWorkout } | null {
  if (collection.startTest.id === workoutId) return { workout: collection.startTest.workout, week: 1, slot: collection.startTest }
  for (const [index, week] of collection.weeks.entries()) {
    const found = week.workouts.find((item) => item.id === workoutId)
    if (found !== undefined) return { workout: found.workout, week: index + 1, slot: found }
  }
  return null
}
