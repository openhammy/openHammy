import { type ReactNode, useState } from 'react'
import {
  type Catalog,
  type PlanWeekModel,
  type QuickPick,
  type RestDay,
  type TodayCard,
  aheadDetail,
  clock,
  dayHeading,
  goalTitle,
  goalWorkoutDetail,
  lastRideKicker,
  upNextEntry,
  upNextKicker,
  libraryWorkoutOf,
  loadTotal,
  nextLine,
  plannedSummary,
  quickPicks,
  shownSuggestion,
  showsNoLoadYet,
  suggestedCollections,
  suggestedWorkouts,
  type PlanEntry,
  freeRideWorkout,
} from '@openhammy/domain'
import type { RideListItem } from '@openhammy/domain/rideRows'
import { rideTitle } from '@openhammy/domain/rideWording'
import { relativeDayWord } from '@openhammy/domain/shortDates'
import { followInApp } from '../history/links'
import { ProfileChart, previewCeiling } from '../library/ProfileChart'
import { safeSegments } from '../library/WorkoutCard'
import { stripSegments } from '../library/CollectionViews'
import { libraryPath } from '../library/routes'
import { plannedWorkoutPath, phonePlanPath } from '../plan/planRoutes'
import type { PlanView } from '../plan/usePlan'
import { WeekStrip } from '../plan/WeekStrip'
import { useRideLauncher } from '../ride/RideProvider'
import { navigate, ridePath } from '../router'
import { Chev, MoreGlyph } from '../ui/PhoneParts'
import { Menu } from '../ui/sheet/Menu'

export function Link({ href, className, children, label }: { href: string; className?: string; children: ReactNode; label?: string }) {
  return (
    <a className={className} href={href} aria-label={label} onClick={(event) => followInApp(event, href, navigate)}>
      {children}
    </a>
  )
}

/** The ⋯ beside Ride: where else the planned workout leads. */
export function MoreMenu({ entry, name }: { entry: PlanEntry; name: string }) {
  return (
    <Menu
      label={name}
      triggerLabel={`More for ${name}`}
      triggerClassName="ph-hero-more"
      align="end"
      items={[
        { label: 'Details', onSelect: () => navigate(plannedWorkoutPath(entry.id)) },
        { label: 'Open Plan', onSelect: () => navigate('/plan') },
        { label: 'Browse Library', onSelect: () => navigate('/library') },
      ]}
    >
      <MoreGlyph size={24} />
    </Menu>
  )
}

/** The next planned workout fills the top of the page: when it is, its name and figures, its profile at the rider's FTP, and the one big button. */
/** The workout is today's, or the next one still to ride when today has none (or it is ridden); `note` is a short word on today (a rest day). */
function PlannedHero({ entry, view, kicker, note }: { entry: PlanEntry; view: PlanView; kicker: string; note: string | null }) {
  const launch = useRideLauncher()
  const ftp = view.library.ftpWatts
  const workout = libraryWorkoutOf(entry.workout, view.catalog)
  const details = plannedWorkoutPath(entry.id)
  const segments = safeSegments(workout, ftp)
  return (
    <header className="ph-hero" data-kind="planned" data-testid="today-planned">
      <p className="ph-eyebrow">{kicker}</p>
      <h1 className="ph-hero-title">{workout.name}</h1>
      <p className="ph-hero-line">{plannedSummary(workout, ftp)}</p>
      {note !== null && (
        <p className="ph-hero-note" data-testid="today-rest-day">
          {note}
        </p>
      )}
      <div className="ph-hero-chart" data-testid="today-profile">
        <ProfileChart segments={segments} label="Workout profile" decorative height={92} ceiling={previewCeiling(segments, ftp)} gap={6} />
      </div>
      {ftp === null && <p className="ph-hero-note">No FTP yet</p>}
      <div className="ph-hero-actions">
        {launch !== null ? (
          <button type="button" className="ph-ride" onClick={() => launch(workout, entry.id)} data-testid="today-ride">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M7 4.6v14.8a1 1 0 0 0 1.5.86l12-7.4a1 1 0 0 0 0-1.72l-12-7.4A1 1 0 0 0 7 4.6Z" />
            </svg>
            Ride
          </button>
        ) : (
          <Link href={details} className="ph-ride">
            Details
          </Link>
        )}
        <MoreMenu entry={entry} name={workout.name} />
      </div>
    </header>
  )
}

/** Today while it loads, or when it could not: the hero says so, with a way to try again. */
export function TodayPhoneMessage({ failed, error, onRetry }: { failed: boolean; error: string | null; onRetry: () => void }) {
  return (
    <header className="ph-hero" data-kind="message">
      <h1 className="ph-hero-title">{failed ? "Couldn't load Today" : 'Today'}</h1>
      {failed ? (
        <>
          <p className="ph-hero-line" role="alert">
            {error ?? "The curated workouts didn't load. Check your connection and try again."}
          </p>
          <div className="ph-hero-actions">
            <button type="button" className="ph-ride" onClick={onRetry}>
              Try again
            </button>
          </div>
        </>
      ) : (
        <p className="ph-hero-line" role="status">
          Loading your day…
        </p>
      )}
    </header>
  )
}

function PickTile({ href, name, detail, children }: { href: string; name: string; detail: string; children: ReactNode }) {
  return (
    <Link href={href} className="ph-pick">
      {children}
      <b>{name}</b>
      <span>{detail}</span>
    </Link>
  )
}

/** With nothing planned: a rest day's word, then the collections and workouts to ride instead (for the rider's goal when they have one). */
function PickHero({ card, rest, picks, catalog, view, heading }: { card: Extract<TodayCard, { kind: 'nothingPlanned' }>; rest: RestDay; picks: readonly QuickPick[]; catalog: Catalog; view: PlanView; heading: string }) {
  const [chosen, setChosen] = useState<string | null>(null)
  const ftp = view.library.ftpWatts
  const shown = shownSuggestion(card.suggestions, chosen)
  const collections = shown === undefined ? [] : suggestedCollections(shown, catalog)
  const workouts = shown === undefined ? [] : suggestedWorkouts(shown, catalog)
  const forGoal = shown !== undefined && (collections.length > 0 || workouts.length > 0)
  return (
    <header className="ph-hero" data-kind="pick" data-testid={forGoal ? 'today-for-your-goal' : 'today-ride-something'}>
      <p className="ph-eyebrow">{heading} · Nothing planned</p>
      <h1 className="ph-hero-title">{forGoal ? 'For your goal' : 'Ride something?'}</h1>
      {card.restDay ? (
        <p className="ph-hero-line" data-testid="today-rest-day">
          {rest.title}
          {rest.next !== undefined && (
            <>
              {' · '}
              <Link href={plannedWorkoutPath(rest.next.id)} className="ph-hero-link">
                {nextLine(rest.next, view.today)}
              </Link>
            </>
          )}
        </p>
      ) : (
        <p className="ph-hero-line">{forGoal ? 'Built for what you are training for.' : 'Pick by time, or browse the library.'}</p>
      )}
      {forGoal && card.suggestions.length > 1 && (
        <div className="ph-chips" role="group" aria-label="Your goals">
          {card.suggestions.map((item) => (
            <button key={item.goal} type="button" className="ph-chip" aria-pressed={item.goal === shown.goal} onClick={() => setChosen(item.goal)}>
              {goalTitle[item.goal] ?? item.goal}
            </button>
          ))}
        </div>
      )}
      {forGoal && collections.length > 0 && (
        <div className="ph-pick-row" data-testid="goal-collections">
          {collections.map((collection) => (
            <PickTile key={collection.id} href={libraryPath({ kind: 'collection', id: collection.id })} name={collection.name} detail={`${collection.weeks.length} weeks`}>
              <ProfileChart segments={stripSegments(collection)} label={`${collection.weeks.length} weeks at a glance`} decorative height={36} ceiling={1.05} />
            </PickTile>
          ))}
        </div>
      )}
      <div className="ph-pick-grid" data-testid={forGoal ? 'goal-workouts' : undefined}>
        {(forGoal ? workouts.map((workout) => ({ workout, detail: goalWorkoutDetail(workout, ftp) })) : picks.map((pick) => ({ workout: pick.workout, detail: pick.detail }))).map(({ workout, detail }) => (
          <PickTile key={workout.id} href={libraryPath({ kind: 'workout', id: workout.id })} name={workout.name} detail={detail}>
            <ProfileChart segments={safeSegments(workout, ftp)} label="Workout profile" decorative height={36} ceiling={previewCeiling(safeSegments(workout, ftp), ftp)} gap={10} />
          </PickTile>
        ))}
      </div>
      <div className="ph-hero-actions">
        <Link href="/library" className="ph-ride">
          Browse Library
        </Link>
      </div>
    </header>
  )
}

/** Before the first ride, with no FTP: asked for in the spot the next ride has, since every target is a share of it. */
function FtpHero({ heading }: { heading: string }) {
  return (
    <header className="ph-hero" data-kind="ftp" data-testid="today-first-ride">
      <p className="ph-eyebrow">{heading} · Before your first ride</p>
      <h1 className="ph-hero-title">Set your FTP</h1>
      <p className="ph-hero-line">Every target is a percentage of it.</p>
      <div className="ph-hero-actions">
        <Link href="/profile" className="ph-ride" label="Enter your FTP">
          Enter your FTP
        </Link>
      </div>
    </header>
  )
}

/** A free ride needs no FTP and no plan: it is offered on every Today. */
function FreeRideRow() {
  const launch = useRideLauncher()
  if (launch === null) return null
  return (
    <section className="ph-group" aria-label="Free ride">
      <button type="button" className="ph-row ph-row-button" onClick={() => launch(freeRideWorkout)} data-testid="today-free-ride">
        <span className="ph-row-text">
          <b>Free ride</b>
          <span>Ride as long as you like and shift gears yourself.</span>
        </span>
        <Chev />
      </button>
    </section>
  )
}

/** Under the FTP ask: what the plan has for today, or the Library, as a row of the list. */
function AfterFtp({ card, catalog, view }: { card: TodayCard; catalog: Catalog; view: PlanView }) {
  if (card.kind === 'planned') {
    const workout = libraryWorkoutOf(card.item.entry.workout, catalog)
    return (
      <section className="ph-group" aria-label="Planned for today" data-testid="today-planned">
        <Link href={plannedWorkoutPath(card.item.entry.id)} className="ph-row">
          <span className="ph-row-text">
            <b>{workout.name}</b>
            <span>Planned for today · {plannedSummary(workout, view.library.ftpWatts)}</span>
          </span>
          <Chev />
        </Link>
      </section>
    )
  }
  return (
    <section className="ph-group" aria-label="Ride something" data-testid="today-ride-something">
      <Link href="/library" className="ph-row">
        <span className="ph-row-text">
          <b>Ride something?</b>
          <span>Browse the library, or pick by time.</span>
        </span>
        <Chev />
      </Link>
    </section>
  )
}

function ThisWeek({ week, view, nextEntry }: { week: PlanWeekModel; view: PlanView; nextEntry: PlanEntry | undefined }) {
  const noLoad = showsNoLoadYet(view.state.rides.length > 0, week)
  const total = loadTotal(week.load)
  return (
    <section className="ph-panel" aria-labelledby="week-title" data-testid="today-this-week">
      <div className="ph-section-head">
        <h2 id="week-title">This week</h2>
        <Link href={phonePlanPath(view.today, view.today)} className="ph-section-figure" label={noLoad ? 'This week. No rides yet. Opens Plan' : `This week, ${total}. Opens Plan`}>
          <span data-testid="today-week-total">{noLoad ? 'No rides yet' : total}</span>
        </Link>
      </div>
      <WeekStrip week={week} chosen={view.today} label="The week, day by day" hrefFor={(day) => phonePlanPath(day, view.today)} />
      {noLoad && <p className="ph-footnote">Training load appears after your first ride. Nothing is estimated.</p>}
      {nextEntry !== undefined && (
        <Link href={plannedWorkoutPath(nextEntry.id)} className="ph-next" label={nextLine(nextEntry, view.today)}>
          <span data-testid="today-next">{nextLine(nextEntry, view.today)}</span>
          <Chev />
        </Link>
      )}
    </section>
  )
}

/** The last ride as one row, as the wide Today lists it: its kicker, its name and its figures. Opens the ride. */
function LastRide({ rides, now }: { rides: readonly RideListItem[]; now: Date }) {
  const ride = rides[0]
  if (ride === undefined) {
    return (
      <section className="ph-group" aria-label="Last ride" data-testid="today-recent">
        <p className="ph-empty">No rides yet. Rides you record show here.</p>
      </section>
    )
  }
  return (
    <section className="ph-group" aria-label="Last ride" data-testid="today-recent">
      <Link href={ridePath(ride.id)} className="ph-row">
        <span className="ph-row-text">
          <small className="ph-row-kicker">{lastRideKicker(ride.startedAt)}</small>
          <b>{rideTitle(ride)}</b>
          <span>
            {relativeDayWord(ride.startedAt, now)} · {aheadDetail(clock(ride.durationSeconds), ride.summary.trainingStressScore, ride.ending === 'completed' ? 'done' : null)}
          </span>
        </span>
        <Chev />
      </Link>
    </section>
  )
}

/**
 * Today on a phone, Direction B: the next ride is the page. The workout planned for today fills the top
 * on the brand blue with its name, figures and profile and one big Ride button (with nothing planned it
 * offers something to ride; with no FTP it asks for one); under it come the week as a strip of days and the
 * last ride.
 */
export function TodayPhone({
  card,
  rest,
  week,
  nextEntry,
  firstRide,
  view,
}: {
  card: TodayCard
  rest: RestDay
  week: PlanWeekModel
  nextEntry: PlanEntry | undefined
  firstRide: boolean
  view: PlanView
}) {
  const catalog = view.catalog!
  const heading = dayHeading(view.today, false)
  // The hero is the next workout still to ride: today's, or else the first one after today.
  const upNext = card.kind === 'planned' ? card.item.entry : upNextEntry(view.state.plan, view.today, view.state.deletedRides)
  const note = card.kind === 'nothingPlanned' && card.restDay ? rest.title : null
  return (
    <>
      {firstRide ? (
        <FtpHero heading={heading} />
      ) : upNext !== undefined ? (
        <PlannedHero entry={upNext} view={view} kicker={upNextKicker(upNext.day, view.today)} note={note} />
      ) : card.kind === 'nothingPlanned' ? (
        <PickHero card={card} rest={rest} picks={quickPicks(catalog)} catalog={catalog} view={view} heading={heading} />
      ) : null}
      <div className="ph-sheet">
        <FreeRideRow />
        {firstRide && <AfterFtp card={card} catalog={catalog} view={view} />}
        <ThisWeek week={week} view={view} nextEntry={!firstRide && nextEntry?.id === upNext?.id ? undefined : nextEntry} />
        <LastRide rides={view.state.rideItems} now={view.now} />
      </div>
    </>
  )
}
