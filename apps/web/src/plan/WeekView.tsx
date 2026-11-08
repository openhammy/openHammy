import { useEffect, useRef, useState } from 'react'
import {
  type PlanDay,
  type PlanDayModel,
  type PlanEntry,
  type PlanRow,
  buildWeek,
  canCopyLastWeek,
  firstAddDay,
  loadLine,
  loadTotal,
  movingWeeks,
  relativeWeek,
  weekRange,
  weeksFrom,
} from '@openhammy/domain'
import { Icon } from '../ui/Icon'
import { followInApp } from '../history/links'
import { navigate } from '../router'
import { Chevron, DateColumn, ItemText, Rows, StateBadge, rowPath, spokenDay } from './PlanRows'
import type { PlanView } from './usePlan'

/** What the week's rows can ask for: the page decides what each does. */
export interface WeekActions {
  readonly add: (day: PlanDay) => void
  readonly move: (entry: PlanEntry) => void
  readonly remove: (entry: PlanEntry) => void
  readonly drop: (entryId: string, day: PlanDay) => void
  readonly copyLastWeek: (monday: PlanDay) => void
  readonly browseCollections: () => void
  readonly showDay: (day: PlanDay) => void
}

/** Week load: ridden against planned, as the three parts the bar draws. */
function LoadBar({ ridden, toCome, missed }: { ridden: number; toCome: number; missed: number }) {
  const total = ridden + toCome + missed
  const share = (value: number): string => (total > 0 ? `${(value / total) * 100}%` : '0%')
  return (
    <div className="load-bar" aria-hidden="true">
      <i className="ridden" style={{ width: share(ridden) }} />
      <i className="to-come" style={{ width: share(toCome) }} />
      <i className="missed" style={{ width: share(missed) }} />
    </div>
  )
}

/** The "…" menu of a workout row: Move to… while it is still to ride, and Delete. */
function RowMenu({ entry, canMove, actions, label }: { entry: PlanEntry; canMove: boolean; actions: WeekActions; label: string }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent): void => {
      if (box.current !== null && !box.current.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <div className="row-menu" ref={box}>
      <button type="button" className="icon-button" aria-label={`Actions for ${label}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      {open && (
        <div className="menu" role="menu" aria-label={`Actions for ${label}`}>
          {canMove && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false)
                actions.move(entry)
              }}
            >
              <Icon name="plan" size={18} /> Move to…
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="danger"
            onClick={() => {
              setOpen(false)
              actions.remove(entry)
            }}
          >
            <Icon name="trash" size={18} /> Delete
          </button>
        </div>
      )}
    </div>
  )
}

/** One row of the week: a workout (open it, drag it to another day, move or delete it) or a rest day (add one). */
function WeekRow({
  row,
  view,
  actions,
  dragging,
  dropDay,
  onDragging,
  onDropDay,
}: {
  row: PlanRow
  view: PlanView
  actions: WeekActions
  dragging: string | null
  dropDay: PlanDay | null
  onDragging: (id: string | null) => void
  onDropDay: (day: PlanDay | null) => void
}) {
  const day: PlanDayModel = row.day
  const item = row.item
  const path = rowPath(row)
  const classes = ['plan-row', day.isToday ? 'today' : '', dropDay === day.day && dragging !== null ? 'drop-target' : '', item !== null && dragging === item.entry.id ? 'lifted' : '']
  return (
    <li
      className={classes.filter(Boolean).join(' ')}
      data-day={day.day}
      data-state={item?.status.kind ?? 'rest'}
      draggable={row.isMovable}
      onDragStart={(event) => {
        if (item === null) return
        event.dataTransfer.setData('text/plain', item.entry.id)
        event.dataTransfer.effectAllowed = 'move'
        onDragging(item.entry.id)
      }}
      onDragEnd={() => {
        onDragging(null)
        onDropDay(null)
      }}
      onDragOver={(event) => {
        if (dragging === null) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        if (dropDay !== day.day) onDropDay(day.day)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null) && dropDay === day.day) onDropDay(null)
      }}
      onDrop={(event) => {
        if (dragging === null) return
        event.preventDefault()
        const id = dragging
        onDragging(null)
        onDropDay(null)
        actions.drop(id, day.day)
      }}
    >
      <DateColumn day={day.day} isToday={day.isToday} />
      {item === null ? (
        <button type="button" className="plan-rest" onClick={() => actions.add(day.day)} aria-label={`Add a workout on ${spokenDay(day.day)}`}>
          <span className="rest-word">Rest</span>
          <span className="rest-add">
            <Icon name="plus" size={18} />
          </span>
        </button>
      ) : (
        <>
          <a className="plan-open" href={path ?? '#'} draggable={false} onClick={(event) => path !== null && followInApp(event, path, navigate)}>
            {row.isMovable && (
              <span className="grip" aria-hidden="true">
                <Icon name="grip" size={18} />
              </span>
            )}
            <ItemText item={item} catalog={view.catalog} />
            <StateBadge status={item.status} />
            <Chevron />
          </a>
          <RowMenu entry={item.entry} canMove={row.isMovable} actions={actions} label={item.entry.workout.name} />
        </>
      )}
    </li>
  )
}

/** The Plan's week: its load, the chevrons between weeks, and Monday to Sunday one row per workout or rest day. */
export function WeekView({ view, day, actions }: { view: PlanView; day: PlanDay; actions: WeekActions }) {
  const week = buildWeek(view.inputs, day)
  const offset = weeksFrom(week.start, view.today)
  const [dragging, setDragging] = useState<string | null>(null)
  const [dropDay, setDropDay] = useState<PlanDay | null>(null)
  const canCopy = canCopyLastWeek(view.state.plan, week.start)
  return (
    <>
      <section className="card week-switcher" aria-label="Week">
        <button type="button" className="icon-button" aria-label="Previous week" onClick={() => actions.showDay(movingWeeks(week.start, -1))}>
          <Chevron direction="left" size={20} />
        </button>
        <div className="week-title">
          <b className="t" data-testid="week-range">
            {weekRange(week.start)}
          </b>
          <span className="muted">{relativeWeek(offset)}</span>
        </div>
        <button type="button" className="icon-button" aria-label="Next week" onClick={() => actions.showDay(movingWeeks(week.start, 1))}>
          <Chevron size={20} />
        </button>
        {!week.isCurrent && (
          <button type="button" className="btn btn-soft btn-small" onClick={() => actions.showDay(view.today)}>
            This week
          </button>
        )}
      </section>

      {(week.hasEntries || week.load.rides > 0) && (
        <a className="card load-card" href="/history" onClick={(event) => followInApp(event, '/history', navigate)} aria-label={`Week load ${loadTotal(week.load)}. ${loadLine(week.load)}. Opens History`}>
          <div className="load-head">
            <h2>Week load</h2>
            <b className="t" data-testid="week-load-total">
              {loadTotal(week.load)}
            </b>
          </div>
          <LoadBar ridden={week.load.ridden} toCome={week.load.toCome} missed={week.load.missedStress} />
          <p className="muted small t" data-testid="week-load-line">
            {loadLine(week.load)}
          </p>
        </a>
      )}

      {!week.hasEntries && (
        <section className="card empty-card" aria-labelledby="empty-week">
          <h2 id="empty-week">Nothing planned this week</h2>
          <p className="muted">Put a workout on a day, or add a week from a collection. You can still ride anything from the Library without a plan.</p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary btn-small" onClick={() => actions.add(firstAddDay(week.start, view.today))}>
              <Icon name="plus" size={18} /> Add workout
            </button>
            <button type="button" className="btn btn-soft btn-small" onClick={actions.browseCollections}>
              Browse collections
            </button>
            {canCopy && (
              <button type="button" className="btn btn-ghost btn-small" onClick={() => actions.copyLastWeek(week.start)}>
                <Icon name="copy" size={18} /> Copy last week
              </button>
            )}
          </div>
        </section>
      )}

      <section className="card plan-week" aria-label="Days of the week">
        <Rows>
          {week.rows.map((row) => (
            <WeekRow key={row.id} row={row} view={view} actions={actions} dragging={dragging} dropDay={dropDay} onDragging={setDragging} onDropDay={setDropDay} />
          ))}
        </Rows>
        <p className="muted small plan-hint">Drag a workout onto another day, or use its menu. A day&apos;s workout still to ride swaps places with it; a ridden workout stays where it was ridden.</p>
      </section>
    </>
  )
}
