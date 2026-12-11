import type { LiHTMLAttributes, ReactNode } from 'react'
import { type Catalog, type EntryStatus, type PlanDay, type PlanEntry, type PlanItem, type PlanRow, dayDate, itemDetail, plannedDuration, stateWord, weekdayNames } from '@openhammy/domain'
import { weekdaysShort } from '@openhammy/domain/shortDates'
import { commitHaptic } from '../platform'
import type { SwipeAction } from '../ui/controls/InsetList'
import { useSwipeActions } from '../ui/controls/useSwipeActions'
import { Icon } from '../ui/Icon'
import { Menu } from '../ui/sheet/Menu'
import { ridePath } from '../router'
import { plannedWorkoutPath } from './planRoutes'
import { EntryBadge } from '../ui/AiBadge'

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
      <span className="state-word">{word}</span>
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
      <b>
        {item.entry.workout.name}
        <EntryBadge madeBy={item.entry.madeBy} />
      </b>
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
  return <ul className="inset-list plan-rows">{children}</ul>
}

/** What a planned workout's row can ask for. */
export interface EntryActions {
  /** Opens Preflight for the entry's workout; absent where riding isn't offered. */
  readonly ride?: ((entry: PlanEntry) => void) | undefined
  readonly move: (entry: PlanEntry) => void
  readonly remove: (entry: PlanEntry) => void
}

/** What a row's workout offers: a workout from intervals.icu can be ridden but not moved or deleted. */
export interface EntryAbilities {
  readonly canRide: boolean
  readonly canMove: boolean
}

/** A workout's actions, for its swipe and its ⋯: Ride and Move while it is still to ride, and Delete. */
export function entryActions(entry: PlanEntry, { canRide, canMove }: EntryAbilities, actions: EntryActions): SwipeAction[] {
  const ride = actions.ride
  return [
    ...(canRide && ride !== undefined ? [{ label: 'Ride', onSelect: () => ride(entry) }] : []),
    ...(canMove ? [{ label: 'Move', onSelect: () => actions.move(entry) }] : []),
    ...(entry.madeBy === 'intervals' ? [] : [{ label: 'Delete', destructive: true, onSelect: () => actions.remove(entry) }]),
  ]
}

/**
 * A row of the Plan's grouped list that a swipe to the left opens on Move and Delete, as Mail's rows do
 * (ui/controls/useSwipeActions). The actions are the row's ⋯ menu too, for a mouse, a keyboard and a
 * screen reader; the buttons behind the row only take focus while it is open.
 */
export function SwipeRow({
  title,
  actions,
  className,
  children,
  ...rest
}: Omit<LiHTMLAttributes<HTMLLIElement>, 'title'> & { title: string; actions: readonly SwipeAction[]; children: ReactNode } & Record<`data-${string}`, string>) {
  const { open, settle, tray, contentProps } = useSwipeActions(actions.length > 0)
  return (
    <li className={className} data-open={open ? '' : undefined} {...rest}>
      {actions.length > 0 && (
        <div ref={tray} className="swipe-tray">
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              className={`swipe-action${action.destructive === true ? ' destructive' : ''}`}
              tabIndex={open ? 0 : -1}
              aria-hidden={open ? undefined : true}
              aria-label={`${action.label}: ${title}`}
              onClick={() => {
                if (action.destructive === true) commitHaptic()
                settle(false)
                action.onSelect()
              }}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
      <div className="plan-row-content" {...contentProps}>
        {children}
      </div>
    </li>
  )
}

/** A rest day: the day's word, and adding a workout to it. */
export function RestButton({ day, onAdd }: { day: PlanDay; onAdd: (day: PlanDay) => void }) {
  return (
    <button type="button" className="plan-rest" onClick={() => onAdd(day)} aria-label={`Add a workout on ${spokenDay(day)}`}>
      <span className="rest-word">Rest</span>
      <span className="rest-add">
        <Icon name="plus" size={18} />
      </span>
    </button>
  )
}

/** The ⋯ of a workout row: Ride and Move to… while it is still to ride, and Delete. */
export function RowMenu({ entry, canRide, canMove, actions }: EntryAbilities & { entry: PlanEntry; actions: EntryActions }) {
  const name = entry.workout.name
  return (
    <Menu
      label={name}
      triggerLabel={`Actions for ${name}`}
      triggerClassName="row-more"
      align="end"
      items={[
        ...(canRide && actions.ride !== undefined ? [{ label: 'Ride', onSelect: () => actions.ride?.(entry) }] : []),
        ...(canMove ? [{ label: 'Move to…', onSelect: () => actions.move(entry) }] : []),
        ...(entry.madeBy === 'intervals' ? [] : [{ label: 'Delete', destructive: true, onSelect: () => actions.remove(entry) }]),
      ]}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <circle cx="5" cy="12" r="1.8" />
        <circle cx="12" cy="12" r="1.8" />
        <circle cx="19" cy="12" r="1.8" />
      </svg>
    </Menu>
  )
}
