import { type TouchEvent, useRef } from 'react'
import {
  type PlanDay,
  type PlanDayModel,
  type PlanEntry,
  type PlanRow,
  type PlanWeekModel,
  buildWeek,
  canCopyLastWeek,
  chosenDay,
  comingUp,
  dayHeading,
  firstAddDay,
  itemDetail,
  libraryWorkoutOf,
  liveEntries,
  loadLine,
  loadTotal,
  movingWeeks,
  plannedDuration,
  relativeWeek,
  rowsOf,
  weekRange,
  weekStartOf,
  weeksFrom,
} from '@openhammy/domain'
import { weekdaysShort } from '@openhammy/domain/shortDates'
import { dayDate } from '@openhammy/domain'
import { followInApp } from '../history/links'
import { stepInList, useSelectionKeys } from '../nav/selection'
import { ProfileChart, previewCeiling } from '../library/ProfileChart'
import { safeSegments } from '../library/WorkoutCard'
import { navigate } from '../router'
import { Icon } from '../ui/Icon'
import { MoreGlyph } from '../ui/PhoneParts'
import { Menu } from '../ui/sheet/Menu'
import { EntryBadge } from '../ui/AiBadge'
import { Chevron, ItemText, StateBadge, SwipeRow, entryActions, rowPath } from './PlanRows'
import { plannedWorkoutPath } from './planRoutes'
import type { PlanView } from './usePlan'
import { WeekStrip } from './WeekStrip'
import type { WeekActions } from './WeekView'
import type { EntryActions } from './PlanRows'

/** What the phone's Plan can ask for: the week's, the row actions, and swapping a workout for another. */
export interface PhonePlanActions extends WeekActions, EntryActions {
  readonly swap: (entry: PlanEntry) => void
}

/**
 * The week as the column of the wide Plan (PlanWide.tsx): a workout opens in the pane beside it instead of a page, the workout the pane shows
 * is marked, and a workout can be dragged onto a day of the strip. In the month the strip is the calendar's.
 */
export interface PlanColumn {
  /** The workout the pane shows. */
  readonly shown: string | null
  /** Shows a workout in the pane, and its day in the column. */
  readonly open: (entryId: string, day: PlanDay) => void
  /** The seven-day strip is drawn: not while the month's calendar is beside the column. */
  readonly showStrip: boolean
}

/** The distance a finger has to travel sideways, as a share of its travel up and down, before a drag over the strip is a swipe to the next week. */
const swipeDistance = 48

/** Calls `onSwipe(1)` for a swipe to the left (the next week) and `onSwipe(-1)` for one to the right. A mostly vertical drag is the page scrolling and is left alone. */
function useWeekSwipe(onSwipe: (direction: 1 | -1) => void) {
  const start = useRef<{ x: number; y: number } | null>(null)
  return {
    onTouchStart: (event: TouchEvent) => {
      const touch = event.touches[0]
      start.current = touch === undefined ? null : { x: touch.clientX, y: touch.clientY }
    },
    onTouchEnd: (event: TouchEvent) => {
      const from = start.current
      start.current = null
      const touch = event.changedTouches[0]
      if (from === null || touch === undefined) return
      const dx = touch.clientX - from.x
      const dy = touch.clientY - from.y
      if (Math.abs(dx) >= swipeDistance && Math.abs(dx) > Math.abs(dy) * 1.5) onSwipe(dx < 0 ? 1 : -1)
    },
  }
}

/** Where a row's link leads: a workout opens in the wide Plan's pane, any other row (a ride in History) on its page. */
function opener(row: PlanRow, column: PlanColumn | undefined): (path: string) => void {
  const action = row.action
  return action.kind === 'openWorkout' && column !== undefined ? () => column.open(action.entryId, row.day.day) : navigate
}

/** The ⋯ of a workout: where it leads besides the buttons under it, and Delete. */
function CardMenu({ entry, row, actions, column }: { entry: PlanEntry; row: PlanRow; actions: PhonePlanActions; column?: PlanColumn | undefined }) {
  const path = rowPath(row)
  const name = entry.workout.name
  return (
    <Menu
      label={name}
      triggerLabel={`Actions for ${name}`}
      triggerClassName="ph-card-more"
      align="end"
      items={[
        ...(path === null ? [] : [{ label: row.action.kind === 'openRide' ? 'Open the ride' : 'Details', onSelect: () => opener(row, column)(path) }]),
        ...(entry.madeBy === 'intervals' ? [] : [{ label: 'Delete', destructive: true, onSelect: () => actions.remove(entry) }]),
      ]}
    >
      <MoreGlyph />
    </Menu>
  )
}

/** A planned workout of the chosen day: its name and length, its profile at the rider's FTP, and Ride, Move and Swap while it is still to ride. */
function EntryCard({ row, view, actions, column }: { row: PlanRow; view: PlanView; actions: PhonePlanActions; column?: PlanColumn | undefined }) {
  const item = row.item!
  const entry = item.entry
  const workout = libraryWorkoutOf(entry.workout, view.catalog)
  const path = rowPath(row)
  const duration = plannedDuration(entry.workout, view.catalog)
  const ftp = view.library.ftpWatts
  const segments = safeSegments(workout, ftp)
  const ride = actions.ride
  const open = opener(row, column)
  const shown = column !== undefined && column.shown === entry.id
  return (
    <article
      className="ph-card"
      data-state={item.status.kind}
      data-selected={shown ? '' : undefined}
      data-testid="plan-day-card"
      aria-label={entry.workout.name}
      draggable={column !== undefined && row.isMovable}
      onDragStart={(event) => {
        event.dataTransfer.setData('text/plain', entry.id)
        event.dataTransfer.effectAllowed = 'move'
      }}
    >
      <div className="ph-card-head">
        <div className="ph-card-text">
          <a
            className="ph-card-title"
            href={path ?? '#'}
            draggable={false}
            data-select-id={column === undefined ? undefined : entry.id}
            aria-current={shown ? 'true' : undefined}
            onClick={(event) => path !== null && followInApp(event, path, open)}
          >
            <b>
              {entry.workout.name}
              <EntryBadge madeBy={entry.madeBy} />
            </b>
          </a>
          <div className="ph-card-line">
            <span className="t">{itemDetail(item, duration)}</span>
            <StateBadge status={item.status} />
          </div>
        </div>
        <CardMenu entry={entry} row={row} actions={actions} column={column} />
      </div>
      <div className="ph-card-chart" data-testid="plan-day-profile">
        <ProfileChart segments={segments} label="Workout profile" decorative height={68} ceiling={previewCeiling(segments, ftp)} ftpWatts={ftp} showFtpLine={ftp !== null} gap={6} />
      </div>
      <div className="ph-card-actions">
        {row.canRide && ride !== undefined && (
          <button type="button" className="ph-pill primary" onClick={() => ride(entry)}>
            Ride
          </button>
        )}
        {row.isMovable ? (
          <>
            <button type="button" className="ph-pill" onClick={() => actions.move(entry)} aria-label={`Move ${entry.workout.name}`}>
              Move
            </button>
            <button type="button" className="ph-pill" onClick={() => actions.swap(entry)} aria-label={`Swap ${entry.workout.name}`}>
              Swap
            </button>
          </>
        ) : (
          path !== null && (
            <a className={row.canRide && ride !== undefined ? 'ph-pill' : 'ph-pill primary'} href={path} onClick={(event) => followInApp(event, path, open)}>
              {row.action.kind === 'openRide' ? 'Open the ride' : 'Details'}
            </a>
          )
        )}
      </div>
    </article>
  )
}

/** A day with nothing on it: a quiet card that offers a workout. */
function RestCard({ day, actions }: { day: PlanDayModel; actions: PhonePlanActions }) {
  return (
    <article className="ph-card ph-rest" data-state="rest" data-testid="plan-day-rest">
      <p>
        <b>Rest day</b>
        <span>{day.rides > 0 ? 'You rode without a plan.' : 'Nothing is planned.'}</span>
      </p>
      <button type="button" className="ph-pill primary" onClick={() => actions.add(day.day)} aria-label={`Add a workout on ${dayHeading(day.day, false)}`}>
        <Icon name="plus" size={16} />
        Add workout
      </button>
    </article>
  )
}

/** An empty week: what to do about it. On a phone it sits in the column; on a wide screen it is the pane's. */
export function EmptyWeek({ view, week, actions, day }: { view: PlanView; week: PlanWeekModel; actions: PhonePlanActions; day?: PlanDay }) {
  const canCopy = canCopyLastWeek(view.state.plan, week.start)
  const addDay = day ?? firstAddDay(week.start, view.today)
  return (
    <section className="ph-group ph-empty-week" aria-labelledby="empty-week">
      <p>
        <b id="empty-week">Nothing planned this week</b>
        <span>Put a workout on a day, or add a week from a collection.</span>
      </p>
      <div className="ph-empty-actions">
        <button type="button" className="ph-pill primary" onClick={() => actions.add(addDay)}>
          <Icon name="plus" size={16} /> Add workout
        </button>
        <button type="button" className="ph-pill" onClick={actions.browseCollections}>
          Browse collections
        </button>
        {canCopy && (
          <button type="button" className="ph-pill" onClick={() => actions.copyLastWeek(week.start)}>
            <Icon name="copy" size={16} /> Copy last week
          </button>
        )}
      </div>
    </section>
  )
}

/**
 * The Plan on a phone, Direction B: the week as a strip of seven days (swipe it for the next week) with its
 * load, the chosen day under it as one card with its profile and Ride, Move and Swap, then what is coming up,
 * each with a small profile. The chosen day is the address's (`?day=`), so Back from a workout returns to it.
 *
 * The same content is the wide Plan's column (PlanWide.tsx, with `column`): a workout opens in the pane beside it, and an empty
 * week is said in the pane.
 */
export function PlanPhoneWeek({ view, day, actions, column }: { view: PlanView; day: PlanDay; actions: PhonePlanActions; column?: PlanColumn | undefined }) {
  const week = buildWeek(view.inputs, day)
  const offset = weeksFrom(week.start, view.today)
  const model = week.days.find((candidate) => candidate.day === day)!
  const rows = rowsOf([model])
  const coming = comingUp(day, view.inputs, 4)
  const goTo = (delta: -1 | 1): void => {
    const start = movingWeeks(week.start, delta)
    // Today's own week opens on today; any other on its Monday, or in the wide column on its first day with a workout (chosenDay).
    if (column !== undefined) actions.showDay(chosenDay(null, buildWeek(view.inputs, start)).day)
    else actions.showDay(weekStartOf(view.today) === start ? view.today : start)
  }
  // Up and Down step the pane through the plan's workouts, day by day, whichever week the column shows.
  const stepped = liveEntries(view.inputs.plan)
  useSelectionKeys({
    enabled: column !== undefined && column.showStrip,
    selected: column?.shown ?? null,
    step: (current, key) => stepInList(stepped.map((item) => item.id), current, key),
    onSelect: (id) => {
      const item = stepped.find((candidate) => candidate.id === id)
      if (item !== undefined) column?.open(item.id, item.day)
    },
  })
  const swipe = useWeekSwipe(goTo)
  const hasLoad = week.hasEntries || week.load.rides > 0
  return (
    <>
      <section className="ph-week" aria-label="Week" {...swipe}>
        <div className="ph-week-head">
          <div className="ph-range">
            <button type="button" className="ph-step" aria-label="Previous week" onClick={() => goTo(-1)}>
              <Chevron direction="left" size={20} />
            </button>
            <span className="ph-range-text">
              <b data-testid="week-range">{weekRange(week.start)}</b>
              <span>{relativeWeek(offset)}</span>
            </span>
            <button type="button" className="ph-step" aria-label="Next week" onClick={() => goTo(1)}>
              <Chevron size={20} />
            </button>
          </div>
          {hasLoad && (
            <a className="ph-week-load" href="/history" onClick={(event) => followInApp(event, '/history', navigate)} aria-label={`Week load ${loadTotal(week.load)}. ${loadLine(week.load)}. Opens History`}>
              <b className="t" data-testid="week-load-total">
                {loadTotal(week.load)}
              </b>
            </a>
          )}
        </div>
        {(column === undefined || column.showStrip) && (
          <WeekStrip week={week} chosen={day} label="Days of the week" onChoose={actions.showDay} onDropEntry={column === undefined ? undefined : actions.drop} />
        )}
        {!week.isCurrent && (
          <button type="button" className="ph-link" onClick={() => actions.showDay(view.today)}>
            Back to today
          </button>
        )}
        {hasLoad && (
          <p className="ph-footnote t" data-testid="week-load-line">
            {loadLine(week.load)}
          </p>
        )}
      </section>

      {!week.hasEntries && column === undefined && <EmptyWeek view={view} week={week} actions={actions} day={day} />}

      <section className="ph-section" aria-label={dayHeading(day, model.isToday)}>
        <h2 className="ph-heading" data-testid="plan-day-heading">
          {dayHeading(day, model.isToday)}
        </h2>
        {rows.map((row) => (row.item === null ? <RestCard key={row.id} day={model} actions={actions} /> : <EntryCard key={row.id} row={row} view={view} actions={actions} column={column} />))}
      </section>

      {coming.length > 0 && (
        <section className="ph-section" aria-labelledby="coming-up">
          <h2 id="coming-up" className="ph-heading">
            Coming up
          </h2>
          <ul className="ph-list plan-rows">
            {coming.map((item) => {
              const entry = item.entry
              const workout = libraryWorkoutOf(entry.workout, view.catalog)
              const date = dayDate(entry.day)
              const path = plannedWorkoutPath(entry.id)
              const shown = column !== undefined && column.shown === entry.id
              return (
                <SwipeRow
                  key={entry.id}
                  className="plan-row ph-list-row"
                  data-state={item.status.kind}
                  data-selected={shown ? '' : undefined}
                  draggable={column !== undefined && entry.madeBy !== 'intervals'}
                  onDragStart={(event) => {
                    event.dataTransfer.setData('text/plain', entry.id)
                    event.dataTransfer.effectAllowed = 'move'
                  }}
                  title={entry.workout.name}
                  actions={entryActions(entry, { canRide: true, canMove: entry.madeBy !== 'intervals' }, actions)}
                >
                  <span className="ph-date" aria-hidden="true">
                    <small>{weekdaysShort[date.getDay()]}</small>
                    <b>{date.getDate()}</b>
                  </span>
                  <a
                    className="plan-open ph-open"
                    href={path}
                    draggable={false}
                    data-select-id={column === undefined ? undefined : entry.id}
                    aria-current={shown ? 'true' : undefined}
                    onClick={(event) => followInApp(event, path, column === undefined ? navigate : () => column.open(entry.id, entry.day))}
                  >
                    <span className="ph-thumb" aria-hidden="true">
                      <ProfileChart segments={safeSegments(workout, view.library.ftpWatts)} label="Workout profile" decorative height={30} gap={18} />
                    </span>
                    <ItemText item={item} catalog={view.catalog} />
                    <Chevron />
                  </a>
                </SwipeRow>
              )
            })}
          </ul>
        </section>
      )}
      {coming.length === 0 && week.hasEntries && <p className="ph-footnote">Nothing more is planned after this day.</p>}
      <p className="ph-footnote ph-hint">Swipe a workout in Coming up to move or delete it. Moving one onto a day with a workout still to ride swaps the two; a ridden workout stays where it was ridden.</p>
    </>
  )
}
