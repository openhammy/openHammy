import './today.css'
import { type Rider, buildWeek, dateLine, greetingText, nextEntry, quickPicks, restDay, todayCard } from '@openhammy/domain'
import { usePlanView } from '../plan/usePlan'
import { FirstRideChecklist, ForYourGoal, NextLine, PlannedCard, RecentRides, RestDayCard, RideSomething, ThisWeekCard } from './TodayCards'
import { nextLine } from '@openhammy/domain'
import { TodayPhone, TodayPhoneMessage } from './TodayPhone'
import { useDesktop, usePhone } from '../ui/useMediaQuery'

/**
 * Today for the rider riding now: a greeting (in the coloured header on a phone and an iPad), what to do before the first ride,
 * then the workout the plan puts on today (or a rest day and what to ride instead), this week's load and
 * the last rides. Riding comes in a later phase, so no card has a Ride button.
 */
export function TodayPage({ rider, now }: { rider: Rider; now?: Date }) {
  const view = usePlanView(rider, now)
  const when = view.now
  const desktop = useDesktop()
  const phone = usePhone()

  if (phone) {
    if (!view.ready) {
      const failed = view.state.status === 'failed' || view.catalogFailed
      return (
        <TodayPhoneMessage
          failed={failed}
          error={view.state.error}
          onRetry={() => {
            view.retryCatalog()
            view.reload()
          }}
        />
      )
    }
    const week = buildWeek(view.inputs, view.today)
    return (
      <TodayPhone
        card={todayCard(week, view.state.goals, view.catalog!)}
        rest={restDay(week, view.state.plan, view.state.deletedRides)}
        week={week}
        nextEntry={nextEntry(view.state.plan, view.today, view.state.deletedRides)}
        firstRide={view.state.rides.length === 0 && view.library.ftpWatts === null}
        view={view}
      />
    )
  }

  let main: React.ReactNode
  let side: React.ReactNode
  // On a computer what to set up first is one line across the page, over both columns.
  let notice: React.ReactNode
  if (!view.ready) {
    main =
      view.state.status === 'failed' || view.catalogFailed ? (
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
      )
  } else {
    const catalog = view.catalog!
    const week = buildWeek(view.inputs, view.today)
    const card = todayCard(week, view.state.goals, catalog)
    const rest = restDay(week, view.state.plan, view.state.deletedRides)
    const next = nextEntry(view.state.plan, view.today, view.state.deletedRides)
    const firstRide = view.state.rides.length === 0 && view.library.ftpWatts === null
    notice = desktop && firstRide ? <FirstRideChecklist /> : null
    main = (
      <>
        {!desktop && firstRide && <FirstRideChecklist />}
        {card.kind === 'planned' && <PlannedCard item={card.item} view={view} />}
        {card.kind === 'nothingPlanned' && (
          <>
            {card.restDay && <RestDayCard rest={rest} today={view.today} />}
            {card.suggestions.length > 0 ? <ForYourGoal suggestions={card.suggestions} catalog={catalog} view={view} /> : <RideSomething picks={quickPicks(catalog)} view={view} />}
          </>
        )}
      </>
    )
    side = (
      <>
        <ThisWeekCard week={week} view={view}>
          {next !== undefined && <NextLine entryId={next.id} text={nextLine(next, view.today)} />}
        </ThisWeekCard>
        <RecentRides rides={view.state.rideItems} />
      </>
    )
  }

  return (
    <>
      <header className="page-head today-hero">
        <p className="sub">{dateLine(when)}</p>
        <h1>{greetingText(when, rider.name)}</h1>
      </header>
      {notice}
      <div className="today-grid">
        <div className="today-main">{main}</div>
        <div className="today-side">{side}</div>
      </div>
    </>
  )
}
