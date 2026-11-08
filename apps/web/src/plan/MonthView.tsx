import {
  type MonthCell,
  type PlanDay,
  type PlanDayModel,
  type PlanEntry,
  buildMonth,
  comingUp,
  dayDate,
  dayHeading,
  markerWord,
  monthNames,
  monthStartAdding,
  monthStartOf,
  rowsOf,
  stillToRideLine,
} from '@openhammy/domain'
import { followInApp } from '../history/links'
import { Icon } from '../ui/Icon'
import { navigate } from '../router'
import { Chevron, DateColumn, ItemText, StateBadge, rowPath, spokenDay } from './PlanRows'
import type { PlanView } from './usePlan'

export interface MonthActions {
  readonly add: (day: PlanDay) => void
  readonly move: (entry: PlanEntry) => void
  readonly remove: (entry: PlanEntry) => void
  readonly showDay: (day: PlanDay) => void
  readonly select: (day: PlanDay) => void
}

const weekdayHeads = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const

/** What a cell says of its day, for a screen reader and for the eye: the marker's glyph and word. */
function MarkerGlyph({ marker }: { marker: NonNullable<MonthCell['marker']> }) {
  return (
    <svg className={`marker marker-${marker}`} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {marker === 'done' && <path d="M5.5 12.5l4.2 4.2L18.5 8" />}
      {marker === 'missed' && <path d="M12 6v7M12 17.2v.1" />}
      {marker === 'planned' && <circle cx="12" cy="12" r="4" />}
    </svg>
  )
}

function cellLabel(cell: MonthCell): string {
  const parts = [spokenDay(cell.date)]
  if (cell.isToday) parts.push('Today')
  if (cell.marker !== null) parts.push(markerWord[cell.marker])
  const names = cell.day.items.map((item) => item.entry.workout.name)
  if (names.length > 0) parts.push(names.join(', '))
  return parts.join(', ')
}

/** The selected day's workouts, each opening like its row in the week, or the rest day's Add. */
function DayCard({ day, view, actions }: { day: PlanDayModel; view: PlanView; actions: MonthActions }) {
  const rows = rowsOf([day])
  return (
    <section className="card day-card" aria-label={dayHeading(day.day, day.isToday)}>
      <h2 data-testid="month-day-heading">{dayHeading(day.day, day.isToday)}</h2>
      <ul className="plan-rows">
        {rows.map((row) => {
          const path = rowPath(row)
          return (
            <li key={row.id} className="plan-row" data-state={row.item?.status.kind ?? 'rest'}>
              {row.item === null ? (
                <button type="button" className="plan-rest" onClick={() => actions.add(day.day)} aria-label={`Add a workout on ${spokenDay(day.day)}`}>
                  <span className="rest-word">Rest</span>
                  <span className="rest-add">
                    <Icon name="plus" size={18} />
                  </span>
                </button>
              ) : (
                <>
                  <a className="plan-open" href={path ?? '#'} onClick={(event) => path !== null && followInApp(event, path, navigate)}>
                    <ItemText item={row.item} catalog={view.catalog} />
                    <StateBadge status={row.item.status} />
                    <Chevron />
                  </a>
                  {row.isMovable && (
                    <button type="button" className="btn btn-soft btn-small" onClick={() => actions.move(row.item!.entry)}>
                      Move to…
                    </button>
                  )}
                  <button type="button" className="icon-button" aria-label={`Delete ${row.item.entry.workout.name}`} onClick={() => actions.remove(row.item!.entry)}>
                    <Icon name="trash" size={18} />
                  </button>
                </>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** The Plan's month: a Monday-first calendar with Done, Missed and Planned days, the selected day's card, and what is coming up. */
export function MonthView({ view, day, selected, actions }: { view: PlanView; day: PlanDay; selected: PlanDay; actions: MonthActions }) {
  const month = buildMonth(view.inputs, day)
  const start = monthStartOf(day)
  const { year, month: monthNumber } = { year: Number(start.slice(0, 4)), month: Number(start.slice(5, 7)) }
  const shown = month.weeks.flat().find((cell) => cell.date === selected) ?? month.weeks.flat().find((cell) => cell.date === month.defaultSelection)
  const coming = comingUp(selected, view.inputs, 4)
  return (
    <div className="month-layout">
      <section className="card month-card" aria-label="Month">
        <div className="month-head">
          <button type="button" className="icon-button" aria-label="Previous month" onClick={() => actions.showDay(monthStartAdding(start, -1))}>
            <Chevron direction="left" size={20} />
          </button>
          <div className="week-title">
            <b data-testid="month-title">
              {monthNames[monthNumber - 1]} {year}
            </b>
            <span className="muted t" data-testid="month-still">
              {stillToRideLine(month.stillToRide)}
            </span>
          </div>
          <button type="button" className="icon-button" aria-label="Next month" onClick={() => actions.showDay(monthStartAdding(start, 1))}>
            <Chevron size={20} />
          </button>
          {!month.start.startsWith(view.today.slice(0, 7)) && (
            <button type="button" className="btn btn-soft btn-small" onClick={() => actions.showDay(view.today)}>
              This month
            </button>
          )}
        </div>
        <div className="calendar" role="group" aria-label={`${monthNames[monthNumber - 1]} ${year}, pick a day`}>
          <div className="calendar-heads" aria-hidden="true">
            {weekdayHeads.map((name) => (
              <span key={name}>{name}</span>
            ))}
          </div>
          {month.weeks.map((cells) => (
            <div key={cells[0]?.date} className="calendar-week">
              {cells.map((cell) => (
                <button
                  key={cell.date}
                  type="button"
                  className={['day', cell.isInMonth ? '' : 'outside', cell.isToday ? 'today' : '', cell.date === shown?.date ? 'selected' : '', cell.marker ?? ''].filter(Boolean).join(' ')}
                  data-day={cell.date}
                  data-marker={cell.marker ?? 'none'}
                  aria-label={cellLabel(cell)}
                  aria-pressed={cell.date === shown?.date}
                  onClick={() => actions.select(cell.date)}
                >
                  <span className="day-number">{dayDate(cell.date).getDate()}</span>
                  {cell.marker !== null && <MarkerGlyph marker={cell.marker} />}
                </button>
              ))}
            </div>
          ))}
        </div>
        <ul className="legend" aria-label="Legend">
          <li>
            <MarkerGlyph marker="done" /> Done
          </li>
          <li>
            <MarkerGlyph marker="missed" /> Missed
          </li>
          <li>
            <MarkerGlyph marker="planned" /> Planned
          </li>
        </ul>
      </section>
      <div className="month-side">
        {shown !== undefined && <DayCard day={shown.day} view={view} actions={actions} />}
        {coming.length > 0 && (
          <section className="card" aria-labelledby="coming-up">
            <h2 id="coming-up">Coming up</h2>
            <ul className="plan-rows">
              {coming.map((item) => (
                <li key={item.entry.id} className="plan-row" data-state={item.status.kind}>
                  <DateColumn day={item.entry.day} isToday={false} />
                  <a className="plan-open" href={`/plan/workout/${item.entry.id}`} onClick={(event) => followInApp(event, `/plan/workout/${item.entry.id}`, navigate)}>
                    <ItemText item={item} catalog={view.catalog} />
                    <Chevron />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}
