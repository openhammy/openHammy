import { type KeyboardEvent, useId, useMemo, useRef, useState } from 'react'
import {
  type CollectionWorkout,
  type LibraryWorkout,
  type PlanDay,
  type PlanEntry,
  type WorkoutCollection,
  addDays,
  addTargetLine,
  additionMessage,
  cardSummary,
  dayHeading,
  durationLabel,
  emptyQuery,
  entriesOn,
  goalsText,
  isFree,
  listingOf,
  matches,
  movingWeeks,
  pickerOrder,
  plannedFromLibrary,
  slotSubtitle,
  weekHeading,
  weekRange,
  weekStartOf,
  workoutsInWeek,
} from '@openhammy/domain'
import { ProfileChart } from '../library/ProfileChart'
import { safeSegments } from '../library/WorkoutCard'
import { SegmentedControl } from '../ui/controls/SegmentedControl'
import { WorkoutPreview } from '../library/WorkoutPreview'
import { useModalDialog } from '../ui/sheet/overlay'
import { Sheet } from '../ui/sheet/Sheet'
import { Icon } from '../ui/Icon'
import { useDesktop } from '../ui/useMediaQuery'
import { Chevron, spokenDay } from './PlanRows'
import type { PlanView } from './usePlan'

type Source = 'curated' | 'collections' | 'mine'
const sourceTitles: Record<Source, string> = { curated: 'Curated', collections: 'Collections', mine: 'My workouts' }

/** The round + that adds a row's workout to the day. */
function AddButton({ name, disabled, onClick }: { name: string; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" className="choice-add" disabled={disabled} onClick={onClick} aria-label={`Add ${name}`}>
      <Icon name="plus" size={20} />
    </button>
  )
}

function WorkoutChoice({ workout, ftpWatts, busy, onChoose }: { workout: LibraryWorkout; ftpWatts: number | null; busy: boolean; onChoose: () => void }) {
  return (
    <li className="choice-row">
      <span className="choice-chart">
        <ProfileChart segments={safeSegments(workout, ftpWatts)} label="Workout profile" decorative height={30} />
      </span>
      <span className="choice-text">
        <b>{workout.name}</b>
        <span className="t">
          {durationLabel(workout)} · {cardSummary(workout, ftpWatts)}
        </span>
      </span>
      <AddButton name={workout.name} disabled={busy} onClick={onChoose} />
    </li>
  )
}

interface AddWorkoutProps {
  view: PlanView
  day: PlanDay
  /** The workout this one is to take the place of (the phone's Swap); the sheet then says so in its title and offers single workouts only. */
  swapping?: PlanEntry | undefined
  onClose: () => void
  onAdded: (message: string | null, undo: () => Promise<void>) => void
}

/**
 * Add a workout on a day: the curated workouts, a collection's, or the rider's own, with their planned
 * load at the current FTP. A sheet whose rows each have their +; on a computer a dialog of two panes,
 * where a row is picked and looked at before it is added.
 */
export function AddWorkoutDialog(props: AddWorkoutProps) {
  return useDesktop() ? <AddWorkoutPanes {...props} /> : <AddWorkoutSheet {...props} />
}

/** One row of the two-pane dialog: a workout that can go on the day, and how it gets there. */
interface Choice {
  readonly id: string
  readonly name: string
  /** The line under the name: its length and planned load. */
  readonly line: string
  readonly workout: LibraryWorkout
  /** The line under the name in the preview, where the workout's own ("Threshold · Curated") doesn't fit. */
  readonly caption?: string
  /** A collection's workout, which goes on a free day only. */
  readonly slot?: CollectionWorkout
}

/**
 * Add a workout as a computer shows it: the list on the left (with a search, and for Collections the
 * collection and its week), the picked workout's profile, planned load and steps on the right, and at
 * the foot where it goes and the button that puts it there. The first row is picked to start with; the
 * arrow keys move it down the list, and only the button at the foot adds it.
 */
function AddWorkoutPanes({ view, day, onClose, onAdded }: AddWorkoutProps) {
  const { catalog, library, store, state } = view
  const ftp = library.ftpWatts
  const titleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [source, setSource] = useState<Source>('curated')
  const [search, setSearch] = useState('')
  const [pickedId, setPickedId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ordered = useMemo(() => (catalog === null ? [] : pickerOrder(new Set(state.goals), catalog.collections)), [catalog, state.goals])
  const [openId, setOpenId] = useState<string | null>(null)
  const [week, setWeek] = useState(1)
  const open: WorkoutCollection | undefined = ordered.find((collection) => collection.id === openId) ?? ordered[0]
  const shownWeek = open === undefined ? 1 : Math.min(week, open.weeks.length)
  const free = isFree(state.plan, day)
  const taken = entriesOn(state.plan, day).map((entry) => entry.workout.name)
  const target = addTargetLine(day, taken)
  useModalDialog(dialog, panel, 'panel', onClose)

  const loading = catalog === null && source !== 'mine'
  const choices: Choice[] = useMemo(() => {
    const query = { ...emptyQuery, search }
    if (source === 'collections') {
      if (open === undefined) return []
      const text = search.trim().toLowerCase()
      return workoutsInWeek(open, shownWeek, ftp !== null)
        .filter((item) => text === '' || item.name.toLowerCase().includes(text))
        .map((item) => ({ id: item.id, name: item.name, line: slotSubtitle(item, ftp), workout: item.workout, caption: `${open.name} · ${weekHeading(open, shownWeek)}`, slot: item }))
    }
    const workouts = source === 'mine' ? library.saved.map((item) => item.workout) : (catalog?.library ?? [])
    return workouts
      .filter((workout) => matches(query, listingOf(workout, ftp)))
      .map((workout) => ({ id: workout.id, name: workout.name, line: `${durationLabel(workout)} · ${cardSummary(workout, ftp)}`, workout }))
  }, [source, search, open, shownWeek, ftp, library.saved, catalog])
  const picked = choices.find((choice) => choice.id === pickedId) ?? choices[0]
  const blocked = picked?.slot !== undefined && !free

  const add = async (choice: Choice): Promise<void> => {
    if (busy || (choice.slot !== undefined && !free)) return
    setBusy(true)
    setError(null)
    if (choice.slot !== undefined) {
      const outcome = await store.addSlot(choice.slot, day)
      setBusy(false)
      if (outcome.kind === 'failed') return setError(outcome.message)
      const addition = outcome.value
      return onAdded(additionMessage(addition), async () => void (await store.undo(addition)))
    }
    const outcome = await store.add(plannedFromLibrary(choice.workout), day)
    setBusy(false)
    if (outcome.kind === 'failed') return setError(outcome.message)
    const added = outcome.value
    onAdded(null, async () => void (await store.remove(added.id)))
  }

  /** Up and Down move the pick along the list, and the keyboard's focus with it. */
  const onRowKey = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const next = choices[index + (event.key === 'ArrowDown' ? 1 : -1)]
    if (next === undefined) return
    event.preventDefault()
    setPickedId(next.id)
    const rows = list.current?.querySelectorAll<HTMLElement>('.choice-pick')
    rows?.[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
  }

  return (
    <dialog ref={dialog} className="picker" aria-modal="true" aria-labelledby={titleId}>
      <div className="picker-scrim" aria-hidden="true" onClick={onClose} />
      <div ref={panel} className="picker-panel" tabIndex={-1}>
        <header className="picker-head">
          <div className="picker-titles">
            <h2 id={titleId}>Add a workout</h2>
            <p>{dayHeading(day, day === view.today)}</p>
          </div>
          <SegmentedControl
            kind="tabs"
            label="Where to choose from"
            segments={(Object.keys(sourceTitles) as Source[]).map((key) => ({ value: key, label: sourceTitles[key] }))}
            value={source}
            onChange={(next) => {
              setSource(next)
              setSearch('')
              setPickedId(null)
            }}
          />
          <button type="button" className="icon-button pane-close" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </header>

        <div className="picker-list">
          <div className="picker-tools">
            <div className="search">
              <Icon name="search" size={16} />
              <label className="sr-only" htmlFor={`${titleId}-search`}>
                Search workouts
              </label>
              <input id={`${titleId}-search`} type="search" placeholder="Search workouts" enterKeyHint="search" value={search} onChange={(event) => setSearch(event.target.value)} />
            </div>
            {source === 'collections' && open !== undefined && (
              <div className="picker-collection">
                <label className="sr-only" htmlFor="pick-collection">
                  Collection
                </label>
                <select
                  id="pick-collection"
                  value={open.id}
                  onChange={(event) => {
                    setOpenId(event.target.value)
                    setWeek(1)
                    setPickedId(null)
                  }}
                >
                  {ordered.map((collection) => (
                    <option key={collection.id} value={collection.id}>
                      {collection.name}
                    </option>
                  ))}
                </select>
                <div className="period-stepper" role="group" aria-label="Week of the collection">
                  <button type="button" className="bar-button square" aria-label="Previous week" disabled={shownWeek <= 1} onClick={() => setWeek(shownWeek - 1)}>
                    <Chevron direction="left" size={16} />
                  </button>
                  <b className="period-title" data-testid="pick-week">
                    {weekHeading(open, shownWeek)}
                  </b>
                  <button type="button" className="bar-button square" aria-label="Next week" disabled={shownWeek >= open.weeks.length} onClick={() => setWeek(shownWeek + 1)}>
                    <Chevron size={16} />
                  </button>
                </div>
              </div>
            )}
          </div>
          {source === 'collections' && open !== undefined && <p className="picker-note">{goalsText(open)}. All collections are in Library › Collections.</p>}
          {error !== null && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          {loading ? (
            <p className="muted picker-empty" role="status">
              Loading the Library…
            </p>
          ) : (
            <ul ref={list} className="choice-list" aria-label={sourceTitles[source]}>
              {choices.map((choice, index) => {
                const selected = choice.id === picked?.id
                return (
                  <li key={choice.id} className="choice-row" data-selected={selected ? '' : undefined}>
                    <button type="button" className="choice-pick" aria-pressed={selected} onClick={() => setPickedId(choice.id)} onKeyDown={(event) => onRowKey(event, index)}>
                      <span className="choice-chart">
                        <ProfileChart segments={safeSegments(choice.workout, ftp)} label="Workout profile" decorative height={26} />
                      </span>
                      <span className="choice-text">
                        <b>{choice.name}</b>
                        <span className="t">{choice.line}</span>
                      </span>
                      {selected && (
                        <span className="choice-mark" aria-hidden="true">
                          Selected
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
              {choices.length === 0 && (
                <li className="muted choice-empty" data-testid="pick-empty">
                  {search.trim() !== '' ? 'No workouts match. Try a different search.' : source === 'mine' ? 'No workouts of your own yet. Build one in the Library.' : 'Nothing to choose from here.'}
                </li>
              )}
            </ul>
          )}
        </div>

        <section className="picker-preview" aria-label="Preview">
          {picked === undefined ? <p className="muted">Pick a workout to see its profile and steps here.</p> : <WorkoutPreview key={picked.id} workout={picked.workout} caption={picked.caption} ftpWatts={ftp} />}
        </section>

        <footer className="picker-foot">
          <p className="picker-target">
            Adds to <b>{target.day}</b>. {target.holds}
            {blocked && <span data-testid="pick-day-taken"> A collection&apos;s workout goes on a free day: move or delete what is there in Plan first.</span>}
          </p>
          <button type="button" className="btn btn-soft btn-small" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary btn-small" disabled={picked === undefined || busy || blocked} onClick={() => picked !== undefined && void add(picked)}>
            <Icon name="plus" size={16} /> {picked === undefined ? 'Add' : `Add ${picked.name}`}
          </button>
        </footer>
      </div>
    </dialog>
  )
}

/** Add a workout as a sheet (a phone, an iPad): each row is a workout with its +. */
function AddWorkoutSheet({ view, day, swapping, onClose, onAdded }: AddWorkoutProps) {
  const { catalog, library, store, state } = view
  const ftp = library.ftpWatts
  const [source, setSource] = useState<Source>('curated')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ordered = useMemo(() => (catalog === null ? [] : pickerOrder(new Set(state.goals), catalog.collections)), [catalog, state.goals])
  const [openId, setOpenId] = useState<string | null>(null)
  const [week, setWeek] = useState(1)
  const open: WorkoutCollection | undefined = ordered.find((collection) => collection.id === openId) ?? ordered[0]
  const free = isFree(state.plan, day)
  const taken = entriesOn(state.plan, day)
  const sources = (Object.keys(sourceTitles) as Source[]).filter((key) => swapping === undefined || key !== 'collections')

  const addLibrary = async (workout: LibraryWorkout): Promise<void> => {
    setBusy(true)
    const outcome = await store.add(plannedFromLibrary(workout), day)
    setBusy(false)
    if (outcome.kind === 'failed') return setError(outcome.message)
    const added = outcome.value
    onAdded(null, async () => void (await store.remove(added.id)))
  }
  const addSlot = async (item: CollectionWorkout): Promise<void> => {
    setBusy(true)
    const outcome = await store.addSlot(item, day)
    setBusy(false)
    if (outcome.kind === 'failed') return setError(outcome.message)
    const addition = outcome.value
    onAdded(additionMessage(addition), async () => void (await store.undo(addition)))
  }

  return (
    <Sheet title={swapping === undefined ? 'Add a workout' : `Swap ${swapping.workout.name}`} subtitle={dayHeading(day, day === view.today)} onClose={onClose} wide detents={['medium', 'large']}>
      <SegmentedControl
        kind="tabs"
        wide
        label="Where to choose from"
        segments={sources.map((key) => ({ value: key, label: sourceTitles[key] }))}
        value={source}
        onChange={setSource}
      />
      {error !== null && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {catalog === null && source !== 'mine' ? (
        <p className="muted" role="status">
          Loading the Library…
        </p>
      ) : source === 'collections' ? (
        open === undefined ? null : (
          <>
            <div className="collection-pick">
              <label htmlFor="pick-collection">Collection</label>
              <select
                id="pick-collection"
                value={open.id}
                onChange={(event) => {
                  setOpenId(event.target.value)
                  setWeek(1)
                }}
              >
                {ordered.map((collection) => (
                  <option key={collection.id} value={collection.id}>
                    {collection.name}
                  </option>
                ))}
              </select>
              <p className="muted small">{goalsText(open)}</p>
            </div>
            <div className="week-stepper week-step">
              <button type="button" className="stepper-chevron" aria-label="Previous week" disabled={week <= 1} onClick={() => setWeek(week - 1)}>
                <Chevron direction="left" size={22} />
              </button>
              <b data-testid="pick-week">{weekHeading(open, Math.min(week, open.weeks.length))}</b>
              <button type="button" className="stepper-chevron" aria-label="Next week" disabled={week >= open.weeks.length} onClick={() => setWeek(week + 1)}>
                <Chevron size={22} />
              </button>
            </div>
            <ul className="inset-list choice-list">
              {workoutsInWeek(open, Math.min(week, open.weeks.length), ftp !== null).map((item) => (
                <li key={item.id} className="choice-row">
                  <span className="choice-chart">
                    <ProfileChart segments={safeSegments(item.workout, ftp)} label="Workout profile" decorative height={30} />
                  </span>
                  <span className="choice-text">
                    <b>{item.name}</b>
                    <span className="t">{slotSubtitle(item, ftp)}</span>
                  </span>
                  <AddButton name={item.name} disabled={busy || !free} onClick={() => void addSlot(item)} />
                </li>
              ))}
            </ul>
            {!free && (
              <p className="muted small" data-testid="pick-day-taken">
                {spokenDay(day)} already has {taken.map((entry) => entry.workout.name).join(', ')}. Move or delete it in Plan first.
              </p>
            )}
            <p className="muted small">All collections are in Library › Collections.</p>
          </>
        )
      ) : (
        <ul className="inset-list choice-list">
          {(source === 'mine' ? library.saved.map((item) => item.workout) : (catalog?.library ?? [])).map((workout) => (
            <WorkoutChoice key={workout.id} workout={workout} ftpWatts={ftp} busy={busy} onChoose={() => void addLibrary(workout)} />
          ))}
          {source === 'mine' && library.saved.length === 0 && (
            <li className="muted choice-empty" data-testid="pick-empty">
              No workouts of your own yet. Build one in the Library.
            </li>
          )}
        </ul>
      )}
    </Sheet>
  )
}

/** Move Workout: choose the day from the week's seven, with the chevrons to other weeks. The workout simply goes to that day. */
export function MoveDialog({ view, entry, onClose, onMoved }: { view: PlanView; entry: PlanEntry; onClose: () => void; onMoved: (day: PlanDay) => void }) {
  const [monday, setMonday] = useState(() => weekStartOf(entry.day))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const choose = async (day: PlanDay): Promise<void> => {
    setBusy(true)
    const outcome = await view.store.move(entry.id, day)
    setBusy(false)
    if (outcome.kind === 'failed') return setError(outcome.message)
    onMoved(day)
  }
  return (
    <Sheet title="Move workout" subtitle={entry.workout.name} onClose={onClose} detents={['medium', 'large']}>
      <div className="week-stepper week-step">
        <button type="button" className="stepper-chevron" aria-label="Previous week" onClick={() => setMonday(movingWeeks(monday, -1))}>
          <Chevron direction="left" size={22} />
        </button>
        <b className="t">{weekRange(monday)}</b>
        <button type="button" className="stepper-chevron" aria-label="Next week" onClick={() => setMonday(movingWeeks(monday, 1))}>
          <Chevron size={22} />
        </button>
      </div>
      {error !== null && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <ul className="inset-list choice-list days" aria-label="Move to">
        {Array.from({ length: 7 }, (_, offset) => {
          const day = addDays(monday, offset)
          const names = entriesOn(view.state.plan, day).map((item) => item.workout.name)
          const current = day === entry.day
          return (
            <li key={day}>
              <button type="button" className="day-choice" disabled={busy || current} onClick={() => void choose(day)} data-day={day}>
                <span className="choice-text">
                  <b>{spokenDay(day)}</b>
                  <span className="muted">{current ? 'Where it is now' : names.length === 0 ? 'Rest' : names.join(', ')}</span>
                </span>
                {day === view.today && <span className="state state-today">Today</span>}
              </button>
            </li>
          )
        })}
      </ul>
    </Sheet>
  )
}
