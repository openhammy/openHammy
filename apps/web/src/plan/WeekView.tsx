import { useState } from 'react'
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
import { useDesktop } from '../ui/useMediaQuery'
import { DayLoadChart, WeekBoard } from './PlanDesktop'
import { Chevron, DateColumn, ItemText, RestButton, RowMenu, Rows, StateBadge, SwipeRow, entryActions, rowPath } from './PlanRows'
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
  /** On a computer: picks a workout for the inspector. */
  readonly selectEntry?: ((entryId: string) => void) | undefined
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

/**
 * One row of the week, as a row of Hammy's grouped list: the day's date, then its workout (open it,
 * drag it to another day with a mouse, swipe it for Move and Delete, or use its ⋯) or a rest day (add one).
 */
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
    <SwipeRow
      className={classes.filter(Boolean).join(' ')}
      title={item?.entry.workout.name ?? ''}
      actions={item === null ? [] : entryActions(item.entry, row.isMovable, actions)}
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
        <RestButton day={day.day} onAdd={actions.add} />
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
          <RowMenu entry={item.entry} canMove={row.isMovable} actions={actions} />
        </>
      )}
    </SwipeRow>
  )
}

/**
 * The Plan's week: its load, the chevrons between weeks, and Monday to Sunday one row per workout or rest day.
 * On a computer (styles/desktop.css) the days are a board of seven columns, with the load of each under it;
 * the page's bar steps between weeks there, and a workout that is clicked is picked for the inspector.
 */
export function WeekView({ view, day, actions, selected = null }: { view: PlanView; day: PlanDay; actions: WeekActions; /** The workout the inspector shows. */ selected?: string | null }) {
  const week = buildWeek(view.inputs, day)
  const offset = weeksFrom(week.start, view.today)
  const [dragging, setDragging] = useState<string | null>(null)
  const [dropDay, setDropDay] = useState<PlanDay | null>(null)
  const canCopy = canCopyLastWeek(view.state.plan, week.start)
  const desktop = useDesktop()
  if (desktop) {
    return (
      <>
        {(week.hasEntries || week.load.rides > 0) && (
          <a className="week-load" href="/history" onClick={(event) => followInApp(event, '/history', navigate)} aria-label={`Week load ${loadTotal(week.load)}. ${loadLine(week.load)}. Opens History`}>
            <span className="week-load-words">
              <span>
                Week load{' '}
                <b className="t" data-testid="week-load-total">
                  {loadTotal(week.load)}
                </b>
              </span>
              <span className="muted t" data-testid="week-load-line">
                {loadLine(week.load)}
              </span>
            </span>
            <LoadBar ridden={week.load.ridden} toCome={week.load.toCome} missed={week.load.missedStress} />
          </a>
        )}
        {!week.hasEntries && (
          <section className="quiet-empty" aria-labelledby="empty-week">
            <p>
              <b id="empty-week">Nothing planned this week</b>
              <span className="muted">Put a workout on a day, or add a week from a collection.</span>
            </p>
            <div className="empty-actions">
              <button type="button" className="btn btn-primary btn-small" onClick={() => actions.add(firstAddDay(week.start, view.today))}>
                <Icon name="plus" size={16} /> Add workout
              </button>
              <button type="button" className="btn btn-soft btn-small" onClick={actions.browseCollections}>
                Browse collections
              </button>
              {canCopy && (
                <button type="button" className="btn btn-ghost btn-small" onClick={() => actions.copyLastWeek(week.start)}>
                  <Icon name="copy" size={16} /> Copy last week
                </button>
              )}
            </div>
          </section>
        )}
        <WeekBoard week={week} view={view} actions={actions} selected={selected} />
        <DayLoadChart week={week} />
      </>
    )
  }
  return (
    <>
      <section className="week-stepper" aria-label="Week">
        <button type="button" className="stepper-chevron" aria-label="Previous week" onClick={() => actions.showDay(movingWeeks(week.start, -1))}>
          <Chevron direction="left" size={22} />
        </button>
        <div className="week-title">
          <b className="t" data-testid="week-range">
            {weekRange(week.start)}
          </b>
          <span className="muted">{relativeWeek(offset)}</span>
          {!week.isCurrent && (
            <button type="button" className="link-button back-to-now" onClick={() => actions.showDay(view.today)}>
              This week
            </button>
          )}
        </div>
        <button type="button" className="stepper-chevron" aria-label="Next week" onClick={() => actions.showDay(movingWeeks(week.start, 1))}>
          <Chevron size={22} />
        </button>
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

      <section className="grouped plan-week" aria-label="Days of the week">
        <Rows>
          {week.rows.map((row) => (
            <WeekRow key={row.id} row={row} view={view} actions={actions} dragging={dragging} dropDay={dropDay} onDragging={setDragging} onDropDay={setDropDay} />
          ))}
        </Rows>
        <p className="muted grouped-footer plan-hint">
          Swipe a workout, or use its menu, to move or delete it; with a mouse, drag it onto another day. A day&apos;s workout still to ride swaps places with it; a ridden workout stays where it was ridden.
        </p>
      </section>
    </>
  )
}
