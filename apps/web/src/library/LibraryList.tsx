import { useMemo } from 'react'
import {
  type Catalog,
  type CollectionSections,
  type CollectionSources,
  type CustomCollection,
  type DurationFilter,
  type LibraryMenuAction,
  type LibraryQuery,
  type LibraryWorkout,
  type StressFilter,
  collectionSummaryLine,
  durationFilterTitle,
  durationFilters,
  emptyQuery,
  focusesIn,
  goalsText,
  hasFilters,
  listingOf,
  orderCurated,
  orderMine,
  premadeMatches,
  rowLine,
  sectionsAreEmpty,
  sectionsMatching,
  showsYourCollections,
  showsYourCollectionsHint,
  stressFilterTitle,
  stressFilters,
  upcomingText,
} from '@openhammy/domain'
import { FilterMenu } from '../ui/controls/FilterMenu'
import { SegmentedControl } from '../ui/controls/SegmentedControl'
import { Icon } from '../ui/Icon'
import { stripSegments } from './CollectionViews'
import { CustomCollectionCard, YourCollectionsSection } from './CustomCollectionViews'
import type { SavedWorkout } from './libraryStore'
import { ProfileChart } from './ProfileChart'
import { type LibraryRoute, type LibraryTab, libraryPath } from './routes'
import { WorkoutCard } from './WorkoutCard'

export const tabTitles: Record<LibraryTab, string> = { curated: 'Curated', collections: 'Collections', mine: 'My workouts' }

const all = '' as const
type Any = 'any'

/** Plain left-clicks navigate inside the app; anything else (new tab, modifier keys) keeps the browser's behaviour. */
function inApp(event: React.MouseEvent, go: () => void): void {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  go()
}

export function LibraryList({
  tab,
  query,
  onQuery,
  catalog,
  saved,
  hidden,
  ftpWatts,
  sections,
  allCustom,
  sources,
  go,
  onAction,
  onNew,
  onNewCollection,
  mineCount = null,
}: {
  tab: LibraryTab
  query: LibraryQuery
  onQuery: (query: LibraryQuery) => void
  catalog: Catalog
  saved: readonly SavedWorkout[]
  hidden: number
  ftpWatts: number | null
  /** What the Collections tab lists: the collections added to the Plan (premade and the rider's own, soonest first) pinned above the rest. */
  sections: CollectionSections
  /** Every collection of the rider's own, whether on the Plan or not. */
  allCustom: readonly CustomCollection[]
  /** What the rider's collections read their workouts from. */
  sources: CollectionSources
  go: (route: LibraryRoute) => void
  onAction: (action: LibraryMenuAction, workout: LibraryWorkout) => void
  onNew: () => void
  onNewCollection: () => void
  /** The rider's own workouts, counted on the My workouts tab; null while they load. */
  mineCount?: number | null
}) {
  const workouts = tab === 'mine' ? saved.map((item) => item.workout) : catalog.library
  const byId = useMemo(() => new Map(workouts.map((workout) => [workout.id, workout])), [workouts])
  const listings = useMemo(() => workouts.map((workout) => listingOf(workout, ftpWatts)), [workouts, ftpWatts])
  const shown = tab === 'mine' ? orderMine(listings, query) : orderCurated(listings, query)
  const focuses = focusesIn(listings)
  const filtering = hasFilters(query) || query.search.trim() !== ''
  /** How many of the rider's own workouts there are, once they have loaded: the My workouts tab shows it. */
  const listedMine = mineCount

  return (
    <>
      <SegmentedControl
        kind="tabs"
        wide
        label="Library sections"
        segments={(Object.keys(tabTitles) as LibraryTab[]).map((key) => ({
          value: key,
          label: key === 'mine' && listedMine !== null ? `${tabTitles[key]} · ${listedMine}` : tabTitles[key],
        }))}
        value={tab}
        onChange={(key) => go({ kind: 'list', tab: key })}
      />

      {tab === 'collections' ? (
        <>
          <div className="filters">
            <div className="search">
              <Icon name="search" size={18} />
              <label className="sr-only" htmlFor="library-search">
                Search collections
              </label>
              <input
                id="library-search"
                type="search"
                placeholder="Search collections"
                enterKeyHint="search"
                value={query.search}
                onChange={(event) => onQuery({ ...query, search: event.target.value })}
              />
            </div>
          </div>
          {(() => {
            const shownSections = sectionsMatching(sections, query.search, sources)
            const pinnedPremade = new Set(sections.inYourPlan.map((item) => item.collection.id))
            const rest = catalog.collections.filter((collection) => !pinnedPremade.has(collection.id) && premadeMatches(collection, query.search))
            const searching = query.search.trim() !== ''
            return (
              <>
                {shownSections.pinned.length > 0 && (
                  <section className="collection-section" aria-labelledby="in-plan-title">
                    <h2 id="in-plan-title">In your plan</h2>
                    <div className="collection-grid" data-testid="collections-in-plan">
                      {shownSections.pinned.map((item) =>
                        item.kind === 'premade' ? (
                          <CollectionCard key={item.added.collection.id} collection={item.added.collection} note={upcomingText(item.added.upcoming)} go={go} />
                        ) : (
                          <CustomCollectionCard key={item.added.collection.id} collection={item.added.collection} sources={sources} note={upcomingText(item.added.upcoming)} go={go} />
                        ),
                      )}
                    </div>
                  </section>
                )}
                {showsYourCollections(shownSections, query.search) && (
                  <YourCollectionsSection
                    collections={shownSections.yourCollections}
                    sources={sources}
                    showHint={showsYourCollectionsHint(allCustom, query.search)}
                    onNew={onNewCollection}
                    go={go}
                  />
                )}
                <section className="collection-section" aria-labelledby="all-collections-title">
                  {(shownSections.pinned.length > 0 || showsYourCollections(shownSections, query.search)) && <h2 id="all-collections-title">All collections</h2>}
                  <div className="collection-grid" aria-label="Collections" role="group">
                    {rest.map((collection) => (
                      <CollectionCard key={collection.id} collection={collection} go={go} />
                    ))}
                  </div>
                </section>
                {searching && sectionsAreEmpty(shownSections) && rest.length === 0 && (
                  <div className="card empty-card">
                    <h2>No collections match</h2>
                    <p className="muted">Try a different search.</p>
                  </div>
                )}
              </>
            )
          })()}
        </>
      ) : (
        <>
          <div className="filters">
            <div className="search">
              <Icon name="search" size={18} />
              <label className="sr-only" htmlFor="library-search">
                Search workouts
              </label>
              <input
                id="library-search"
                type="search"
                placeholder="Search workouts"
                enterKeyHint="search"
                value={query.search}
                onChange={(event) => onQuery({ ...query, search: event.target.value })}
              />
            </div>
            <div className="filter-row" role="group" aria-label="Filters">
              <FilterMenu<string>
                label="Focus"
                options={[{ value: all, label: 'All' }, ...focuses.map((focus) => ({ value: focus, label: focus }))]}
                value={query.focus ?? all}
                onChange={(value) => onQuery({ ...query, focus: value === all ? null : value })}
              />
              <FilterMenu<DurationFilter | Any>
                label="Duration"
                options={[{ value: 'any', label: 'Any' }, ...durationFilters.map((value) => ({ value, label: durationFilterTitle[value] }))]}
                value={query.duration ?? 'any'}
                onChange={(value) => onQuery({ ...query, duration: value === 'any' ? null : value })}
              />
              <FilterMenu<StressFilter | Any>
                label="TSS"
                options={[{ value: 'any', label: 'Any' }, ...stressFilters.map((value) => ({ value, label: stressFilterTitle[value] }))]}
                value={query.stress ?? 'any'}
                onChange={(value) => onQuery({ ...query, stress: value === 'any' ? null : value })}
              />
              {filtering && (
                <button type="button" className="link-button clear-filters" onClick={() => onQuery(emptyQuery)}>
                  Clear
                </button>
              )}
            </div>
          </div>

          {shown.length === 0 ? (
            tab === 'mine' && !filtering ? (
              <div className="card empty-card">
                <h2>Nothing of your own yet</h2>
                <p className="muted">Build a workout from scratch, or open a curated one and choose Edit a copy. Curated originals never change.</p>
                <div className="empty-actions">
                  <button type="button" className="btn btn-primary btn-small" onClick={onNew}>
                    <Icon name="plus" size={18} /> New workout
                  </button>
                  <a className="btn btn-soft btn-small" href="/library" onClick={(event) => inApp(event, () => go({ kind: 'list', tab: 'curated' }))}>
                    Browse curated
                  </a>
                </div>
              </div>
            ) : (
              <div className="card empty-card">
                <h2>No workouts match</h2>
                <p className="muted">Try a different search or clear the filters.</p>
              </div>
            )
          ) : (
            <section className="workout-grid" aria-label={tabTitles[tab]}>
              {shown.map((listing) => {
                const workout = byId.get(listing.id)
                if (workout === undefined) return null
                return (
                  <WorkoutCard
                    key={workout.id}
                    workout={workout}
                    ftpWatts={ftpWatts}
                    href={libraryPath({ kind: 'workout', id: workout.id })}
                    inMyWorkouts={tab === 'mine'}
                    onOpen={() => go({ kind: 'workout', id: workout.id })}
                    onAction={(action) => onAction(action, workout)}
                  />
                )
              })}
            </section>
          )}
          {tab === 'mine' && hidden > 0 && (
            <p className="muted hidden-note">
              {hidden === 1 ? '1 workout in your account' : `${hidden} workouts in your account`} can&apos;t be shown by this version of openHammy.
            </p>
          )}
        </>
      )}
    </>
  )
}

function CollectionCard({ collection, note, go }: { collection: Catalog['collections'][number]; note?: string; go: (route: LibraryRoute) => void }) {
  return (
    <article className="workout-card collection-card">
      <a className="card-link" href={libraryPath({ kind: 'collection', id: collection.id })} onClick={(event) => inApp(event, () => go({ kind: 'collection', id: collection.id }))}>
        <span className="card-top">
          <span className="card-title">{collection.name}</span>
        </span>
        {note !== undefined && <span className="added-pill">{note}</span>}
        <span className="card-meta">{goalsText(collection)}</span>
        <span className="card-meta t">{rowLine(collection)}</span>
        <span className="card-strip">
          <ProfileChart segments={stripSegments(collection)} label={`${collection.weeks.length} weeks at a glance`} decorative height={36} ceiling={1.05} />
        </span>
        <span className="sr-only">{collectionSummaryLine(collection)}</span>
      </a>
    </article>
  )
}
