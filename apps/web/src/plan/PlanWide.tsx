import { type ReactNode, useState } from 'react'
import {
  type PlanDay,
  type PlanDayModel,
  type PlanEntry,
  type PlanViewMode,
  addDays,
  buildMonth,
  buildWeek,
  monthNames,
  monthStartAdding,
  monthStartOf,
  parsePlanDay,
  stillToRideLine,
} from '@openhammy/domain'
import { useSelectionKeys } from '../nav/selection'
import { Toolbar, ToolbarButton } from '../nav/Toolbar'
import { Icon } from '../ui/Icon'
import { SplitView } from '../ui/SplitView'
import { Legend } from './MonthView'
import { MonthGrid, PeriodStepper } from './PlanDesktop'
import { EmptyWeek, type PhonePlanActions, PlanPhoneWeek } from './PlanPhone'
import { PlannedWorkoutPage } from './PlannedWorkoutPage'
import type { PlanView } from './usePlan'

// The Plan on a wide screen (a computer, an iPad in landscape), as Hammy's iPad and Mac have it: a column and a pane side by side.
// The column is the phone's week (a strip of days, the chosen day's card, Coming up) under the Plan's heading and its Week | Month
// switch. The pane shows the workout the column has chosen (the week's own until one is), or, in Month, the calendar: Month replaces
// only the pane, the column stays where it is, minus its strip, and a day chosen in the calendar moves the column to its week.
// A workout opened from the column while the month shows is a page over it, with a way back to the month.

/** The column and the pane. */
export function PlanWideFrame({ column, pane, mode }: { column: ReactNode; pane: ReactNode; mode: PlanViewMode }) {
  return <SplitView label="Plan" paneLabel={mode === 'month' ? 'Month' : 'Workout'} column={column} pane={pane} mode={mode} />
}

/** The column's own heading, with the button that puts a workout on the day shown. */
export function PlanWideHead({ onAdd, viewSwitch }: { onAdd: () => void; viewSwitch: ReactNode }) {
  return (
    <>
      <header className="page-head plan-head pw-head">
        <h1>Plan</h1>
        <Toolbar>
          <ToolbarButton icon="plus" label="Add workout" onClick={onAdd} />
        </Toolbar>
      </header>
      <div className="plan-view-switch pw-switch">{viewSwitch}</div>
    </>
  )
}

/** A pane that has nothing to show: the word, and what to do about it. */
function PaneMessage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="pw-message" data-testid="plan-pane-empty">
      <span className="icon-tile" aria-hidden="true">
        <Icon name="plan" />
      </span>
      <p>
        <b>{title}</b>
        {children}
      </p>
    </div>
  )
}

/** The month's calendar in the pane: its months back and forth, a grid whose days name their workouts, and the day chosen in the column marked. */
function MonthPane({ view, start, chosen, onChoose }: { view: PlanView; start: PlanDay; chosen: PlanDay; onChoose: (day: PlanDay) => void }) {
  // The calendar opens on the month of the day shown, and moves on its own after that: the column stays on its week.
  const [shown, setShown] = useState<PlanDay>(start)
  const month = buildMonth(view.inputs, shown)
  const first = monthStartOf(shown)
  const title = `${monthNames[Number(first.slice(5, 7)) - 1]} ${first.slice(0, 4)}`
  const days = month.weeks.flat().map((cell) => cell.date)
  // The grid: a day to the side, a week up or down, as far as the days on show go; the column follows.
  useSelectionKeys({
    enabled: true,
    selected: days.includes(chosen) ? chosen : null,
    step: (current, key) => {
      const day = parsePlanDay(current)
      if (day === null) return null
      const next = addDays(day, key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : key === 'ArrowUp' ? -7 : 7)
      return days.includes(next) ? next : null
    },
    onSelect: onChoose,
  })
  return (
    <div className="pw-month" data-testid="plan-month">
      <header className="pw-month-head">
        <PeriodStepper unit="month" onPrevious={() => setShown(monthStartAdding(first, -1))} onNext={() => setShown(monthStartAdding(first, 1))} onToday={() => setShown(view.today)}>
          <span data-testid="month-title">{title}</span>
        </PeriodStepper>
      </header>
      <MonthGrid month={month} title={title} shown={chosen} view={view} onSelect={onChoose} />
      <div className="month-foot">
        <Legend />
        <span className="muted t" data-testid="month-still">
          {stillToRideLine(month.stillToRide)}
        </span>
      </div>
    </div>
  )
}

/** The workout the column's day shows, marked in the column and open in the pane: the one chosen while the day holds it, else the day's first still to ride, else its first. */
export function dayEntry(selected: string | null, day: PlanDayModel): string | null {
  if (selected !== null && day.items.some((item) => item.entry.id === selected)) return selected
  return (day.items.find((item) => item.status.kind !== 'done') ?? day.items[0])?.entry.id ?? null
}

/**
 * The wide Plan. `day` is the day the column shows (its week, its card); `selected` is the workout the rider opened, named in the address.
 * What the pane shows follows from the mode and the selection (PlanSelection in Hammy, domain/planWeek.ts).
 */
export function PlanWide({
  view,
  day,
  mode,
  selected,
  actions,
  viewSwitch,
  notes,
  onAdd,
  onOpen,
  onCloseOpened,
  onMove,
  onDelete,
}: {
  view: PlanView
  day: PlanDay
  mode: PlanViewMode
  /** The workout opened from the column, or null. */
  selected: string | null
  actions: PhonePlanActions
  viewSwitch: ReactNode
  /** What goes under the column: an error, a count of workouts this version can't show. */
  notes: ReactNode
  onAdd: () => void
  onOpen: (entryId: string, day: PlanDay) => void
  /** The workout opened over the month is closed: back to the calendar. */
  onCloseOpened: () => void
  onMove: (entry: PlanEntry) => void
  onDelete: (entry: PlanEntry) => void
}) {
  const showsMonth = mode === 'month'
  const week = buildWeek(view.inputs, day)
  const shown = dayEntry(selected, week.days.find((candidate) => candidate.day === day)!)
  // Over the month the pane shows a workout only while one is opened; beside the week it is always the day's.
  const overMonth = showsMonth && selected !== null && shown === selected
  const paneEntry = showsMonth && !overMonth ? null : shown
  const column = { shown: paneEntry, open: onOpen, showStrip: !showsMonth }

  const pane =
    paneEntry !== null ? (
      <PlannedWorkoutPage
        key={paneEntry}
        view={view}
        entryId={paneEntry}
        backTo={() => '/plan'}
        onMove={onMove}
        onDelete={onDelete}
        embedded
        back={
          !overMonth ? undefined : (
            <button type="button" className="pw-back" onClick={onCloseOpened}>
              <Icon name="back" size={18} />
              Month
            </button>
          )
        }
      />
    ) : showsMonth ? (
      <MonthPane key={mode} view={view} start={day} chosen={day} onChoose={actions.showDay} />
    ) : week.hasEntries ? (
      <PaneMessage title="Rest day">Nothing is planned on this day. Choose a day with a workout, or add one.</PaneMessage>
    ) : (
      <div className="pw-empty">
        <EmptyWeek view={view} week={week} actions={actions} day={day} />
      </div>
    )

  return (
    <PlanWideFrame
      mode={mode}
      column={
        <>
          <PlanWideHead onAdd={onAdd} viewSwitch={viewSwitch} />
          {notes}
          <PlanPhoneWeek view={view} day={day} actions={actions} column={column} />
        </>
      }
      pane={pane}
    />
  )
}
