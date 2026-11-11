import { useState } from 'react'
import {
  type PlanDay,
  type PlanEntry,
  type PlanViewMode,
  type Rider,
  addDays,
  buildMonth,
  buildWeek,
  defaultMonthSelection,
  deletedMessage,
  firstAddDay,
  libraryWorkoutOf,
  monthNames,
  monthStartAdding,
  monthStartOf,
  movingWeeks,
  parsePlanDay,
  planViewMode,
  planViewStorageKey,
  weekRange,
  weekStartOf,
} from '@openhammy/domain'
import { useRideLauncher } from '../ride/RideProvider'
import { type ArrowKey, stepInList, useSelection, useSelectionKeys, withSelection } from '../nav/selection'
import { goBack, navigate, previousEntry, replaceAddress, usePathname, useSearch } from '../router'
import { SegmentedControl } from '../ui/controls/SegmentedControl'
import { Toolbar, ToolbarButton, ToolbarTextButton } from '../nav/Toolbar'
import { useDesktop, usePhone } from '../ui/useMediaQuery'
import { PeriodStepper } from './PlanDesktop'
import { AddWorkoutDialog, MoveDialog } from './PlanPicker'
import { MonthView } from './MonthView'
import { DayInspector, EntryInspector } from './PlanInspector'
import { PlannedWorkoutPage } from './PlannedWorkoutPage'
import { useNotice } from './PlanProvider'
import { parsePlanPath, phonePlanPath, planBackPath, planDayFromSearch, planListPath } from './planRoutes'
import { type PlanView, usePlanView } from './usePlan'
import { PlanPhoneWeek } from './PlanPhone'
import { WeekView } from './WeekView'

function storedMode(): PlanViewMode {
  try {
    return planViewMode(window.localStorage.getItem(planViewStorageKey))
  } catch {
    return 'week'
  }
}

function storeMode(mode: PlanViewMode): void {
  try {
    window.localStorage.setItem(planViewStorageKey, mode)
  } catch {
    // The choice just isn't remembered.
  }
}

type Dialog = { readonly kind: 'add'; readonly day: PlanDay } | { readonly kind: 'move'; readonly entry: PlanEntry } | { readonly kind: 'swap'; readonly entry: PlanEntry } | null

function Loading({ view }: { view: PlanView }) {
  if (view.state.status === 'failed' || view.catalogFailed) {
    return (
      <section className="card empty-card" aria-label="The plan couldn't be loaded">
        <h2>Couldn&apos;t load your plan</h2>
        <p className="muted" role="alert">
          {view.state.error ?? "The curated workouts didn't load. Check your connection and try again."}
        </p>
        <div className="empty-actions">
          <button
            type="button"
            className="btn btn-primary btn-small"
            onClick={() => {
              view.retryCatalog()
              view.reload()
            }}
          >
            Try again
          </button>
        </div>
      </section>
    )
  }
  return (
    <p className="muted" role="status">
      Loading your plan…
    </p>
  )
}

/**
 * The Plan, as Hammy's: a large title with + in the toolbar, Week or Month, then one week at a time
 * (Monday to Sunday) with its load, or the month as a calendar. Workouts move between days by dragging,
 * by a swipe or the row's ⋯ (Move to…), are deleted with Undo, and are added to a rest day from the Library.
 *
 * On a computer a workout clicked on the week's board, or a day clicked in the month's grid, is picked
 * for the inspector (PlanInspector.tsx): it is named in the address (`?entry=`, `?sel=`), the arrow keys
 * move from one to the next, and Escape closes it.
 */
export function PlanPage({ rider, now }: { rider: Rider; now?: Date }) {
  const view = usePlanView(rider, now)
  const route = parsePlanPath(usePathname())
  const search = useSearch()
  const { showNotice } = useNotice()
  const [mode, setMode] = useState<PlanViewMode>(storedMode)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [picked, setPicked] = useState<PlanDay | null>(null)
  const desktop = useDesktop()
  // On a phone the week is a strip of days and Month is one tap away in the toolbar; the choice isn't kept, so the Plan opens on the week.
  const phone = usePhone()
  const [phoneMode, setPhoneMode] = useState<PlanViewMode>('week')
  const shownMode = phone ? phoneMode : mode

  const shown = planDayFromSearch(search) ?? view.today
  const showDay = (day: PlanDay): void => {
    setPicked(null)
    replaceAddress(phone && shownMode === 'week' ? phonePlanPath(day, view.today) : planListPath(day, view.today, shownMode))
  }
  const switchMode = (next: PlanViewMode): void => {
    if (phone) {
      setPhoneMode(next)
      return
    }
    setMode(next)
    storeMode(next)
    // What was picked belongs to the view it was picked in.
    if (window.location.search.includes('entry=') || window.location.search.includes('sel=')) replaceAddress(planListPath(shown, view.today, next))
  }
  const backFrom = (day: PlanDay): string => planBackPath(day, previousEntry(), view.today, shownMode)

  // What the inspector shows: a workout of the week on show, or a day of the month on show.
  const listed = desktop && route.kind === 'list' && view.ready
  const entrySelection = useSelection('entry', listed && mode === 'week')
  const daySelection = useSelection('sel', listed && mode === 'month')
  const week = listed && mode === 'week' ? buildWeek(view.inputs, shown) : null
  const month = listed && mode === 'month' ? buildMonth(view.inputs, shown) : null
  const weekRows = week === null ? [] : week.rows.filter((row) => row.item !== null)
  const pickedRow = weekRows.find((row) => row.item?.entry.id === entrySelection.id)
  const monthDays = month === null ? [] : month.weeks.flat()
  const pickedDay = daySelection.id === null ? null : parsePlanDay(daySelection.id)
  const pickedCell = pickedDay === null ? undefined : monthDays.find((cell) => cell.date === pickedDay)
  const selected = desktop ? (pickedCell?.date ?? null) : picked !== null && picked.slice(0, 7) === shown.slice(0, 7) ? picked : defaultMonthSelection(shown, view.today)
  useSelectionKeys({
    enabled: listed,
    selected: mode === 'week' ? (pickedRow?.item?.entry.id ?? null) : (pickedCell?.date ?? null),
    step: (current: string, key: ArrowKey): string | null => {
      if (mode === 'week') {
        // The board reads left to right: Left and Up go to the workout before, Right and Down to the one after.
        const order = weekRows.flatMap((row) => (row.item === null ? [] : [row.item.entry.id]))
        return stepInList(order, current, key === 'ArrowLeft' ? 'ArrowUp' : key === 'ArrowRight' ? 'ArrowDown' : key)
      }
      // The grid: a day to the side, a week up or down, as far as the days on show go.
      const day = parsePlanDay(current)
      if (day === null) return null
      const next = addDays(day, key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : key === 'ArrowUp' ? -7 : 7)
      return monthDays.some((cell) => cell.date === next) ? next : null
    },
    onSelect: mode === 'week' ? entrySelection.select : daySelection.select,
  })

  const remove = async (entry: PlanEntry): Promise<void> => {
    const outcome = await view.store.remove(entry.id)
    if (outcome.kind === 'failed') return
    if (route.kind === 'workout') goBack(backFrom(entry.day))
    // The inspector closes with the workout it showed.
    else if (entrySelection.id === entry.id) entrySelection.clear()
    showNotice(deletedMessage(entry), async () => void (await view.store.reinstate(outcome.value)))
  }

  /** Swap: the workout that was just added takes the place of `old`, which comes off the day; Undo puts it back. */
  const swapOut = async (old: PlanEntry, undoAdd: () => Promise<void>): Promise<void> => {
    const outcome = await view.store.remove(old.id)
    if (outcome.kind === 'failed') return
    showNotice(`${old.workout.name} swapped out`, async () => {
      await view.store.reinstate(outcome.value)
      await undoAdd()
    })
  }

  const ride = useRideLauncher()
  const actions = {
    ride: ride === null ? undefined : (entry: PlanEntry) => ride(libraryWorkoutOf(entry.workout, view.catalog), entry.id),
    add: (day: PlanDay) => setDialog({ kind: 'add', day }),
    move: (entry: PlanEntry) => setDialog({ kind: 'move', entry }),
    swap: (entry: PlanEntry) => setDialog({ kind: 'swap', entry }),
    remove: (entry: PlanEntry) => void remove(entry),
    drop: (id: string, day: PlanDay) => void view.store.drop(id, day),
    copyLastWeek: (monday: PlanDay) => void view.store.copyLastWeek(monday),
    browseCollections: () => navigate('/library/collections'),
    showDay,
    // A day of the month: on a computer it is picked for the inspector, and a second click lets it go.
    select: desktop ? (day: PlanDay) => (daySelection.id === day ? daySelection.clear() : daySelection.select(day)) : setPicked,
    selectEntry: desktop ? entrySelection.select : undefined,
  }

  const addDay =
    phone && shownMode === 'week' && route.kind === 'list'
      ? shown
      : shownMode === 'week' || route.kind === 'workout'
        ? firstAddDay(weekStartOf(shown), view.today)
        : (selected ?? defaultMonthSelection(shown, view.today))

  const viewSwitch = (
    <SegmentedControl
      wide
      label="View"
      segments={[
        { value: 'week', label: 'Week' },
        { value: 'month', label: 'Month' },
      ]}
      value={shownMode}
      onChange={switchMode}
    />
  )
  const monthStart = monthStartOf(shown)

  return (
    <>
      {route.kind !== 'list' ? (
        // A planned workout's title is its name; the section's stays for the outline.
        <h1 className="sr-only">Plan</h1>
      ) : desktop ? (
        // On a computer the bar holds it all: Week or Month, the weeks or months back and forth, and Add workout.
        <header className="page-head plan-head plan-bar">
          <h1>Plan</h1>
          {viewSwitch}
          {mode === 'week' ? (
            <PeriodStepper
              unit="week"
              onPrevious={() => showDay(movingWeeks(weekStartOf(shown), -1))}
              onNext={() => showDay(movingWeeks(weekStartOf(shown), 1))}
              onToday={() => showDay(view.today)}
            >
              <span data-testid="week-range">{weekRange(weekStartOf(shown))}</span>
            </PeriodStepper>
          ) : (
            <PeriodStepper unit="month" onPrevious={() => showDay(monthStartAdding(monthStart, -1))} onNext={() => showDay(monthStartAdding(monthStart, 1))} onToday={() => showDay(view.today)}>
              <span data-testid="month-title">
                {monthNames[Number(monthStart.slice(5, 7)) - 1]} {monthStart.slice(0, 4)}
              </span>
            </PeriodStepper>
          )}
          <Toolbar>
            <ToolbarButton icon="plus" label="Add workout" onClick={() => actions.add(addDay)} />
          </Toolbar>
        </header>
      ) : phone ? (
        <header className="page-head plan-head">
          <h1>Plan</h1>
          <Toolbar>
            <ToolbarTextButton label={shownMode === 'week' ? 'Month' : 'Week'} onClick={() => switchMode(shownMode === 'week' ? 'month' : 'week')} />
            <ToolbarButton icon="plus" label="Add workout" onClick={() => actions.add(addDay)} />
          </Toolbar>
        </header>
      ) : (
        <>
          <header className="page-head plan-head">
            <h1>Plan</h1>
            <Toolbar>
              <ToolbarButton icon="plus" label="Add workout" onClick={() => actions.add(addDay)} />
            </Toolbar>
          </header>
          <div className="plan-view-switch">{viewSwitch}</div>
        </>
      )}

      {view.state.error !== null && view.state.status === 'ready' && (
        <p className="field-error" role="alert" data-testid="plan-error">
          {view.state.error}
        </p>
      )}
      {!view.ready ? (
        <Loading view={view} />
      ) : route.kind === 'workout' ? (
        <PlannedWorkoutPage view={view} entryId={route.id} backTo={backFrom} onMove={actions.move} onDelete={actions.remove} />
      ) : (
        <>
          {shownMode === 'week' ? (
            phone ? <PlanPhoneWeek view={view} day={shown} actions={actions} /> : <WeekView view={view} day={shown} actions={actions} selected={pickedRow?.item?.entry.id ?? null} />
          ) : (
            <MonthView view={view} day={shown} selected={selected} actions={actions} />
          )}
          {view.state.hidden > 0 && (
            <p className="muted small">
              {view.state.hidden === 1 ? '1 planned workout' : `${view.state.hidden} planned workouts`} can&apos;t be shown by this version of openHammy.
            </p>
          )}
        </>
      )}

      {pickedRow !== undefined && pickedRow.item !== null && <EntryInspector row={pickedRow} item={pickedRow.item} view={view} actions={actions} onClose={entrySelection.clear} />}
      {pickedCell !== undefined && (
        <DayInspector
          day={pickedCell.day}
          view={view}
          actions={actions}
          pathFor={(day) => withSelection(planListPath(day, view.today, mode), 'sel', day)}
          onClose={daySelection.clear}
        />
      )}

      {dialog?.kind === 'add' && (
        <AddWorkoutDialog
          view={view}
          day={dialog.day}
          onClose={() => setDialog(null)}
          onAdded={(message, undo) => {
            setDialog(null)
            if (message !== null) showNotice(message, undo)
          }}
        />
      )}
      {dialog?.kind === 'swap' && (
        <AddWorkoutDialog
          view={view}
          day={dialog.entry.day}
          swapping={dialog.entry}
          onClose={() => setDialog(null)}
          onAdded={(_message, undo) => {
            const old = dialog.entry
            setDialog(null)
            void swapOut(old, undo)
          }}
        />
      )}
      {dialog?.kind === 'move' && <MoveDialog view={view} entry={dialog.entry} onClose={() => setDialog(null)} onMoved={() => setDialog(null)} />}
    </>
  )
}
