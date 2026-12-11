import type { ReactNode } from 'react'
import { type EntryStatus, type MonthCell, type PlanDay, type PlanItem, type PlanMonthModel, dayDate, libraryWorkoutOf, markerWord, stateWord } from '@openhammy/domain'
import { ProfileChart } from '../library/ProfileChart'
import { safeSegments } from '../library/WorkoutCard'
import { Chevron, spokenDay } from './PlanRows'
import type { PlanView } from './usePlan'
import { EntryBadge } from '../ui/AiBadge'

// The month on a wide screen (PlanWide.tsx): a grid whose days name their workouts, one chip each with its profile under it.
// It is drawn from the model the month's calendar on a phone is drawn from.

/** ‹ title ›, and Today: one week or one month back and forth. */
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
 * profile under it). A cell picks its day, and the Plan's column shows it.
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
                          <EntryBadge madeBy={item.entry.madeBy} />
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
