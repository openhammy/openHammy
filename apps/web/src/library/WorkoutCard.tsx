import {
  type LibraryMenuAction,
  type LibraryWorkout,
  type ProfileSegment,
  cardSummary,
  chartSegments,
  durationLabel,
  libraryMenu,
} from '@openhammy/domain'
import { Icon } from '../ui/Icon'
import { ProfileChart } from './ProfileChart'

const actionLabels: Record<LibraryMenuAction, string> = {
  edit: 'Edit',
  duplicate: 'Duplicate',
  delete: 'Delete',
  editCopy: 'Edit a copy',
}

const actionIcons = { edit: 'pencil', duplicate: 'copy', delete: 'trash', editCopy: 'copy' } as const

/** The chart's blocks for a card, or none for a document that can't be drawn. */
export function safeSegments(workout: LibraryWorkout, ftpWatts: number | null): ProfileSegment[] {
  try {
    return chartSegments(workout, ftpWatts)
  } catch {
    return []
  }
}

/** A workout in a list: its profile, length and the figures at the rider's FTP, linking to its page. Actions sit beside the link. */
export function WorkoutCard({
  workout,
  ftpWatts,
  href,
  inMyWorkouts,
  onOpen,
  onAction,
}: {
  workout: LibraryWorkout
  ftpWatts: number | null
  href: string
  inMyWorkouts: boolean
  onOpen: () => void
  onAction: (action: LibraryMenuAction) => void
}) {
  const actions = libraryMenu(workout, inMyWorkouts)
  let length: string
  try {
    length = durationLabel(workout)
  } catch {
    length = '—'
  }
  return (
    <article className="workout-card">
      <a
        className="card-link"
        href={href}
        onClick={(event) => {
          if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          onOpen()
        }}
      >
        <ProfileChart segments={safeSegments(workout, ftpWatts)} label="Workout profile" decorative height={64} />
        <span className="card-title">{workout.name}</span>
        <span className="card-meta t">
          {length}
          <span aria-hidden="true"> · </span>
          <span className="sr-only">, </span>
          {cardSummary(workout, ftpWatts)}
        </span>
      </a>
      {actions.length > 0 && (
        <div className="card-actions">
          {actions.map((action) => (
            <button
              key={action}
              type="button"
              className={`btn btn-soft btn-small${action === 'delete' ? ' danger' : ''}`}
              aria-label={`${actionLabels[action]} ${workout.name}`}
              onClick={() => onAction(action)}
            >
              <Icon name={actionIcons[action]} size={18} /> {actionLabels[action]}
            </button>
          ))}
        </div>
      )}
    </article>
  )
}
