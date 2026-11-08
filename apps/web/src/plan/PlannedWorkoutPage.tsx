import { type PlanEntry, dayHeading, entryCaption, findEntry, isDeleted, libraryWorkoutOf, statusOf } from '@openhammy/domain'
import { followInApp } from '../history/links'
import { WorkoutDetail } from '../library/WorkoutDetail'
import { navigate, ridePath } from '../router'
import { Icon } from '../ui/Icon'
import { planPath } from './planRoutes'
import type { PlanView } from './usePlan'

/** A planned workout's page: the workout as the plan holds it, under its day and where it stands, with Move to… and Delete while it is still to ride. */
export function PlannedWorkoutPage({
  view,
  entryId,
  onMove,
  onDelete,
}: {
  view: PlanView
  entryId: string
  onMove: (entry: PlanEntry) => void
  onDelete: (entry: PlanEntry) => void
}) {
  const entry = findEntry(view.state.plan, entryId)
  const back = (
    <a
      className="back-link"
      href={planPath(entry === undefined ? undefined : entry.day)}
      onClick={(event) => followInApp(event, planPath(entry === undefined ? undefined : entry.day), navigate)}
    >
      <Icon name="back" size={18} /> Plan
    </a>
  )
  if (entry === undefined || isDeleted(entry)) {
    return (
      <>
        {back}
        <section className="card empty-card">
          <h2>Workout not found</h2>
          <p className="muted">It may have been deleted on another device.</p>
        </section>
      </>
    )
  }
  const status = statusOf(entry, view.today, view.state.deletedRides)
  const workout = libraryWorkoutOf(entry.workout, view.catalog)
  const caption = entryCaption(entry, view.today, view.state.deletedRides) ?? `${dayHeading(entry.day, false)} · Done`
  return (
    <>
      {back}
      <WorkoutDetail
        workout={workout}
        caption={caption}
        ftpWatts={view.library.ftpWatts}
        mine={false}
        readOnly
        extraActions={
          <>
            {status.kind === 'done' && (
              <a className="btn btn-primary btn-small" href={ridePath(status.rideId)} onClick={(event) => followInApp(event, ridePath(status.rideId), navigate)}>
                Open the ride
              </a>
            )}
            {status.kind !== 'done' && (
              <button type="button" className="btn btn-primary btn-small" onClick={() => onMove(entry)}>
                <Icon name="plan" size={18} /> Move to…
              </button>
            )}
            <button type="button" className="btn btn-soft danger btn-small" onClick={() => onDelete(entry)}>
              <Icon name="trash" size={18} /> Delete
            </button>
          </>
        }
        onAction={() => undefined}
      />
    </>
  )
}
