import type { MouseEvent, ReactNode } from 'react'
import {
  type CollectionSections,
  type CollectionSources,
  type CustomCollection,
  type LibraryMenuAction,
  type LibraryWorkout,
  type WorkoutCollection,
  collectionRowLine,
  collectionSummaryLine,
  durationLabel,
  goalTitle,
  goalsText,
  hoursBand,
  intensityText,
  libraryMenu,
  metricsOf,
  ridesFigure,
  suitsGoals,
  upcomingText,
  yourCollectionsText,
} from '@openhammy/domain'
import { Icon } from '../ui/Icon'
import { Menu } from '../ui/sheet/Menu'
import { stripSegments } from './CollectionViews'
import { CollectionBars } from './CustomCollectionViews'
import { ProfileChart } from './ProfileChart'
import { type LibraryRoute, libraryPath } from './routes'
import { actionItems, safeSegments } from './WorkoutCard'

// The Library on a computer (styles/desktop.css): the workouts and the collections as tables, a row
// each, with the profile in a column of its own. A row's name is its link; a click anywhere on the row
// follows it.

const plainClick = (event: MouseEvent): boolean => !(event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)

/** A click on a row, outside its own link, buttons and menu, opens what the row links to. */
function rowClick(event: MouseEvent<HTMLTableRowElement>, open: () => void): void {
  if (!plainClick(event)) return
  const target = event.target as Element
  // A menu is drawn outside the row but its clicks still come up through it.
  if (!event.currentTarget.contains(target) || target.closest('a, button, [role="menu"]') !== null) return
  open()
}

function linkClick(event: MouseEvent, open: () => void): void {
  if (!plainClick(event)) return
  event.preventDefault()
  open()
}

const none = '–'

/** The workouts of a Library tab as a table: name, focus, profile, length, IF and TSS at the rider's FTP, and the row's ⋯. */
export function WorkoutTable({
  workouts,
  label,
  ftpWatts,
  inMyWorkouts,
  go,
  onAction,
}: {
  workouts: readonly LibraryWorkout[]
  /** The tab's name, which names the table. */
  label: string
  ftpWatts: number | null
  inMyWorkouts: boolean
  go: (route: LibraryRoute) => void
  onAction: (action: LibraryMenuAction, workout: LibraryWorkout) => void
}) {
  return (
    <table className="data-table workout-table" aria-label={label}>
      <thead>
        <tr>
          <th scope="col">Name</th>
          <th scope="col">Focus</th>
          <th scope="col">Profile</th>
          <th scope="col" className="num">
            Time
          </th>
          <th scope="col" className="num">
            IF
          </th>
          <th scope="col" className="num">
            TSS
          </th>
          <th scope="col" className="row-actions">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {workouts.map((workout) => {
          const route: LibraryRoute = { kind: 'workout', id: workout.id }
          const actions = libraryMenu(workout, inMyWorkouts, true)
          const metrics = metricsOf(workout, ftpWatts)
          const intensity = metrics?.displayed.intensityFactor
          const stress = metrics?.displayed.trainingStressScore
          let length: string
          try {
            length = durationLabel(workout)
          } catch {
            length = '—'
          }
          return (
            <tr key={workout.id} data-workout={workout.id} onClick={(event) => rowClick(event, () => go(route))}>
              <th scope="row">
                <a className="row-link" href={libraryPath(route)} onClick={(event) => linkClick(event, () => go(route))}>
                  {workout.name}
                </a>
              </th>
              <td className="dim">{workout.focus}</td>
              <td className="profile-cell">
                <ProfileChart segments={safeSegments(workout, ftpWatts)} label="Workout profile" decorative height={20} />
              </td>
              <td className="num">{length}</td>
              <td className="num">{intensity == null ? none : intensityText(intensity)}</td>
              <td className="num">{stress == null ? none : stress}</td>
              <td className="row-actions">
                {actions.length > 0 && (
                  <Menu
                    label={`Actions for ${workout.name}`}
                    triggerLabel={`Actions for ${workout.name}`}
                    triggerClassName="row-more"
                    items={actionItems(actions, (action) => onAction(action, workout))}
                    align="end"
                  >
                    <Dots />
                  </Menu>
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function Dots() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="19" cy="12" r="1.8" />
    </svg>
  )
}

const columns = 6

function PremadeRow({ collection, note, suggested, go }: { collection: WorkoutCollection; note?: string; suggested: boolean; go: (route: LibraryRoute) => void }) {
  const route: LibraryRoute = { kind: 'collection', id: collection.id }
  return (
    <tr data-collection={collection.id} onClick={(event) => rowClick(event, () => go(route))}>
      <th scope="row">
        <a className="row-link" href={libraryPath(route)} onClick={(event) => linkClick(event, () => go(route))}>
          {collection.name}
          <span className="sr-only">, {collectionSummaryLine(collection)}</span>
        </a>
        {suggested && <span className="row-tag">Suggested</span>}
        {note !== undefined && <span className="row-note">{note}</span>}
      </th>
      <td className="dim">{goalsText(collection)}</td>
      <td className="num">{collection.weeks.length}</td>
      <td className="num">{ridesFigure(collection)}</td>
      <td className="num">{hoursBand(collection)} h</td>
      <td className="profile-cell">
        <ProfileChart segments={stripSegments(collection)} label={`${collection.weeks.length} weeks at a glance`} decorative height={20} ceiling={1.05} />
      </td>
    </tr>
  )
}

function CustomRow({ collection, sources, note, go }: { collection: CustomCollection; sources: CollectionSources; note?: string; go: (route: LibraryRoute) => void }) {
  const route: LibraryRoute = { kind: 'collection', id: collection.id }
  return (
    <tr data-collection={collection.id} onClick={(event) => rowClick(event, () => go(route))}>
      <th scope="row">
        <a className="row-link" href={libraryPath(route)} onClick={(event) => linkClick(event, () => go(route))}>
          {collection.name}
        </a>
        <span className="row-tag quiet">Yours</span>
        {note !== undefined && <span className="row-note">{note}</span>}
      </th>
      <td className="dim">{collection.goal === null ? none : (goalTitle[collection.goal] ?? collection.goal)}</td>
      {/* A rider's own collection is a list of workouts, not weeks: its size and total length stand in for the three figures. */}
      <td className="num" colSpan={3}>
        {collectionRowLine(collection, sources)}
      </td>
      <td className="profile-cell">
        <CollectionBars collection={collection} sources={sources} height={20} />
      </td>
    </tr>
  )
}

function GroupRow({ id, children, action }: { id: string; children: ReactNode; action?: ReactNode }) {
  return (
    <tr className="group-row">
      <th colSpan={columns} scope="rowgroup">
        <span className="group-line">
          <h2 id={id}>{children}</h2>
          {action}
        </span>
      </th>
    </tr>
  )
}

/**
 * The Collections tab as one table: the collections on the Plan first, then the rider's own (with New
 * collection), then the rest. A collection built for one of the rider's goals is marked Suggested.
 */
export function CollectionTable({
  sections,
  rest,
  sources,
  goals,
  showYours,
  showYoursHint,
  onNew,
  go,
}: {
  /** The sections as the search leaves them. */
  sections: CollectionSections
  /** The premade collections that aren't pinned, as the search leaves them. */
  rest: readonly WorkoutCollection[]
  sources: CollectionSources
  /** The rider's goals. */
  goals: readonly string[]
  showYours: boolean
  showYoursHint: boolean
  onNew: () => void
  go: (route: LibraryRoute) => void
}) {
  const grouped = sections.pinned.length > 0 || showYours
  return (
    <table className="data-table collection-table" aria-label="Collections">
      <thead>
        <tr>
          <th scope="col">Collection</th>
          <th scope="col">Goals</th>
          <th scope="col" className="num">
            Weeks
          </th>
          <th scope="col" className="num">
            Rides a week
          </th>
          <th scope="col" className="num">
            Hours a week
          </th>
          <th scope="col">Shape</th>
        </tr>
      </thead>
      {sections.pinned.length > 0 && (
        <tbody data-testid="collections-in-plan" aria-labelledby="in-plan-title">
          <GroupRow id="in-plan-title">In your plan</GroupRow>
          {sections.pinned.map((item) =>
            item.kind === 'premade' ? (
              <PremadeRow key={item.added.collection.id} collection={item.added.collection} note={upcomingText(item.added.upcoming)} suggested={false} go={go} />
            ) : (
              <CustomRow key={item.added.collection.id} collection={item.added.collection} sources={sources} note={upcomingText(item.added.upcoming)} go={go} />
            ),
          )}
        </tbody>
      )}
      {showYours && (
        <tbody data-testid="collections-yours" aria-labelledby="your-collections-title">
          <GroupRow
            id="your-collections-title"
            action={
              <button type="button" className="btn btn-soft btn-small" onClick={onNew}>
                <Icon name="plus" size={16} /> {yourCollectionsText.newCollection}
              </button>
            }
          >
            {yourCollectionsText.heading}
          </GroupRow>
          {showYoursHint && (
            <tr className="hint-row">
              <td colSpan={columns}>{yourCollectionsText.hint}</td>
            </tr>
          )}
          {sections.yourCollections.map((collection) => (
            <CustomRow key={collection.id} collection={collection} sources={sources} go={go} />
          ))}
        </tbody>
      )}
      {(rest.length > 0 || grouped) && (
        <tbody data-testid="collections-all" aria-labelledby={grouped ? 'all-collections-title' : undefined}>
          {grouped && <GroupRow id="all-collections-title">All collections</GroupRow>}
          {rest.map((collection) => (
            <PremadeRow key={collection.id} collection={collection} suggested={suitsGoals(collection, goals)} go={go} />
          ))}
        </tbody>
      )}
    </table>
  )
}
