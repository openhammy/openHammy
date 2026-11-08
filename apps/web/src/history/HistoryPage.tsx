import './history.css'
import { type ReactNode, useState } from 'react'
import { useServices } from '../app-context'
import type { Rider } from '@openhammy/domain'
import type { RideListItem } from '@openhammy/domain/rideRows'
import { rideTitle, rowSubtitle } from '@openhammy/domain/rideWording'
import { loadText } from '@openhammy/domain/rideWording'
import { dayColumn, groupByWeek, weekTitle, weeklyLoad } from '@openhammy/domain/weeklyLoad'
import { usePage, ridePath } from '../router'
import { Icon } from '../ui/Icon'
import { WeeklyTssCard } from './WeeklyTssCard'
import { describeHistoryError } from './errors'
import { Glyph } from './glyphs'
import { followInApp } from './links'
import { useLoad } from './useLoad'

/** History: the weekly load card, then the rider's rides by week, newest first. */
export function HistoryPage({ rider, now }: { rider: Rider; now?: Date }) {
  const { history } = useServices()
  const [mountedAt] = useState(() => now ?? new Date())
  const [state, retry] = useLoad(() => history.listRides(rider.id), [history, rider.id])

  return (
    <>
      <header className="page-head">
        <p className="sub">Rides</p>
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
      {state.status === 'loaded' && (
        <Rides rides={state.value.rides} unreadable={state.value.unreadable} now={mountedAt} />
      )}
    </>
  )
}

function Rides({ rides, unreadable, now }: { rides: readonly RideListItem[]; unreadable: number; now: Date }) {
  const weeks = groupByWeek(rides, (ride) => ride.startedAt)
  return (
    <>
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
      {unreadable > 0 && (
        <p className="muted small" data-testid="history-unreadable">
          {unreadable === 1
            ? '1 ride was saved by a newer version of openHammy than this page understands, so it is not shown.'
            : `${unreadable} rides were saved by a newer version of openHammy than this page understands, so they are not shown.`}
        </p>
      )}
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
          {parts.map((part, index): ReactNode => {
            const text = part.kind === 'duration' ? part.text : part.kind === 'endedEarly' ? 'Ended early' : part.kind === 'recovered' ? 'Recovered' : 'Simulated'
            return (
              <span key={part.kind} className={part.kind === 'endedEarly' || part.kind === 'recovered' ? 'warn' : undefined}>
                {index > 0 && ' · '}
                {text}
              </span>
            )
          })}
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
