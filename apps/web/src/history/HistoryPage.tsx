import './history.css'
import { type ReactNode, useState } from 'react'
import { useServices } from '../app-context'
import type { Rider } from '@openhammy/domain'
import type { RideListItem } from '@openhammy/domain/rideRows'
import { partWord, rideTitle, rowSubtitle } from '@openhammy/domain/rideWording'
import { loadText } from '@openhammy/domain/rideWording'
import { type RideWeek, dayColumn, defaultWeekCount, groupByWeek, weekTitle, weeklyLoad } from '@openhammy/domain/weeklyLoad'
import { type RowSelection, stepInList, useSelection, useSelectionKeys } from '../nav/selection'
import { usePage, ridePath } from '../router'
import { usePulse } from '../sync/pulse'
import { SegmentedControl } from '../ui/controls/SegmentedControl'
import { Icon } from '../ui/Icon'
import { PhoneEmpty } from '../ui/PhoneParts'
import { useDesktop, usePhone } from '../ui/useMediaQuery'
import { WeeklyTssCard } from './WeeklyTssCard'
import { describeHistoryError } from './errors'
import { Glyph } from './glyphs'
import { HistoryPhone } from './HistoryPhone'
import { followInApp } from './links'
import { RideInspector } from './RideInspector'
import { useLoad } from './useLoad'

/** How many weeks the chart can show on a computer; the app's eight is the middle one. */
const weekCounts = [4, defaultWeekCount, 26] as const

/**
 * History: the weekly load card, then the rider's rides by week, newest first. On a computer
 * (styles/desktop.css) the rides are a table, and the page's bar chooses how many weeks the chart shows;
 * a ride that is clicked there is picked for the inspector (RideInspector.tsx) and named in the address
 * (`?ride=`), and its page is one more click away.
 */
export function HistoryPage({ rider, now }: { rider: Rider; now?: Date }) {
  const { history } = useServices()
  const [mountedAt] = useState(() => now ?? new Date())
  const [state, retry, refresh] = useLoad(() => history.listRides(rider.id), [history, rider.id])
  // Rides that finished uploading, or were ridden on another device, show up without a visit.
  usePulse(refresh)
  const desktop = useDesktop()
  const phone = usePhone()
  const [weekCount, setWeekCount] = useState<number>(defaultWeekCount)
  const selection = useSelection('ride', desktop)
  const picked = state.status === 'loaded' ? state.value.rides.find((ride) => ride.id === selection.id) : undefined

  return (
    <>
      <header className="page-head history-bar">
        <h1>History</h1>
        {desktop && (
          <SegmentedControl
            label="Weeks in the chart"
            segments={weekCounts.map((count) => ({ value: String(count), label: `${count} weeks` }))}
            value={String(weekCount)}
            onChange={(value) => setWeekCount(Number(value))}
          />
        )}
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
      {state.status === 'loaded' && !phone && (
        <Rides rides={state.value.rides} unreadable={state.value.unreadable} waiting={state.value.waiting} now={mountedAt} weekCount={desktop ? weekCount : defaultWeekCount} table={desktop} selection={desktop ? selection : undefined} />
      )}
      {picked !== undefined && <RideInspector key={picked.id} rider={rider} ride={picked} onClose={selection.clear} />}
    </>
  )
}

/** Rides saved on this device that the server doesn't have yet. */
function Waiting({ count }: { count: number }) {
  if (count === 0) return null
  return (
    <p className="muted small" role="status" data-testid="history-waiting">
      {count === 1
        ? '1 ride is saved on this device and waiting to upload. It shows here once openHammy can be reached.'
        : `${count} rides are saved on this device and waiting to upload. They show here once openHammy can be reached.`}
    </p>
  )
}

/** Rides written by a newer version of openHammy than this page understands. */
function Unreadable({ count }: { count: number }) {
  if (count === 0) return null
  return (
    <p className="muted small" data-testid="history-unreadable">
      {count === 1
        ? '1 ride was saved by a newer version of openHammy than this page understands, so it is not shown.'
        : `${count} rides were saved by a newer version of openHammy than this page understands, so they are not shown.`}
    </p>
  )
}

function Rides({
  rides,
  unreadable,
  waiting,
  now,
  weekCount,
  table,
  selection,
}: {
  rides: readonly RideListItem[]
  unreadable: number
  waiting: number
  now: Date
  weekCount: number
  table: boolean
  selection: RowSelection | undefined
}) {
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
            weekCount,
          )}
        />
      )}
      {table && weeks.length > 0 && <RideTable weeks={weeks} now={now} selection={selection} />}
      {!table && weeks.map((week) => (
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

/**
 * The rides as a table, a group of rows a week: the day, the ride (its link), how it ended, its length and its TSS.
 * A click on a row picks its ride for the inspector, a click on the one that is picked opens its page, and Up and
 * Down move from ride to ride.
 */
function RideTable({ weeks, now, selection }: { weeks: readonly RideWeek<RideListItem>[]; now: Date; selection: RowSelection | undefined }) {
  const { go } = usePage()
  const order = weeks.flatMap((week) => week.rides.map((ride) => ride.id))
  useSelectionKeys({
    enabled: selection !== undefined,
    selected: selection?.id ?? null,
    step: (current, key) => stepInList(order, current, key),
    onSelect: (id) => selection?.select(id),
  })
  return (
    <table className="data-table ride-table" aria-label="Rides">
      <thead>
        <tr>
          <th scope="col">Day</th>
          <th scope="col">Ride</th>
          <th scope="col">Notes</th>
          <th scope="col" className="num">
            Time
          </th>
          <th scope="col" className="num">
            TSS
          </th>
        </tr>
      </thead>
      {weeks.map((week) => (
        <tbody key={week.start.getTime()} aria-labelledby={`week-${week.start.getTime()}`}>
          <tr className="group-row">
            <th colSpan={5} scope="rowgroup">
              <h2 id={`week-${week.start.getTime()}`}>{weekTitle(week.start, now)}</h2>
            </th>
          </tr>
          {week.rides.map((ride) => {
            const path = ridePath(ride.id)
            const date = dayColumn(ride.startedAt)
            const stress = ride.summary.trainingStressScore
            const parts = rowSubtitle(ride)
            const notes = parts.flatMap((part) => (part.kind === 'duration' ? [] : [part]))
            const isPicked = selection?.id === ride.id
            const open = (to: string): void => (selection === undefined || isPicked ? go(to) : selection.select(ride.id))
            return (
              <tr
                key={ride.id}
                className="ride-line"
                data-selected={isPicked ? '' : undefined}
                onClick={(event) => {
                  if ((event.target as Element).closest('a') === null) followInApp(event, path, open)
                }}
              >
                <td className="ride-day">
                  <small>{date.weekday}</small> <b>{date.day}</b>
                </td>
                <th scope="row">
                  <a className="row-link" href={path} data-select-id={ride.id} aria-current={isPicked ? 'true' : undefined} onClick={(event) => followInApp(event, path, open)}>
                    {rideTitle(ride)}
                  </a>
                </th>
                <td className="dim">
                  {notes.length === 0
                    ? '–'
                    : notes.map((part, index) => (
                        <span key={part.kind} className={part.kind === 'simulated' ? undefined : 'warn'}>
                          {index > 0 && ' · '}
                          {partWord(part)}
                        </span>
                      ))}
                </td>
                <td className="num">{parts.flatMap((part) => (part.kind === 'duration' ? [part.text] : []))[0] ?? '–'}</td>
                <td className="num">{stress === null ? <span aria-label="No TSS">–</span> : loadText(stress)}</td>
              </tr>
            )
          })}
        </tbody>
      ))}
    </table>
  )
}
