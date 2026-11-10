import { type ReactNode, useState } from 'react'
import {
  type Catalog,
  type GoalSuggestion,
  type LibraryWorkout,
  type PlanItem,
  type PlanWeekModel,
  type QuickPick,
  type RestDay,
  type WorkoutCollection,
  aheadDetail,
  clock,
  collectionSummaryLine,
  dayBars,
  goalTitle,
  goalWorkoutDetail,
  libraryWorkoutOf,
  nextLine,
  outlineOf,
  plannedSummary,
  shownSuggestion,
  showsNoLoadYet,
  suggestedCollections,
  suggestedWorkouts,
  weekTotal,
  type DayBar,
} from '@openhammy/domain'
import type { RideListItem } from '@openhammy/domain/rideRows'
import { rideTitle } from '@openhammy/domain/rideWording'
import { weekdayDayMonth } from '@openhammy/domain/shortDates'
import { followInApp } from '../history/links'
import { ProfileChart } from '../library/ProfileChart'
import { StructureList } from '../library/StructureList'
import { safeSegments } from '../library/WorkoutCard'
import { libraryPath } from '../library/routes'
import type { PlanView } from '../plan/usePlan'
import { plannedWorkoutPath } from '../plan/planRoutes'
import { useRideLauncher } from '../ride/RideProvider'
import { navigate, ridePath } from '../router'
import { Icon } from '../ui/Icon'
import { TileIcon } from '../ui/TileIcon'
import { rowTint } from '../ui/colors'
import { stripSegments } from '../library/CollectionViews'
import { useDesktop } from '../ui/useMediaQuery'

function Link({ href, className, children, label }: { href: string; className?: string; children: ReactNode; label?: string }) {
  return (
    <a className={className} href={href} aria-label={label} onClick={(event) => followInApp(event, href, navigate)}>
      {children}
    </a>
  )
}

/**
 * Before the first ride, with no FTP: the grouped list of what to set up first. Every target is a share
 * of the FTP, so it comes first. (Pairing a trainer joins this list when riding arrives.)
 */
export function FirstRideChecklist() {
  return (
    <section className="today-section first-ride" aria-labelledby="first-ride-title" data-testid="today-first-ride">
      <h2 id="first-ride-title" className="section-label">
        Before your first ride
      </h2>
      <ul className="card grouped-rows">
        <li className="grouped-row">
          <TileIcon glyph="bolt" color={rowTint.power} />
          <span className="grouped-text">
            <b>Set your FTP</b>
            <span className="muted">Every target is a percentage of it</span>
          </span>
          <Link href="/profile" className="btn btn-soft btn-pill" label="Enter your FTP">
            Enter
          </Link>
        </li>
      </ul>
    </section>
  )
}

/**
 * The workout the plan puts on today: its name and line, its profile at the rider's FTP, and where to read
 * more. On a computer the profile is taller and the workout's structure is listed under it.
 */
export function PlannedCard({ item, view }: { item: PlanItem; view: PlanView }) {
  const launch = useRideLauncher()
  const ftp = view.library.ftpWatts
  const workout = libraryWorkoutOf(item.entry.workout, view.catalog)
  const desktop = useDesktop()
  const rows = desktop ? outlineOf(workout, ftp) : null
  return (
    <section className="today-section" aria-labelledby="planned-title" data-testid="today-planned">
      <p className="section-label">Planned for today</p>
      <div className="card planned-card">
        <Link href={plannedWorkoutPath(item.entry.id)} className="planned-link">
          <h2 id="planned-title">{workout.name}</h2>
          <span className="t muted">{plannedSummary(workout, ftp)}</span>
          <ProfileChart segments={safeSegments(workout, ftp)} label="Workout profile" decorative height={desktop ? 210 : 120} ftpWatts={ftp} showFtpLine={ftp !== null} />
        </Link>
        {rows !== null && <StructureList workout={workout} rows={rows} head />}
        {ftp === null && <p className="muted t planned-status">No FTP yet</p>}
        <div className="planned-actions">
          {launch !== null && (
            <button type="button" className="btn btn-primary" onClick={() => launch(workout, item.entry.id)} data-testid="today-ride">
              Ride
            </button>
          )}
          <Link href={plannedWorkoutPath(item.entry.id)} className={launch === null ? 'btn btn-primary' : 'btn btn-soft'}>
            Details
          </Link>
          <Link href="/plan" className="btn btn-soft">
            Open plan
          </Link>
        </div>
      </div>
    </section>
  )
}

/** Nothing left to ride today on a week with a plan: a rest day, or today's ride done, with the next entry. */
export function RestDayCard({ rest, today }: { rest: RestDay; today: string }) {
  return (
    <section className="card rest-card" aria-label={rest.title} data-testid="today-rest-day">
      <span className="icon-tile">
        <Icon name={rest.isDone ? 'check' : 'today'} />
      </span>
      <div>
        <h2>{rest.title}</h2>
        {rest.next !== undefined && (
          <Link href={plannedWorkoutPath(rest.next.id)} className="muted next-link" label={nextLine(rest.next, today)}>
            {nextLine(rest.next, today)}
          </Link>
        )}
      </div>
    </section>
  )
}

function Tile({ href, name, detail, workout, ftp }: { href: string; name: string; detail: string; workout: LibraryWorkout; ftp: number | null }) {
  return (
    <Link href={href} className="tile pick-tile">
      <ProfileChart segments={safeSegments(workout, ftp)} label="Workout profile" decorative height={44} />
      <b>{name}</b>
      <span className="t muted">{detail}</span>
    </Link>
  )
}

function CollectionTile({ collection }: { collection: WorkoutCollection }) {
  return (
    <Link href={libraryPath({ kind: 'collection', id: collection.id })} className="tile pick-tile collection-tile">
      <ProfileChart segments={stripSegments(collection)} label={`${collection.weeks.length} weeks at a glance`} decorative height={44} ceiling={1.05} />
      <b>{collection.name}</b>
      <span className="t muted">{collectionSummaryLine(collection)}</span>
    </Link>
  )
}

/** With goals: chips for them, the collections built for the chosen one, four workouts to ride today and Browse Library. */
export function ForYourGoal({ suggestions, catalog, view }: { suggestions: readonly GoalSuggestion[]; catalog: Catalog; view: PlanView }) {
  const [chosen, setChosen] = useState<string | null>(null)
  const shown = shownSuggestion(suggestions, chosen)
  if (shown === undefined) return null
  const ftp = view.library.ftpWatts
  const collections = suggestedCollections(shown, catalog)
  const workouts = suggestedWorkouts(shown, catalog)
  return (
    <section className="card" aria-labelledby="goal-title" data-testid="today-for-your-goal">
      <p className="eyebrow">Nothing planned today</p>
      <h2 id="goal-title">For your goal</h2>
      {suggestions.length > 1 && (
        <div className="chip-row" role="group" aria-label="Your goals">
          {suggestions.map((item) => (
            <button key={item.goal} type="button" className={`chip${item.goal === shown.goal ? ' on' : ''}`} aria-pressed={item.goal === shown.goal} onClick={() => setChosen(item.goal)}>
              {goalTitle[item.goal] ?? item.goal}
            </button>
          ))}
        </div>
      )}
      {collections.length > 0 && (
        <div className="tile-row" data-testid="goal-collections">
          {collections.map((collection) => (
            <CollectionTile key={collection.id} collection={collection} />
          ))}
        </div>
      )}
      <div className="tile-grid" data-testid="goal-workouts">
        {workouts.map((workout) => (
          <Tile key={workout.id} href={libraryPath({ kind: 'workout', id: workout.id })} name={workout.name} detail={goalWorkoutDetail(workout, ftp)} workout={workout} ftp={ftp} />
        ))}
      </div>
      <div className="empty-actions">
        <Link href="/library" className="btn btn-soft btn-small">
          Browse Library
        </Link>
      </div>
    </section>
  )
}

/** Without goals: four quick picks by time and effort, or the Library. */
export function RideSomething({ picks, view }: { picks: readonly QuickPick[]; view: PlanView }) {
  const ftp = view.library.ftpWatts
  return (
    <section className="card" aria-labelledby="something-title" data-testid="today-ride-something">
      <p className="eyebrow">Nothing planned</p>
      <h2 id="something-title">Ride something?</h2>
      <p className="muted">Pick by time, or browse the library.</p>
      <div className="tile-grid">
        {picks.map((pick) => (
          <Tile key={pick.workout.id} href={libraryPath({ kind: 'workout', id: pick.workout.id })} name={pick.workout.name} detail={pick.detail} workout={pick.workout} ftp={ftp} />
        ))}
      </div>
      <div className="empty-actions">
        <Link href="/library" className="btn btn-soft btn-small">
          Browse Library
        </Link>
      </div>
    </section>
  )
}

function Bars({ bars }: { bars: readonly DayBar[] }) {
  const tallest = Math.max(0, ...bars.map((bar) => bar.stress ?? 0))
  return (
    <ul className="day-bars" aria-label="The week, day by day">
      {bars.map((bar) => (
        <li key={bar.day} className={`bar-${bar.kind}`} aria-label={bar.label} title={bar.label}>
          <span className="bar-track">
            <i style={{ height: bar.kind === 'rest' || tallest === 0 || bar.stress === null ? '4px' : `${Math.max(8, (bar.stress / tallest) * 100)}%` }} />
          </span>
          <small aria-hidden="true">{['M', 'T', 'W', 'T', 'F', 'S', 'S'][bars.indexOf(bar)]}</small>
        </li>
      ))}
    </ul>
  )
}

/** This week: the ridden load against the planned, seven day bars, and the next workout. Opens Plan on this week. */
export function ThisWeekCard({ week, view, children }: { week: PlanWeekModel; view: PlanView; children?: ReactNode }) {
  const total = weekTotal(week.load)
  const noLoad = showsNoLoadYet(view.state.rides.length > 0, week)
  return (
    <section className="today-section" aria-labelledby="week-title" data-testid="today-this-week">
      <h2 id="week-title" className="section-label">
        This week
      </h2>
      <div className="card this-week">
        <Link href="/plan" className="week-link" label={noLoad ? 'This week. No rides yet. Opens Plan' : `This week, ${total.ridden} ${total.rest}. Opens Plan`}>
          <div className="load-head">
            {noLoad || week.load.rides === 0 ? (
              <span className="muted">No rides yet</span>
            ) : (
              <b className="t" data-testid="today-week-total">
                {total.ridden} <span className="muted">{total.rest}</span>
              </b>
            )}
          </div>
          <Bars bars={dayBars(week)} />
        </Link>
        {noLoad && <p className="muted small">Training load appears after your first ride. Nothing is estimated.</p>}
        {children}
      </div>
    </section>
  )
}

/** The next workout on the plan, as a line under This week. */
export function NextLine({ entryId, text }: { entryId: string; text: string }) {
  return (
    <Link href={plannedWorkoutPath(entryId)} className="next-line" label={text}>
      <span data-testid="today-next">{text}</span>
      <Icon name="back" size={16} />
    </Link>
  )
}

/** The last rides, newest first, each opening its page in History. */
export function RecentRides({ rides }: { rides: readonly RideListItem[] }) {
  const recent = rides.slice(0, 3)
  return (
    <section className="today-section" aria-labelledby="recent-title" data-testid="today-recent">
      <div className="section-head">
        <h2 id="recent-title" className="section-label">
          Recent rides
        </h2>
        <Link href="/history" className="back-link">
          See all
        </Link>
      </div>
      <div className="card">
        {recent.length === 0 ? (
          <div className="empty-state">
            <span className="icon-tile">
              <Icon name="history" />
            </span>
            <p>Rides from the app will show here.</p>
          </div>
        ) : (
          <ul className="plan-rows">
            {recent.map((ride) => (
              <li key={ride.id} className="plan-row">
                <Link href={ridePath(ride.id)} className="plan-open">
                  <span className="plan-text">
                    <b>{rideTitle(ride)}</b>
                    <span className="t">
                      {weekdayDayMonth(ride.startedAt)} · {aheadDetail(clock(ride.durationSeconds), ride.summary.trainingStressScore, ride.ending === 'completed' ? 'done' : null)}
                    </span>
                  </span>
                  <span className="chevron right" aria-hidden="true">
                    <Icon name="back" size={18} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
