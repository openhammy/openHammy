import './history.css'
import { type ReactNode, useState } from 'react'
import { useServices } from '../app-context'
import type { Rider } from '@openhammy/domain'
import type { RideListItem } from '@openhammy/domain/rideRows'
import { partWord, rideTitle, rowSubtitle } from '@openhammy/domain/rideWording'
import { loadText } from '@openhammy/domain/rideWording'
import { dayColumn, defaultWeekCount, groupByWeek, weekTitle, weeklyLoad } from '@openhammy/domain/weeklyLoad'
import { usePage, ridePath } from '../router'
import { usePulse } from '../sync/pulse'
import { Icon } from '../ui/Icon'
import { PhoneEmpty } from '../ui/PhoneParts'
import { usePhone, useWide } from '../ui/useMediaQuery'
import { WeeklyTssCard } from './WeeklyTssCard'
import { describeHistoryError } from './errors'
import { Glyph } from './glyphs'
import { HistoryPhone } from './HistoryPhone'
import { HistoryWide } from './HistoryWide'
import { Unreadable, Waiting } from './HistoryNotes'
import { followInApp } from './links'
import { useLoad } from './useLoad'

/**
 * History: the rider's rides by week, newest first, under the weekly load card. On a phone it is the month's totals, a calendar and
 * the month's rides as rows with their profiles (HistoryPhone.tsx). On a wide screen (a computer, an iPad in landscape) those rows are
 * a column beside the ride that is chosen in it, the newest until one is (HistoryWide.tsx).
 */
export function HistoryPage({
  rider,
  now,
  routedRide = null,
}: {
  rider: Rider
  now?: Date
  /** The ride a ride's own address (`/history/<id>`) names: on a wide screen it is chosen in the list. */
  routedRide?: string | null
}) {
  const { history } = useServices()
  const [mountedAt] = useState(() => now ?? new Date())
  const [state, retry, refresh] = useLoad(() => history.listRides(rider.id), [history, rider.id])
  // Rides that finished uploading, or were ridden on another device, show up without a visit.
  usePulse(refresh)
  const wide = useWide()
  const phone = usePhone()

  if (wide) return <HistoryWide rider={rider} state={state} retry={retry} refresh={refresh} now={mountedAt} routedRide={routedRide} />

  return (
    <>
      <header className="page-head history-bar">
        <h1>History</h1>
      </header>
      {state.status === 'loading' && (
        <p className="muted" role="status">
          Loading rides…
        </p>
      )}
      {state.status === 'failed' && (
        <section className="card" aria-label="Rides couldn't be loaded">
          <div className="empty-state" role="alert">
            <span className="icon-tile">
              <Icon name="history" />
            </span>
            <p>
              <b>Rides couldn&apos;t be loaded</b>
              {describeHistoryError(state.error)}
            </p>
            <button type="button" className="btn btn-primary btn-small" onClick={retry}>
              Try again
            </button>
          </div>
        </section>
      )}
      {state.status === 'loaded' && phone && state.value.rides.length > 0 && (
        <>
          <Waiting count={state.value.waiting} />
          <HistoryPhone rider={rider} rides={state.value.rides} now={mountedAt} />
          <Unreadable count={state.value.unreadable} />
        </>
      )}
      {state.status === 'loaded' && phone && state.value.rides.length === 0 && (
        <>
          <Waiting count={state.value.waiting} />
          <PhoneEmpty icon="history" title="No rides yet" href="/library" action="Ride something" testId="history-empty">
            Rides you record show here with their training load. Load is never estimated.
          </PhoneEmpty>
          <Unreadable count={state.value.unreadable} />
        </>
      )}
      {state.status === 'loaded' && !phone && <Rides rides={state.value.rides} unreadable={state.value.unreadable} waiting={state.value.waiting} now={mountedAt} />}
    </>
  )
}

function Rides({ rides, unreadable, waiting, now }: { rides: readonly RideListItem[]; unreadable: number; waiting: number; now: Date }) {
  const weeks = groupByWeek(rides, (ride) => ride.startedAt)
  return (
    <>
      <Waiting count={waiting} />
      {rides.length === 0 ? (
        <section className="card" aria-label="No rides yet" data-testid="history-empty">
          <div className="empty-state tall">
            <span className="icon-tile">
              <Icon name="history" />
            </span>
            <p>
              <b>No rides yet</b>
              Rides you record show here with their training load. Load is never estimated.
            </p>
          </div>
        </section>
      ) : (
        <WeeklyTssCard
          weeks={weeklyLoad(
            rides.map((ride) => ({ startedAt: ride.startedAt, trainingStress: ride.summary.trainingStressScore })),
            now,
            defaultWeekCount,
          )}
        />
      )}
      {weeks.map((week) => (
        <section key={week.start.getTime()} className="week" aria-labelledby={`week-${week.start.getTime()}`}>
          <h2 id={`week-${week.start.getTime()}`} className="week-title">
            {weekTitle(week.start, now)}
          </h2>
          <ul className="ride-list">
            {week.rides.map((ride) => (
              <li key={ride.id}>
                <RideRow ride={ride} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      <Unreadable count={unreadable} />
    </>
  )
}

function RideRow({ ride }: { ride: RideListItem }) {
  const { go } = usePage()
  const path = ridePath(ride.id)
  const date = dayColumn(ride.startedAt)
  const stress = ride.summary.trainingStressScore
  const parts = rowSubtitle(ride)
  return (
    <a className="ride-row" href={path} onClick={(event) => followInApp(event, path, go)}>
      <span className="ride-date">
        <small>{date.weekday}</small>
        <b>{date.day}</b>
      </span>
      <span className="ride-main">
        <b>{rideTitle(ride)}</b>
        <span className="ride-sub">
          {parts.map(
            (part, index): ReactNode => (
              <span key={part.kind} className={part.kind === 'endedEarly' || part.kind === 'recovered' ? 'warn' : undefined}>
                {index > 0 && ' · '}
                {partWord(part)}
              </span>
            ),
          )}
        </span>
      </span>
      <span className="ride-load">
        {stress === null ? (
          <b className="none" aria-label="No TSS">
            —
          </b>
        ) : (
          <b>{loadText(stress)}</b>
        )}
        <small>TSS</small>
      </span>
      <span className="ride-chevron">
        <Glyph name="chevron" size={18} />
      </span>
    </a>
  )
}
