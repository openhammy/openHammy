import { type ReactNode, useState } from 'react'
import { EDIT_ON_INTERVALS, type PlanDay, type PlanEntry, dayHeading, entryCaption, findEntry, isDeleted, libraryWorkoutOf, statusOf } from '@openhammy/domain'
import { followInApp } from '../history/links'
import { exportWorkoutAsFit } from '../library/exportFit'
import { WorkoutDetail } from '../library/WorkoutDetail'
import { navigate, ridePath } from '../router'
import { BackButton } from '../nav/NavContext'
import { planPath } from './planRoutes'
import type { PlanView } from './usePlan'

/**
 * A planned workout's page: the workout as the plan holds it, under its day and where it stands, with Move to… and Delete while it is still to ride.
 * On a wide screen it is the pane beside the Plan's column (`embedded`): it has no Back of its own, or the one it is given (over the month).
 */
export function PlannedWorkoutPage({
  view,
  entryId,
  backTo,
  onMove,
  onDelete,
  embedded = false,
  back: ownBack,
}: {
  view: PlanView
  entryId: string
  backTo: (day: PlanDay) => string
  onMove: (entry: PlanEntry) => void
  onDelete: (entry: PlanEntry) => void
  embedded?: boolean
  back?: ReactNode
}) {
  const entry = findEntry(view.state.plan, entryId)
  const [exportNote, setExportNote] = useState<string | null>(null)
  const back = embedded ? ownBack : <BackButton to={entry === undefined ? planPath() : backTo(entry.day)}>Plan</BackButton>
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
  const workout = { ...libraryWorkoutOf(entry.workout, view.catalog), ...(entry.madeBy === 'ai' ? { madeBy: 'ai' as const } : {}) }
  const fromIntervals = entry.madeBy === 'intervals'
  const caption = entryCaption(entry, view.today, view.state.deletedRides) ?? `${dayHeading(entry.day, false)} · Done`
  return (
    <>
      <WorkoutDetail
        workout={workout}
        back={back}
        caption={caption}
        ftpWatts={view.library.ftpWatts}
        mine={false}
        readOnly
        planEntryId={entry.id}
        canRide={status.kind !== 'done'}
        embedded={embedded}
        extraActions={
          <>
            {status.kind === 'done' && (
              <a className="btn btn-primary" href={ridePath(status.rideId)} onClick={(event) => followInApp(event, ridePath(status.rideId), navigate)}>
                Open the ride
              </a>
            )}
            {status.kind !== 'done' && !fromIntervals && (
              <button type="button" className="btn btn-primary" onClick={() => onMove(entry)}>
                Move to…
              </button>
            )}
            {fromIntervals ? (
              <p className="muted small">{EDIT_ON_INTERVALS}</p>
            ) : (
              <button type="button" className="btn btn-soft danger" onClick={() => onDelete(entry)}>
                Delete
              </button>
            )}
          </>
        }
        extraMenu={[
          ...(status.kind === 'done' ? [{ label: 'Open the ride', onSelect: () => navigate(ridePath(status.rideId)) }] : fromIntervals ? [] : [{ label: 'Move to…', onSelect: () => onMove(entry) }]),
          ...(fromIntervals ? [] : [{ label: 'Delete', destructive: true, onSelect: () => onDelete(entry) }]),
        ]}
        onAction={() => undefined}
        onExport={() => void exportWorkoutAsFit(workout, view.library.ftpWatts).then((outcome) => setExportNote(outcome.message))}
      />
      {exportNote !== null && (
        <p className="muted small" role="status" data-testid="plan-export-note">
          {exportNote}
        </p>
      )}
    </>
  )
}
