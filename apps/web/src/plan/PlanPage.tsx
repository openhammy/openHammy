import { useState } from 'react'
import {
  type PlanDay,
  type PlanEntry,
  type PlanViewMode,
  type Rider,
  defaultMonthSelection,
  deletedMessage,
  firstAddDay,
  libraryWorkoutOf,
  monthNames,
  monthStartAdding,
  monthStartOf,
  movingWeeks,
  planViewMode,
  planViewStorageKey,
  weekRange,
  weekStartOf,
} from '@openhammy/domain'
import { useRideLauncher } from '../ride/RideProvider'
import { goBack, navigate, previousEntry, replaceAddress, usePathname, useSearch } from '../router'
import { SegmentedControl } from '../ui/controls/SegmentedControl'
import { Toolbar, ToolbarButton } from '../nav/Toolbar'
import { useDesktop } from '../ui/useMediaQuery'
import { PeriodStepper } from './PlanDesktop'
import { AddWorkoutDialog, MoveDialog } from './PlanPicker'
import { MonthView } from './MonthView'
import { PlannedWorkoutPage } from './PlannedWorkoutPage'
import { useNotice } from './PlanProvider'
import { parsePlanPath, planBackPath, planDayFromSearch, planListPath } from './planRoutes'
import { type PlanView, usePlanView } from './usePlan'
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

type Dialog = { readonly kind: 'add'; readonly day: PlanDay } | { readonly kind: 'move'; readonly entry: PlanEntry } | null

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

  const shown = planDayFromSearch(search) ?? view.today
  const showDay = (day: PlanDay): void => {
    setPicked(null)
    replaceAddress(planListPath(day, view.today, mode))
  }
  const switchMode = (next: PlanViewMode): void => {
    setMode(next)
    storeMode(next)
  }
  const backFrom = (day: PlanDay): string => planBackPath(day, previousEntry(), view.today, mode)
  const selected = picked !== null && picked.slice(0, 7) === shown.slice(0, 7) ? picked : defaultMonthSelection(shown, view.today)

  const remove = async (entry: PlanEntry): Promise<void> => {
    const outcome = await view.store.remove(entry.id)
    if (outcome.kind === 'failed') return
    if (route.kind === 'workout') goBack(backFrom(entry.day))
    showNotice(deletedMessage(entry), async () => void (await view.store.reinstate(outcome.value)))
  }

  const ride = useRideLauncher()
  const actions = {
    ride: ride === null ? undefined : (entry: PlanEntry) => ride(libraryWorkoutOf(entry.workout, view.catalog), entry.id),
    add: (day: PlanDay) => setDialog({ kind: 'add', day }),
    move: (entry: PlanEntry) => setDialog({ kind: 'move', entry }),
    remove: (entry: PlanEntry) => void remove(entry),
    drop: (id: string, day: PlanDay) => void view.store.drop(id, day),
    copyLastWeek: (monday: PlanDay) => void view.store.copyLastWeek(monday),
    browseCollections: () => navigate('/library/collections'),
    showDay,
    select: setPicked,
  }

  const addDay = mode === 'week' || route.kind === 'workout' ? firstAddDay(weekStartOf(shown), view.today) : selected

  const viewSwitch = (
    <SegmentedControl
      wide
      label="View"
      segments={[
        { value: 'week', label: 'Week' },
        { value: 'month', label: 'Month' },
      ]}
      value={mode}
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
          {mode === 'week' ? (
            <WeekView view={view} day={shown} actions={actions} />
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

      {dialog?.kind === 'add' && (
        <AddWorkoutDialog
          view={view}
          day={dialog.day}
          onClose={() => setDialog(null)}
          onAdded={(message, undo) => {
            setDialog(null)
            if (message !== null && undo !== null) showNotice(message, undo)
          }}
        />
      )}
      {dialog?.kind === 'move' && <MoveDialog view={view} entry={dialog.entry} onClose={() => setDialog(null)} onMoved={() => setDialog(null)} />}
    </>
  )
}
