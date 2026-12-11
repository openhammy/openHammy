import { useSyncExternalStore } from 'react'
import {
  type Catalog,
  type LibraryWorkout,
  type PlanEntry,
  type PlanWeekModel,
  type Rider,
  aheadDetail,
  buildWeek,
  clock,
  currentFtp,
  comingUpEntries,
  daysUntilWord,
  dayDate,
  ftpChange,
  ftpChartEntries,
  greetingText,
  libraryWorkoutOf,
  plannedDuration,
  plannedFromLibrary,
  plannedStress,
  plannedSummary,
  restDay,
  showsNoLoadYet,
  suggestedFill,
  todayCard,
  upNextEntry,
  upNextKicker,
  weekStanding,
  weekTotal,
  weekZoneSeconds,
  weeksLoad,
  type WeekLoad,
  type FtpEntry,
  freeRideWorkout,
} from '@openhammy/domain'
import type { RideListItem } from '@openhammy/domain/rideRows'
import { partWord, rideTitle, rowSubtitle } from '@openhammy/domain/rideWording'
import { dayAndMonth, weekdayDayMonth } from '@openhammy/domain/shortDates'
import { useRideWorkouts } from '../history/useRideWorkouts'
import { ProfileChart, previewCeiling, zoneFill } from '../library/ProfileChart'
import { safeSegments } from '../library/WorkoutCard'
import { libraryPath } from '../library/routes'
import { plannedWorkoutPath } from '../plan/planRoutes'
import type { PlanView } from '../plan/usePlan'
import { ProfileScope, useProfileState } from '../profile/profile-context'
import { useRideHost, useRideLauncher } from '../ride/RideProvider'
import { ridePath, trainingLoadPath } from '../router'
import { TileIcon } from '../ui/TileIcon'
import { rowTint } from '../ui/colors'
import { Link, MoreMenu } from './TodayPhone'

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

// MARK: The hero

/** What the trainer line under Ride says: the browser can pair one when you ride, or why it can't. Nothing where riding isn't offered. */
function useTrainerLine(): string | null {
  const host = useRideHost()
  const state = useSyncExternalStore(
    host?.subscribe ?? noSubscribe,
    host?.getState ?? (() => null),
  )
  if (host === null || state === null) return null
  return state.support.available ? 'Bluetooth ready · you choose your trainer when you ride' : state.support.message
}
const noSubscribe = (): (() => void) => () => undefined

/** Today's header on the brand blue: the greeting, then the next workout with its profile, the Ride button and the trainer line. */
function Hero({ rider, view, upNext, note }: { rider: Rider; view: PlanView; upNext: PlanEntry | undefined; note: string | null }) {
  const launch = useRideLauncher()
  const trainer = useTrainerLine()
  const ftp = view.library.ftpWatts
  const when = view.now
  const workout = upNext === undefined ? null : libraryWorkoutOf(upNext.workout, view.catalog)
  const segments = workout === null ? [] : safeSegments(workout, ftp)
  const details = upNext === undefined ? '/library' : plannedWorkoutPath(upNext.id)
  return (
    <header className="tw-hero" data-kind={workout === null ? 'nothing' : 'planned'} data-testid={workout === null ? 'today-nothing-planned' : 'today-planned'}>
      <div className="tw-hero-text">
        <div className="tw-hero-head">
        <h1 className="tw-greeting">{greetingText(when, rider.name)}</h1>
        <p className="tw-kicker">{upNext === undefined ? 'Nothing planned' : upNextKicker(upNext.day, view.today)}</p>
        <h2 className="tw-hero-title">{workout === null ? 'Ride something?' : workout.name}</h2>
        <p className="tw-hero-line">{workout === null ? 'Pick one of the suggestions below, or browse the library.' : plannedSummary(workout, ftp)}</p>
        {note !== null && (
          <p className="tw-hero-note" data-testid="today-rest-day">
            {note}
          </p>
        )}
        </div>
        <div className="tw-hero-foot">
        <div className="tw-hero-actions">
          {workout !== null && upNext !== undefined && launch !== null ? (
            <button type="button" className="ph-ride" onClick={() => launch(workout, upNext.id)} data-testid="today-ride">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M7 4.6v14.8a1 1 0 0 0 1.5.86l12-7.4a1 1 0 0 0 0-1.72l-12-7.4A1 1 0 0 0 7 4.6Z" />
              </svg>
              Ride
            </button>
          ) : (
            <Link href={details} className="ph-ride">
              {workout === null ? 'Browse Library' : 'Details'}
            </Link>
          )}
          {workout !== null && upNext !== undefined && <MoreMenu entry={upNext} name={workout.name} />}
          {launch !== null && (
            <button type="button" className="ph-ride ph-ride-quiet" onClick={() => launch(freeRideWorkout)} data-testid="today-free-ride">
              Free ride
            </button>
          )}
        </div>
        <p className="tw-hero-status">
          <span>{trainer ?? (workout !== null && ftp === null ? 'No FTP yet' : '')}</span>
          {ftp !== null && <span>FTP {ftp} W</span>}
        </p>
        </div>
      </div>
      {workout !== null && (
        <div className="tw-hero-chart" data-testid="today-profile">
          <ProfileChart segments={segments} label="Workout profile" decorative height={150} ceiling={previewCeiling(segments, ftp)} ftpWatts={ftp} showFtpLine={ftp !== null} gap={6} />
        </div>
      )}
    </header>
  )
}

// MARK: Ride tiles

interface TileBadge {
  readonly text: string
  readonly tone: 'plain' | 'done' | 'warn'
}

/**
 * One ride in Coming up or Recent rides: its profile as tall as the tile allows, the day above its name, and the duration, TSS and a
 * pill under it. A suggestion is the same tile in black and white, labelled as one.
 */
function RideTile({
  href,
  kicker,
  title,
  figures,
  badge,
  workout,
  ftp,
  suggestion = false,
}: {
  href: string
  kicker: string
  title: string
  figures: string
  badge: TileBadge | null
  workout: LibraryWorkout | null
  ftp: number | null
  suggestion?: boolean
}) {
  const segments = workout === null ? [] : safeSegments(workout, ftp)
  return (
    <li className={suggestion ? 'tw-tile suggested' : 'tw-tile'} data-testid={suggestion ? 'today-suggestion' : undefined}>
      <Link href={href} className="tw-tile-link">
        <span className="tw-thumb" aria-hidden="true">
          {workout === null ? <span className="tw-thumb-none" /> : <ProfileChart segments={segments} label="Workout profile" decorative height={96} ceiling={previewCeiling(segments, ftp)} gap={8} />}
        </span>
        <span className="tw-tile-text">
          <small className="tw-tile-kicker">{suggestion ? 'Suggested' : kicker}</small>
          <b>{title}</b>
          <span className="tw-tile-figures">
            <span>{figures}</span>
            {badge !== null && <em className={`tw-pill ${badge.tone}`}>{badge.text}</em>}
          </span>
        </span>
      </Link>
    </li>
  )
}

function SectionHead({ id, title, link }: { id: string; title: string; link?: { href: string; text: string } }) {
  return (
    <div className="tw-head">
      <h2 id={id} className="tw-label">
        {title}
      </h2>
      {link !== undefined && (
        <Link href={link.href} className="tw-link">
          {link.text}
        </Link>
      )}
    </div>
  )
}

/** The next planned rides after the hero's, then, only as many as are needed to fill the card, suggestions from the Library in black and white. */
function ComingUp({ view, hero }: { view: PlanView; hero: PlanEntry | undefined }) {
  const catalog = view.catalog!
  const ftp = view.library.ftpWatts
  const planned = comingUpEntries(view.state.plan, view.today, view.state.deletedRides, hero?.id)
  const taken = [...(hero === undefined ? [] : [hero]), ...planned].map((entry) => entry.workout.id)
  const fill = suggestedFill(catalog, view.state.goals, taken, planned.length)
  return (
    <section className="tw-section tw-coming" aria-labelledby="coming-title" data-testid="today-coming-up">
      <SectionHead id="coming-title" title="Coming up" link={{ href: '/plan', text: 'Plan' }} />
      <ul className="tw-tiles">
        {planned.map((entry) => {
          const workout = libraryWorkoutOf(entry.workout, catalog)
          return (
            <RideTile
              key={entry.id}
              href={plannedWorkoutPath(entry.id)}
              kicker={weekdayDayMonth(dayDate(entry.day))}
              title={workout.name}
              figures={aheadDetail(plannedDuration(entry.workout, catalog), plannedStress(entry.workout, ftp))}
              badge={{ text: daysUntilWord(entry.day, view.today), tone: 'plain' }}
              workout={workout}
              ftp={ftp}
            />
          )
        })}
        {fill.map((workout) => {
          const planned = plannedFromLibrary(workout)
          return (
            <RideTile
              key={workout.id}
              href={libraryPath({ kind: 'workout', id: workout.id })}
              kicker="Suggested"
              title={workout.name}
              figures={aheadDetail(plannedDuration(planned, catalog), plannedStress(planned, ftp))}
              badge={null}
              workout={workout}
              ftp={ftp}
              suggestion
            />
          )
        })}
      </ul>
    </section>
  )
}

/** The last three rides, each with the workout's profile it was ridden from. */
function Recent({ rider, rides }: { rider: Rider; rides: readonly RideListItem[] }) {
  const workouts = useRideWorkouts(rider.id)
  const recent = rides.slice(0, 3)
  return (
    <section className="tw-section tw-recent" aria-labelledby="recent-title" data-testid="today-recent">
      <SectionHead id="recent-title" title="Recent rides" link={{ href: '/history', text: 'History' }} />
      {recent.length === 0 ? (
        <div className="tw-card tw-empty">
          <span className="icon-tile" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 8v4l3 2" />
            </svg>
          </span>
          <p>Rides from the app will show here.</p>
        </div>
      ) : (
        <ul className="tw-tiles">
          {recent.map((ride) => {
            const stop = rowSubtitle(ride).find((part) => part.kind !== 'duration')
            const badge: TileBadge | null = stop !== undefined ? { text: partWord(stop), tone: 'warn' } : ride.ending === 'completed' ? { text: 'done', tone: 'done' } : null
            return (
              <RideTile
                key={ride.id}
                href={ridePath(ride.id)}
                kicker={weekdayDayMonth(ride.startedAt)}
                title={rideTitle(ride)}
                figures={aheadDetail(clock(ride.durationSeconds), ride.summary.trainingStressScore)}
                badge={badge}
                workout={workouts.find(ride.workoutId)}
                ftp={ride.ftpWatts ?? workouts.ftpWatts}
              />
            )
          })}
        </ul>
      )}
    </section>
  )
}

// MARK: The week and FTP

/** The label under a week: its Monday's day, with the month where the month changes (and on the first). */
function weekLabel(weeks: readonly WeekLoad[], index: number): string {
  const date = dayDate(weeks[index]!.start)
  const previous = index === 0 ? null : dayDate(weeks[index - 1]!.start)
  return previous === null || previous.getMonth() !== date.getMonth() ? dayAndMonth(date) : String(date.getDate())
}

/** The last eight weeks as bars: what was ridden over what the plan had, this week outlined and still filling. */
function WeeksChart({ weeks }: { weeks: readonly WeekLoad[] }) {
  const tallest = Math.max(1, ...weeks.map((week) => Math.max(week.ridden, week.planned ?? 0)))
  return (
    <ul className="tw-weeks" aria-label="The last weeks, oldest first">
      {weeks.map((week, index) => {
        const label = `Week of ${dayAndMonth(dayDate(week.start))}: ${Math.round(week.ridden)} TSS${week.planned === null ? '' : ` of ${Math.round(week.planned)} planned`}`
        return (
          <li key={week.start} className={week.isCurrent ? 'current' : undefined} aria-label={label} title={label}>
            <span className="tw-week-track">
              {week.planned !== null && <i className="tw-week-plan" style={{ height: `${(week.planned / tallest) * 100}%` }} />}
              {week.ridden > 0 && <i className="tw-week-done" style={{ height: `${Math.max(3, (week.ridden / tallest) * 100)}%` }} />}
            </span>
            <small aria-hidden="true">{weekLabel(weeks, index)}</small>
          </li>
        )
      })}
    </ul>
  )
}

/** This week's ridden load against what is planned, the last weeks as bars, and where the plan stands. Opens the Plan on this week. */
function WeeklyTss({ week, view }: { week: PlanWeekModel; view: PlanView }) {
  const total = weekTotal(week.load)
  const noLoad = showsNoLoadYet(view.state.rides.length > 0, week)
  const standing = weekStanding(week.load)
  const weeks = weeksLoad(view.inputs, view.today)
  return (
    <section className="tw-section tw-week" aria-labelledby="week-title" data-testid="today-this-week">
      <SectionHead id="week-title" title="Weekly TSS" link={{ href: trainingLoadPath, text: 'Training load' }} />
      <div className="tw-card">
        <Link href="/plan" className="week-link" label={noLoad ? 'This week. No rides yet. Opens Plan' : `This week, ${total.ridden} ${total.rest}. Opens Plan`}>
          <p className="tw-week-total">
            {noLoad || week.load.rides === 0 ? (
              <span className="muted">No rides yet</span>
            ) : (
              <>
                <b data-testid="today-week-total">
                  {total.ridden} <span className="muted">{total.rest}</span>
                </b>
                <span className="muted"> this week</span>
              </>
            )}
          </p>
          <WeeksChart weeks={weeks} />
        </Link>
        {noLoad ? (
          <p className="muted tw-note">Training load appears after your first ride. Nothing is estimated.</p>
        ) : (
          standing.detail !== null && (
            <p className="tw-standing">
              {standing.behind && <em className="tw-pill warn">Behind plan</em>}
              <span className="muted">{standing.detail}</span>
            </p>
          )
        )}
      </div>
    </section>
  )
}

/** A line through every FTP entry, oldest first: how FTP has moved, with no axes. */
function FtpLine({ entries }: { entries: readonly FtpEntry[] }) {
  const times = entries.map((entry) => new Date(entry.date).getTime())
  const watts = entries.map((entry) => entry.watts)
  const start = Math.min(...times)
  const span = Math.max(Math.max(...times) - start, 1)
  const low = Math.min(...watts) - 10
  const high = Math.max(...watts) + 10
  const x = (time: number): number => 4 + ((time - start) / span) * 392
  const y = (value: number): number => 6 + (1 - (value - low) / (high - low)) * 48
  const path = entries.map((entry, index) => `${index === 0 ? 'M' : 'L'}${x(times[index]!)},${y(entry.watts)}`).join('')
  return (
    <svg className="tw-ftp-line" viewBox="0 0 400 60" preserveAspectRatio="none" aria-hidden="true">
      <path d={path} fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

const hours = (seconds: number): string => {
  const minutes = Math.round(seconds / 60)
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')} h`
}

/** The rider's FTP and how it moved, and the time in each zone the week's plan asks for as one bar. */
function FtpCard({ week, view }: { week: PlanWeekModel; view: PlanView }) {
  const { ftp } = useProfileState()
  // The newest entry of the rider's history, as Profile shows it; the Library's FTP until the history has loaded.
  const watts = currentFtp(ftp)?.watts ?? view.library.ftpWatts
  const chart = ftpChartEntries(ftp)
  const [delta, since] = (ftpChange(chart) ?? '').split(' since ')
  const zones = weekZoneSeconds(week, view.catalog, watts)
  const total = zones?.reduce((sum, value) => sum + value, 0) ?? 0
  const shares = zones === null ? [] : zones.flatMap((value, index) => (value > 0 ? [{ zone: index + 1, value, percent: Math.round((value / total) * 100) }] : []))
  return (
    <section className="tw-section tw-ftp" aria-labelledby="ftp-today-title" data-testid="today-ftp">
      <SectionHead id="ftp-today-title" title="FTP" link={{ href: '/profile', text: 'Profile' }} />
      <div className="tw-card">
        <p className="tw-ftp-head">
          <b data-testid="today-ftp-value">{watts === null ? 'Not set' : `${watts} W`}</b>
          {delta !== '' && <em className="tw-pill done">{delta}</em>}
          {since !== undefined && <span className="muted tw-ftp-since">since {since}</span>}
        </p>
        {chart.length >= 2 ? <FtpLine entries={chart} /> : <p className="muted tw-note">{watts === null ? 'Enter your FTP on Profile.' : 'Each new FTP adds a point to its history.'}</p>}
        <div className="tw-zones" data-testid="today-zones">
          <p className="tw-zones-head">
            <b>Time in zone</b>
            <span className="muted">{shares.length === 0 ? 'Nothing planned this week' : `This week’s plan · ${hours(total)}`}</span>
          </p>
          <div className="tw-zone-bar" role="img" aria-label={shares.length === 0 ? 'No planned time in zone this week' : `Planned time in zone this week: ${shares.map((share) => `Z${share.zone} ${share.percent}%`).join(', ')}`}>
            {shares.map((share) => (
              <i key={share.zone} style={{ flexGrow: share.value, background: zoneFill(share.zone) }} />
            ))}
          </div>
          {shares.length > 0 && (
            <ul className="tw-zone-legend" aria-hidden="true">
              {shares.map((share) => (
                <li key={share.zone}>
                  <i style={{ background: zoneFill(share.zone) }} />
                  Z{share.zone} {share.percent}%
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  )
}

// MARK: The page

/** Today when it is loading or could not load, under the hero's greeting. */
function Message({ rider, view }: { rider: Rider; view: PlanView }) {
  const failed = view.state.status === 'failed' || view.catalogFailed
  return (
    <>
      <header className="tw-hero" data-kind="message">
        <div className="tw-hero-text">
          <h1 className="tw-greeting">{greetingText(view.now, rider.name)}</h1>
        </div>
      </header>
      <div className="tw-sheet">
        {failed ? (
          <section className="card empty-card" aria-label="Today couldn't be loaded">
            <h2>Couldn&apos;t load Today</h2>
            <p className="muted" role="alert">
              {view.state.error ?? "The curated workouts didn't load. Check your connection and try again."}
            </p>
            <div className="empty-actions">
              <button
                type="button"
                className="btn btn-primary btn-small"
                onClick={() => {
                  view.retryCatalog()
                  view.reload()
                }}
              >
                Try again
              </button>
            </div>
          </section>
        ) : (
          <p className="muted" role="status">
            Loading your day…
          </p>
        )}
      </div>
    </>
  )
}

/**
 * Today on a computer or an iPad (the phone has its own, TodayPhone.tsx): the blue hero with the next workout, and under it the cards
 * in two columns whose tops line up: Coming up and Recent rides on the left, the week's TSS and FTP on the right. Where the width
 * is one column the order is the hero, Coming up, the week and FTP side by side, then Recent rides.
 */
export function TodayWide({ rider, view }: { rider: Rider; view: PlanView }) {
  if (!view.ready) return <Message rider={rider} view={view} />
  const catalog: Catalog = view.catalog!
  const week = buildWeek(view.inputs, view.today)
  const card = todayCard(week, view.state.goals, catalog)
  const rest = restDay(week, view.state.plan, view.state.deletedRides)
  // The hero is the next workout still to ride: today's, or else the first one after today.
  const upNext = card.kind === 'planned' ? card.item.entry : upNextEntry(view.state.plan, view.today, view.state.deletedRides)
  // A rest day is said in the hero only where it has no workout of its own to show: with tomorrow's up next, its kicker already says when.
  const note = card.kind === 'nothingPlanned' && card.restDay && (rest.isDone || upNext === undefined) ? rest.title : null
  const firstRide = view.state.rides.length === 0 && view.library.ftpWatts === null
  return (
    <ProfileScope rider={rider}>
      <div className="tw-today">
        <Hero rider={rider} view={view} upNext={upNext} note={note} />
        <div className="tw-sheet">
          {firstRide && <FirstRideChecklist />}
          <div className="tw-body">
            <ComingUp view={view} hero={upNext} />
            <WeeklyTss week={week} view={view} />
            <Recent rider={rider} rides={view.state.rideItems} />
            <FtpCard week={week} view={view} />
          </div>
        </div>
      </div>
    </ProfileScope>
  )
}
