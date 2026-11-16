import { type ReactNode, useState } from 'react'
import { type Rider, plannedZoneSeconds } from '@openhammy/domain'
import type { RideListItem } from '@openhammy/domain/rideRows'
import { loadText, partWord, rideTitle, rowSubtitle } from '@openhammy/domain/rideWording'
import { type MonthRide, type RideMonthDay, addMonths, dayKey, dominantZone, hoursAndMinutes, monthFirst, rideMonth, ridesCount } from '@openhammy/domain/monthRides'
import { weekdayDayMonth } from '@openhammy/domain/shortDates'
import { weeklyLoad } from '@openhammy/domain/weeklyLoad'
import { ProfileChart, ZoneLegend } from '../library/ProfileChart'
import { safeSegments } from '../library/WorkoutCard'
import { stepInList, useSelectionKeys } from '../nav/selection'
import { usePage, ridePath, trainingLoadPath } from '../router'
import { Chev } from '../ui/PhoneParts'
import { followInApp } from './links'
import { useRideWorkouts } from './useRideWorkouts'

const weekdayHeads = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const

/**
 * What the wide History adds to this column (HistoryWide.tsx): a ride opens in the pane beside it, the ride the pane shows is marked, and a
 * day of the calendar that holds rides lists only those.
 */
export interface HistoryColumn {
  /** The ride the pane shows. */
  readonly shown: string | null
  /** Shows a ride in the pane. */
  readonly open: (rideId: string) => void
}

function Day({ day, chosen, onChoose }: { day: RideMonthDay; chosen?: boolean; onChoose?: (() => void) | undefined }) {
  const number = day.date.getDate()
  if (!day.inMonth) return <span className="ph-day outside" aria-hidden="true" />
  const classes = ['ph-day', day.isToday ? 'today' : '', day.rides > 0 ? 'rode' : ''].filter(Boolean).join(' ')
  if (day.rides === 0) {
    return (
      <span className={classes} data-day={day.key}>
        <span className="ph-day-number">{number}</span>
      </span>
    )
  }
  const label = `${weekdayDayMonth(day.date)}, ${ridesCount(day.rides)}${day.zone === null ? '' : `, zone ${day.zone}`}`
  if (onChoose !== undefined) {
    return (
      <button type="button" className={`${classes} choosable${chosen === true ? ' chosen' : ''}`} data-day={day.key} data-zone={day.zone ?? 'none'} aria-label={label} aria-pressed={chosen === true} onClick={onChoose}>
        <span className="ph-day-number">{number}</span>
      </button>
    )
  }
  return (
    <span className={classes} data-day={day.key} data-zone={day.zone ?? 'none'} role="img" aria-label={label}>
      <span className="ph-day-number">{number}</span>
    </span>
  )
}

function RideRowPhone({
  ride,
  workout,
  ftpWatts,
  column,
}: {
  ride: RideListItem
  workout: ReturnType<ReturnType<typeof useRideWorkouts>['find']>
  ftpWatts: number | null
  column?: HistoryColumn | undefined
}) {
  const { go } = usePage()
  const path = ridePath(ride.id)
  const stress = ride.summary.trainingStressScore
  const parts = rowSubtitle(ride)
  const shown = column !== undefined && column.shown === ride.id
  return (
    <a
      className="ph-ride-row"
      href={path}
      aria-current={shown ? 'true' : undefined}
      data-selected={shown ? '' : undefined}
      data-select-id={column === undefined ? undefined : ride.id}
      onClick={(event) => followInApp(event, path, column === undefined ? go : () => column.open(ride.id))}
      data-testid="history-ride-row"
    >
      <span className="ph-thumb" aria-hidden="true">
        {workout === null ? <span className="ph-thumb-none" /> : <ProfileChart segments={safeSegments(workout, ftpWatts)} label="Workout profile" decorative height={30} gap={18} />}
      </span>
      <span className="ph-row-text">
        <b>{rideTitle(ride)}</b>
        <span>
          {weekdayDayMonth(ride.startedAt)}
          {parts.map(
            (part): ReactNode => (
              <span key={part.kind} className={part.kind === 'endedEarly' || part.kind === 'recovered' ? 'warn' : undefined}>
                {' · '}
                {partWord(part)}
              </span>
            ),
          )}
        </span>
      </span>
      {stress !== null && (
        <span className="ph-ride-load">
          <b>{loadText(stress)}</b>
          <small>TSS</small>
        </span>
      )}
      <Chev />
    </a>
  )
}

/**
 * History on a phone, Direction B: the month in three short totals (rides, time, load), a calendar with a
 * dot on each day that holds a ride in the zone the ride spent most time in, then the month's rides as rows
 * with a small profile, and a Training load row that opens the weekly TSS chart on its own page.
 *
 * The wide History's column is the same content (HistoryWide.tsx, with `column`): a ride opens in the pane beside it, and a day of
 * the calendar that holds rides can be chosen to list only those.
 */
export function HistoryPhone({ rider, rides, now, column }: { rider: Rider; rides: readonly RideListItem[]; now: Date; column?: HistoryColumn | undefined }) {
  const workouts = useRideWorkouts(rider.id)
  // It opens on this month, or on the one the newest ride is in when this month has no ride yet (the first days of a month).
  const [month, setMonth] = useState(() => {
    const current = monthFirst(now)
    return rides.some((ride) => monthFirst(ride.startedAt).getTime() === current.getTime()) ? current : monthFirst(rides[0]?.startedAt ?? now)
  })
  const { go } = usePage()
  // A day of the calendar chosen to list only its rides (the wide History's).
  const [chosenDay, setChosenDay] = useState<string | null>(null)

  const monthRides: MonthRide[] = rides.map((ride) => {
    const workout = workouts.find(ride.workoutId)
    const zone = workout === null ? null : dominantZone(plannedZoneSeconds(workout, ride.ftpWatts ?? workouts.ftpWatts))
    return { startedAt: ride.startedAt, durationSeconds: ride.durationSeconds, trainingStress: ride.summary.trainingStressScore, zone }
  })
  const view = rideMonth(monthRides, month, now)
  const thisMonth = monthFirst(now)
  const inMonth = rides.filter((ride) => monthFirst(ride.startedAt).getTime() === view.start.getTime())
  const zones = [...new Set(view.weeks.flat().flatMap((day) => (day.zone === null ? [] : [day.zone])))].sort((a, b) => a - b)
  const week = weeklyLoad(
    rides.map((ride) => ({ startedAt: ride.startedAt, trainingStress: ride.summary.trainingStressScore })),
    now,
    1,
  )[0]
  const move = (delta: number): void => {
    setMonth(addMonths(view.start, delta))
    setChosenDay(null)
  }
  const chosen = chosenDay === null ? undefined : view.weeks.flat().find((day) => day.key === chosenDay && day.inMonth)
  const listed = chosen === undefined ? inMonth : inMonth.filter((ride) => dayKey(ride.startedAt) === chosen.key)
  // Up and Down step the pane through the rides listed.
  useSelectionKeys({
    enabled: column !== undefined,
    selected: column?.shown ?? null,
    step: (current, key) => stepInList(listed.map((ride) => ride.id), current, key),
    onSelect: (id) => column?.open(id),
  })

  return (
    <>
      <div className="ph-stats" role="group" aria-label={`${view.name} at a glance`} data-testid="history-month-stats">
        <div className="ph-stat">
          <span>{view.name}</span>
          <b>{ridesCount(view.stats.rides)}</b>
        </div>
        <div className="ph-stat">
          <span>Time</span>
          <b>{view.stats.rides === 0 ? '—' : hoursAndMinutes(view.stats.seconds)}</b>
        </div>
        <div className="ph-stat">
          <span>Load</span>
          <b>{view.stats.load ?? '—'}</b>
        </div>
      </div>

      <section className="ph-panel ph-month" aria-label="Month">
        <header className="ph-month-head">
          <button type="button" className="ph-step prev" aria-label="Previous month" onClick={() => move(-1)}>
            <Chev />
          </button>
          <h2 data-testid="history-month-title">{view.title}</h2>
          <button type="button" className="ph-step next" aria-label="Next month" disabled={view.start.getTime() >= thisMonth.getTime()} onClick={() => move(1)}>
            <Chev />
          </button>
        </header>
        <div className="ph-cal" role="group" aria-label={`${view.title}, rides`}>
          <div className="ph-cal-heads" aria-hidden="true">
            {weekdayHeads.map((letter, index) => (
              <span key={index}>{letter}</span>
            ))}
          </div>
          {view.weeks.map((cells, row) => (
            <div key={row} className="ph-cal-week">
              {cells.map((day) => (
                <Day key={day.key} day={day} chosen={chosenDay === day.key} onChoose={column === undefined || !day.inMonth || day.rides === 0 ? undefined : () => setChosenDay(chosenDay === day.key ? null : day.key)} />
              ))}
            </div>
          ))}
        </div>
        {zones.length > 0 && <ZoneLegend zones={zones} />}
      </section>

      <section className="ph-section" aria-labelledby="rides-heading">
        <h2 id="rides-heading" className="ph-heading">
          {chosen === undefined ? 'Rides' : weekdayDayMonth(chosen.date)}
        </h2>
        {chosen !== undefined && (
          <button type="button" className="ph-link ph-show-all" onClick={() => setChosenDay(null)} data-testid="history-show-all">
            Show all rides
          </button>
        )}
        {inMonth.length === 0 ? (
          <p className="ph-footnote" data-testid="history-month-empty">
            No rides in {view.name}.
          </p>
        ) : (
          <div className="ph-group">
            {listed.map((ride) => (
              <RideRowPhone key={ride.id} ride={ride} workout={workouts.find(ride.workoutId)} ftpWatts={ride.ftpWatts ?? workouts.ftpWatts} column={column} />
            ))}
          </div>
        )}
      </section>

      <section className="ph-group" aria-label="Training load">
        <a className="ph-row" href={trainingLoadPath} onClick={(event) => followInApp(event, trainingLoadPath, go)} data-testid="history-training-load">
          <span className="ph-row-text">
            <b>Training load</b>
            <span>{week?.knownStress === null || week === undefined ? 'Weekly TSS, last 8 weeks' : `This week ${Math.round(week.knownStress)} TSS · weekly chart`}</span>
          </span>
          <Chev />
        </a>
      </section>
    </>
  )
}
