import {
  type LibraryMenuAction,
  type LibraryWorkout,
  type ProfileSegment,
  cardSummary,
  chartSegments,
  durationLabel,
  libraryMenu,
} from '@openhammy/domain'
import { AiBadge } from '../ui/AiBadge'
import { type MenuItem, Menu } from '../ui/sheet/Menu'
import { ProfileChart } from './ProfileChart'

export const actionLabels: Record<LibraryMenuAction, string> = {
  edit: 'Edit',
  duplicate: 'Duplicate',
  delete: 'Delete',
  editCopy: 'Edit a copy',
  addToCollection: 'Add to collection',
}

/** The chart's blocks for a card, or none for a document that can't be drawn. */
export function safeSegments(workout: LibraryWorkout, ftpWatts: number | null): ProfileSegment[] {
  try {
    return chartSegments(workout, ftpWatts)
  } catch {
    return []
  }
}

/** The menu items for a workout's actions, as its card's ⋯ and its page's ⋯ list them. */
export function actionItems(actions: readonly LibraryMenuAction[], onAction: (action: LibraryMenuAction) => void): MenuItem[] {
  return actions.map((action) => ({ label: actionLabels[action], destructive: action === 'delete', onSelect: () => onAction(action) }))
}

/**
 * A workout in a list, as a card in Hammy's Library: its name and length, its focus and load at the
 * rider's FTP, and its profile along the bottom, linking to its page. Its actions are in a ⋯ menu.
 */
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
  const actions = libraryMenu(workout, inMyWorkouts, true)
  let length: string
  try {
    length = durationLabel(workout)
  } catch {
    length = '—'
  }
  return (
    <article className="workout-card" data-has-menu={actions.length > 0 ? '' : undefined}>
      <a
        className="card-link"
        href={href}
        onClick={(event) => {
          if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          onOpen()
        }}
      >
        <span className="card-top">
          <span className="card-title">
            {workout.name}
            {workout.madeBy === 'ai' && <AiBadge />}
          </span>
          <span className="sr-only">, </span>
          <span className="card-length t">{length}</span>
        </span>
        <span className="card-meta t">
          <span className="sr-only">, </span>
          {cardSummary(workout, ftpWatts)}
        </span>
        <span className="card-strip">
          <ProfileChart segments={safeSegments(workout, ftpWatts)} label="Workout profile" decorative height={28} />
        </span>
      </a>
      {actions.length > 0 && (
        <Menu label={`Actions for ${workout.name}`} triggerLabel={`Actions for ${workout.name}`} triggerClassName="card-more" items={actionItems(actions, onAction)} align="end">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="19" cy="12" r="1.8" />
          </svg>
        </Menu>
      )}
    </article>
  )
}
