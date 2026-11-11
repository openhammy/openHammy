import { type ReactNode, useState } from 'react'
import {
  type EntryStatus,
  type MonthCell,
  type PlanDay,
  type PlanDayModel,
  type PlanItem,
  type PlanMonthModel,
  type PlanRow,
  type PlanWeekModel,
  dayBars,
  dayDate,
  libraryWorkoutOf,
  markerWord,
  plannedDuration,
  roundHalfAway,
  stateWord,
  weekdayNames,
} from '@openhammy/domain'
import { followInApp } from '../history/links'
import { ProfileChart } from '../library/ProfileChart'
import { safeSegments } from '../library/WorkoutCard'
import { navigate } from '../router'
import { Chevron, DateColumn, type EntryActions, RestButton, RowMenu, StateBadge, rowPath, spokenDay } from './PlanRows'
import type { PlanView } from './usePlan'
import { AiBadge } from '../ui/AiBadge'

// The Plan on a computer (styles/desktop.css): the week as a board of seven columns, a day each, and the
// month as a grid whose days name their workouts. Both are drawn from the models the rows are drawn from.

/** The bar's ‹ title ›, and Today: one week or one month back and forth. */
export function PeriodStepper({
  unit,
  children,
  onPrevious,
  onNext,
  onToday,
}: {
  unit: 'week' | 'month'
  /** What is on show: "9 – 15 Nov", "November 2026". */
  children: ReactNode
  onPrevious: () => void
  onNext: () => void
  onToday: () => void
}) {
  return (
    <div className="period-stepper" role="group" aria-label={unit === 'week' ? 'Week' : 'Month'}>
      <button type="button" className="bar-button square" aria-label={`Previous ${unit}`} onClick={onPrevious}>
        <Chevron direction="left" size={16} />
      </button>
      <span className="period-title t">{children}</span>
      <button type="button" className="bar-button square" aria-label={`Next ${unit}`} onClick={onNext}>
        <Chevron size={16} />
      </button>
      <button type="button" className="bar-button" onClick={onToday}>
        Today
      </button>
    </div>
  )
}

/** A planned workout's profile, small, at the rider's FTP. */
function EntryProfile({ item, view, height }: { item: PlanItem; view: PlanView; height: number }) {
  const segments = safeSegments(libraryWorkoutOf(item.entry.workout, view.catalog), view.library.ftpWatts)
  if (segments.length === 0) return null
  return <ProfileChart segments={segments} label="Workout profile" decorative height={height} />
}

export interface BoardActions extends EntryActions {
  readonly add: (day: PlanDay) => void
  readonly drop: (entryId: string, day: PlanDay) => void
  /** Picks a workout for the inspector. A workout that is picked already opens its page instead. */
  readonly selectEntry?: ((entryId: string) => void) | undefined
}

/** What a day's foot says of its load: what was ridden once there is a ride, else what is planned. */
function dayLoad(day: PlanDayModel): { label: string; value: string } {
  if (day.rides > 0) return { label: 'Ridden', value: String(roundHalfAway(day.riddenStress)) }
  if (day.isRest) return { label: 'Rest', value: '0' }
  const known = day.items.flatMap((item) => (item.plannedStress === null ? [] : [item.plannedStress]))
  return { label: 'Planned', value: known.length === 0 ? '–' : String(roundHalfAway(known.reduce((sum, value) => sum + value, 0))) }
}

function BoardBlock({
  row,
  item,
  view,
  actions,
  selected,
  lifted,
  onDragging,
  onDropDay,
}: {
  row: PlanRow
  item: PlanItem
  view: PlanView
  actions: BoardActions
  selected: boolean
  lifted: boolean
  onDragging: (id: string | null) => void
  onDropDay: (day: PlanDay | null) => void
}) {
  const path = rowPath(row)
  const stress = item.status.kind === 'missed' ? null : item.shownStress
  const select = actions.selectEntry
  // A click picks the workout for the inspector; a click on the one that is picked opens its page.
  const open = (to: string): void => (select === undefined || selected ? navigate(to) : select(item.entry.id))
  return (
    <div
      className={`board-block${lifted ? ' lifted' : ''}`}
      data-entry={item.entry.id}
      data-state={item.status.kind}
      data-selected={selected ? '' : undefined}
      draggable={row.isMovable}
      onDragStart={(event) => {
        event.dataTransfer.setData('text/plain', item.entry.id)
        event.dataTransfer.effectAllowed = 'move'
        onDragging(item.entry.id)
      }}
      onDragEnd={() => {
        onDragging(null)
        onDropDay(null)
      }}
    >
      <a
        className="board-open"
        href={path ?? '#'}
        draggable={false}
        data-select-id={item.entry.id}
        aria-current={selected ? 'true' : undefined}
        onClick={(event) => path !== null && followInApp(event, path, open)}
      >
        <b>
          {item.entry.workout.name}
          {item.entry.madeBy === 'ai' && <AiBadge />}
        </b>
        <EntryProfile item={item} view={view} height={30} />
        <span className="board-figures t">
          <span>{plannedDuration(item.entry.workout, view.catalog)}</span>
          {stress !== null && (
            <span>
              <b>{roundHalfAway(stress)}</b> TSS
            </span>
          )}
        </span>
        <StateBadge status={item.status} />
      </a>
      <RowMenu entry={item.entry} canMove={row.isMovable} actions={actions} />
    </div>
  )
}

/**
 * The week as a board: Monday to Sunday in seven columns, each with its date, its workouts (open one,
 * drag it to another day, or use its ⋯) or Rest and a + to add one, and the day's load at its foot.
 */
export function WeekBoard({ week, view, actions, selected = null }: { week: PlanWeekModel; view: PlanView; actions: BoardActions; /** The workout the inspector shows. */ selected?: string | null }) {
  const [dragging, setDragging] = useState<string | null>(null)
  const [dropDay, setDropDay] = useState<PlanDay | null>(null)
  return (
    <section className="week-board" aria-label="Days of the week">
      <ul className="board-days">
        {week.days.map((day) => {
          const rows = week.rows.filter((row) => row.day.day === day.day)
          const load = dayLoad(day)
          const classes = ['board-day', day.isToday ? 'today' : '', dropDay === day.day && dragging !== null ? 'drop-target' : '']
          return (
            <li
              key={day.day}
              className={classes.filter(Boolean).join(' ')}
              data-day={day.day}
              data-state={day.items[0]?.status.kind ?? 'rest'}
              aria-label={spokenDay(day.day)}
              onDragOver={(event) => {
                if (dragging === null) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                if (dropDay !== day.day) setDropDay(day.day)
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null) && dropDay === day.day) setDropDay(null)
              }}
              onDrop={(event) => {
                if (dragging === null) return
                event.preventDefault()
                const id = dragging
                setDragging(null)
                setDropDay(null)
                actions.drop(id, day.day)
              }}
            >
              <div className="board-head">
                <DateColumn day={day.day} isToday={day.isToday} />
              </div>
              <div className="board-body">
                {rows.map((row) =>
                  row.item === null ? (
                    <RestButton key={row.id} day={day.day} onAdd={actions.add} />
                  ) : (
                    <BoardBlock key={row.id} row={row} item={row.item} view={view} actions={actions} selected={selected === row.item.entry.id} lifted={dragging === row.item.entry.id} onDragging={setDragging} onDropDay={setDropDay} />
                  ),
                )}
              </div>
              <p className="board-foot t" data-testid="day-load">
                <span>{load.label}</span>
                <b>{load.value}</b>
              </p>
            </li>
          )
        })}
      </ul>
      <p className="plan-hint">
        Drag a workout onto another day to move it, or use its menu. A day&apos;s workout still to ride swaps places with it; a ridden workout stays where it was ridden.
      </p>
    </section>
  )
}

/** The week's load day by day, as bars: what was ridden where there is a ride, else what is planned. */
export function DayLoadChart({ week }: { week: PlanWeekModel }) {
  const bars = dayBars(week)
  const tallest = Math.max(0, ...bars.map((bar) => bar.stress ?? 0))
  if (tallest === 0) return null
  return (
    <section className="day-load" aria-labelledby="day-load-title">
      <h2 id="day-load-title" className="eyebrow">
        Load by day
      </h2>
      <ul className="day-load-bars">
        {bars.map((bar) => {
          const known = bar.kind !== 'rest' && bar.stress !== null && bar.stress > 0
          return (
            <li key={bar.day} className={`load-${bar.kind}`} aria-label={bar.label} title={bar.label}>
              <small className="t" aria-hidden="true">
                {bar.kind === 'rest' ? 'Rest' : known ? `${roundHalfAway(bar.stress ?? 0)} TSS` : '–'}
              </small>
              <i style={{ height: known ? `${Math.max(4, ((bar.stress ?? 0) / tallest) * 72)}px` : '2px' }} />
              <span aria-hidden="true">{weekdayNames[dayDate(bar.day).getDay()]!.slice(0, 3)}</span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** A state's mark in a month chip: a check once ridden, an alert once missed, a dot on today. Its word is read out. */
function ChipMark({ status }: { status: EntryStatus }) {
  const word = stateWord(status)
  if (word === null) return null
  return (
    <span className={`chip-mark state-${status.kind}`}>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {status.kind === 'done' && <path d="M5.5 12.5l4.2 4.2L18.5 8" />}
        {status.kind === 'missed' && (
          <>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7.5v5.5M12 16.4v.1" />
          </>
        )}
        {status.kind === 'today' && <circle cx="12" cy="12" r="5" fill="currentColor" />}
      </svg>
      <span className="sr-only">{word}: </span>
    </span>
  )
}

/** How many workouts a day's cell names before it says how many more there are. */
const chipLimit = 2

function cellLabel(cell: MonthCell): string {
  const parts = [spokenDay(cell.date)]
  if (cell.isToday) parts.push('Today')
  if (cell.marker !== null) parts.push(markerWord[cell.marker])
  const names = cell.day.items.map((item) => item.entry.workout.name)
  if (names.length > 0) parts.push(names.join(', '))
  return parts.join(', ')
}

const weekdayHeads = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const

/**
 * The month as a grid: a cell a day, with its workouts as one-line chips (a state mark, the name, the
 * profile under it). A cell picks its day, and the inspector shows the day's workouts.
 */
export function MonthGrid({
  month,
  title,
  shown,
  view,
  onSelect,
}: {
  month: PlanMonthModel
  /** "November 2026". */
  title: string
  shown: PlanDay | undefined
  view: PlanView
  onSelect: (day: PlanDay) => void
}) {
  return (
    <div className="calendar month-grid" role="group" aria-label={`${title}, pick a day`}>
      <div className="calendar-heads" aria-hidden="true">
        {weekdayHeads.map((name) => (
          <span key={name}>{name}</span>
        ))}
      </div>
      {month.weeks.map((cells) => (
        <div key={cells[0]?.date} className="calendar-week">
          {cells.map((cell) => {
            const items = cell.day.items
            const more = items.length - chipLimit
            return (
              <div key={cell.date} className={['day-cell', cell.isInMonth ? '' : 'outside', cell.isToday ? 'today' : '', cell.date === shown ? 'selected' : ''].filter(Boolean).join(' ')}>
                <button
                  type="button"
                  className="day"
                  data-day={cell.date}
                  data-select-id={cell.date}
                  data-marker={cell.marker ?? 'none'}
                  aria-label={cellLabel(cell)}
                  aria-pressed={cell.date === shown}
                  onClick={() => onSelect(cell.date)}
                >
                  <span className="day-number">{dayDate(cell.date).getDate()}</span>
                </button>
                {items.length > 0 && (
                  // The button names the day's workouts; the chips are what the eye reads.
                  <div className="day-chips" aria-hidden="true">
                    {items.slice(0, chipLimit).map((item) => (
                      <span key={item.entry.id} className="day-chip" data-state={item.status.kind}>
                        <span className="chip-name">
                          <ChipMark status={item.status} />
                          {item.entry.workout.name}
                          {item.entry.madeBy === 'ai' && <AiBadge />}
                        </span>
                        <EntryProfile item={item} view={view} height={8} />
                      </span>
                    ))}
                    {more > 0 && <span className="chip-more">+{more} more</span>}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}
