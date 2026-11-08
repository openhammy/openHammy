import type { ReactNode } from 'react'
import { type Catalog, type EntryStatus, type PlanDay, type PlanItem, type PlanRow, dayDate, itemDetail, plannedDuration, stateWord, weekdayNames } from '@openhammy/domain'
import { weekdaysShort } from '@openhammy/domain/shortDates'
import { Icon } from '../ui/Icon'
import { ridePath } from '../router'
import { plannedWorkoutPath } from './planRoutes'

/** The path a row opens: a ridden workout its ride in History, any other its planned workout. Null on a rest day. */
export function rowPath(row: PlanRow): string | null {
  switch (row.action.kind) {
    case 'openRide':
      return ridePath(row.action.rideId)
    case 'openWorkout':
      return plannedWorkoutPath(row.action.entryId)
    case 'addWorkout':
      return null
  }
}

/** A state as the app shows it: a glyph and its word, never colour alone. Nothing on a later day. */
export function StateBadge({ status }: { status: EntryStatus }) {
  const word = stateWord(status)
  if (word === null) return null
  return (
    <span className={`state state-${status.kind}`}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {status.kind === 'done' && (
          <>
            <circle cx="12" cy="12" r="9" />
            <path d="M8 12.3l2.7 2.7L16 9.6" />
          </>
        )}
        {status.kind === 'missed' && (
          <>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7.5v5.5M12 16.4v.1" />
          </>
        )}
        {status.kind === 'today' && <circle cx="12" cy="12" r="5" fill="currentColor" />}
      </svg>
      {word}
    </span>
  )
}

/** A day's date, fixed on the left of its row: "Wed" over "14". */
export function DateColumn({ day, isToday }: { day: PlanDay; isToday: boolean }) {
  const date = dayDate(day)
  return (
    <span className={`plan-date${isToday ? ' today' : ''}`} aria-hidden="true">
      <small>{weekdaysShort[date.getDay()]}</small>
      <b>{date.getDate()}</b>
    </span>
  )
}

/** "Wednesday 14 October" for a screen reader. */
export const spokenDay = (day: PlanDay): string => {
  const date = dayDate(day)
  return `${weekdayNames[date.getDay()]} ${date.getDate()} ${date.toLocaleString('en-GB', { month: 'long' })}`
}

/** A workout's name and its line (length and load), as a row says them. */
export function ItemText({ item, catalog }: { item: PlanItem; catalog: Catalog | null }) {
  return (
    <span className="plan-text">
      <b>{item.entry.workout.name}</b>
      <span className="t">{itemDetail(item, plannedDuration(item.entry.workout, catalog))}</span>
    </span>
  )
}

export function Chevron({ direction = 'right', size = 18 }: { direction?: 'left' | 'right'; size?: number }) {
  return (
    <span className={`chevron ${direction}`} aria-hidden="true">
      <Icon name="back" size={size} />
    </span>
  )
}

export function Rows({ children }: { children: ReactNode }) {
  return <ul className="plan-rows">{children}</ul>
}
