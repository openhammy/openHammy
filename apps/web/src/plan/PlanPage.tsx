import { useEffect, useState } from 'react'
import {
  type PlanDay,
  type PlanEntry,
  type PlanViewMode,
  type Rider,
  defaultMonthSelection,
  deletedMessage,
  findEntry,
  firstAddDay,
  isDeleted,
  libraryWorkoutOf,
  planViewMode,
  planViewStorageKey,
  weekStartOf,
} from '@openhammy/domain'
import { useRideLauncher } from '../ride/RideProvider'
import { useSelection, withSelection } from '../nav/selection'
import { goBack, navigate, previousEntry, replaceAddress, usePathname, useSearch } from '../router'
import { SegmentedControl } from '../ui/controls/SegmentedControl'
import { Toolbar, ToolbarButton } from '../nav/Toolbar'
import { usePhone, useWide } from '../ui/useMediaQuery'
import { AddWorkoutDialog, MoveDialog } from './PlanPicker'
import { MonthView } from './MonthView'
import { PlannedWorkoutPage } from './PlannedWorkoutPage'
import { useNotice } from './PlanProvider'
import { parsePlanPath, phonePlanPath, planBackPath, planDayFromSearch, planListPath } from './planRoutes'
import { type PlanView, usePlanView } from './usePlan'
import { PlanPhoneWeek } from './PlanPhone'
import { PlanSyncNotes } from './PlanSyncNotes'
import { PlanWide, PlanWideFrame, PlanWideHead } from './PlanWide'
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
 * On a wide screen (a computer, an iPad in landscape) the Plan is a column beside a pane (PlanWide.tsx): the week's strip,
 * the chosen day's card and Coming up on the left, the workout it has chosen on the right, or the month's calendar in
 * Month. The chosen workout is named in the address (`?entry=`), so a reload shows it and the browser's Back closes it.
 */
export function PlanPage({ rider, now }: { rider: Rider; now?: Date }) {
  const view = usePlanView(rider, now)
  const route = parsePlanPath(usePathname())
  const search = useSearch()
  const { showNotice } = useNotice()
  const [mode, setMode] = useState<PlanViewMode>(storedMode)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [picked, setPicked] = useState<PlanDay | null>(null)
  const wide = useWide()
  // On a phone the week is a strip of days and Month is one tap away in the toolbar; the choice isn't kept, so the Plan opens on the week.
  const phone = usePhone()
  const [phoneMode, setPhoneMode] = useState<PlanViewMode>('week')
  const shownMode = phone ? phoneMode : mode

  // The workout opened from the wide Plan's column is named in the address; a workout's own page address shows it in the pane too.
  const entrySelection = useSelection('entry', wide)
  const routed = wide && route.kind === 'workout' ? findEntry(view.state.plan, route.id) : undefined
  const opened = route.kind === 'workout' ? (routed === undefined || isDeleted(routed) ? null : routed) : null
  const selectedId = wide ? (route.kind === 'workout' ? (opened?.id ?? null) : entrySelection.id) : null
  const shown = (wide && opened !== null ? opened.day : null) ?? planDayFromSearch(search) ?? view.today
  const listPath = (day: PlanDay): string => (wide || (phone && shownMode === 'week') ? phonePlanPath(day, view.today) : planListPath(day, view.today, shownMode))
  // On a wide screen a workout's own address opens the Plan on it: the address becomes the list's with the workout chosen.
  const normalise = wide && route.kind === 'workout' && view.ready
  const normalised = opened === null ? planListPath(view.today, view.today, 'week') : withSelection(phonePlanPath(opened.day, view.today), 'entry', opened.id)
  useEffect(() => {
    if (normalise) replaceAddress(normalised)
  }, [normalise, normalised])

  const showDay = (day: PlanDay): void => {
    setPicked(null)
    replaceAddress(listPath(day))
  }
  const switchMode = (next: PlanViewMode): void => {
    if (phone) {
      setPhoneMode(next)
      return
    }
    setMode(next)
    storeMode(next)
    // What was picked belongs to the view it was picked in: the wide Plan starts afresh, as Hammy's does.
    if (wide) replaceAddress(listPath(shown))
    else if (window.location.search.includes('entry=')) replaceAddress(planListPath(shown, view.today, next))
  }
  const backFrom = (day: PlanDay): string => planBackPath(day, previousEntry(), view.today, shownMode)

  // A workout of the column: its day shows in the column, the workout in the pane.
  const openEntry = (id: string, day: PlanDay): void => navigate(withSelection(listPath(day), 'entry', id), { replace: entrySelection.id !== null })

  const remove = async (entry: PlanEntry): Promise<void> => {
    const outcome = await view.store.remove(entry.id)
    if (outcome.kind === 'failed') return
    if (route.kind === 'workout') goBack(backFrom(entry.day))
    // The pane closes with the workout it showed.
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
    // A day of the month where it is one column: picked, and its card shows under the calendar.
    select: setPicked,
  }

  // The month where it is one column picks a day for its card; the day is forgotten once another month shows.
  const selected = picked !== null && picked.slice(0, 7) === shown.slice(0, 7) ? picked : defaultMonthSelection(shown, view.today)
  const addDay = wide
    ? shown
    : phone && shownMode === 'week' && route.kind === 'list'
      ? shown
      : shownMode === 'week' || route.kind === 'workout'
        ? firstAddDay(weekStartOf(shown), view.today)
        : selected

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

  const notes = (
    <>
      <PlanSyncNotes profileId={rider.id} today={view.today} />
      {view.state.error !== null && view.state.status === 'ready' && (
        <p className="field-error" role="alert" data-testid="plan-error">
          {view.state.error}
        </p>
      )}
      {view.ready && view.state.hidden > 0 && (
        <p className="muted small">
          {view.state.hidden === 1 ? '1 planned workout' : `${view.state.hidden} planned workouts`} can&apos;t be shown by this version of openHammy.
        </p>
      )}
    </>
  )
  const dialogs = (
    <>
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

  if (wide) {
    // The column and the pane: the heading and Week | Month are the column's own.
    return (
      <>
        {view.ready ? (
          <PlanWide
            view={view}
            day={shown}
            mode={mode}
            selected={selectedId}
            actions={actions}
            viewSwitch={viewSwitch}
            notes={notes}
            onAdd={() => actions.add(addDay)}
            onOpen={openEntry}
            onCloseOpened={entrySelection.clear}
            onMove={actions.move}
            onDelete={actions.remove}
          />
        ) : (
          <PlanWideFrame
            mode={mode}
            column={
              <>
                <PlanWideHead onAdd={() => actions.add(addDay)} viewSwitch={viewSwitch} />
                {notes}
                <Loading view={view} />
              </>
            }
            pane={null}
          />
        )}
        {dialogs}
      </>
    )
  }

  return (
    <>
      {route.kind !== 'list' ? (
        // A planned workout's title is its name; the section's stays for the outline.
        <h1 className="sr-only">Plan</h1>
      ) : (
        <>
          <header className="page-head plan-head">
            <h1>Plan</h1>
            <Toolbar>
              <ToolbarButton icon="plus" label="Add workout" onClick={() => actions.add(addDay)} />
            </Toolbar>
          </header>
          <div className="plan-view-switch">{viewSwitch}</div>
          <PlanSyncNotes profileId={rider.id} today={view.today} />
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
            phone ? <PlanPhoneWeek view={view} day={shown} actions={actions} /> : <WeekView view={view} day={shown} actions={actions} />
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

      {dialogs}
    </>
  )
}
