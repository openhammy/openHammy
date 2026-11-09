import { useMemo, useState } from 'react'
import {
  type CollectionWorkout,
  type LibraryWorkout,
  type PlanDay,
  type PlanEntry,
  type WorkoutCollection,
  addDays,
  additionMessage,
  cardSummary,
  dayHeading,
  durationLabel,
  entriesOn,
  goalsText,
  isFree,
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
import { Sheet } from '../ui/sheet/Sheet'
import { Icon } from '../ui/Icon'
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

/** Add a workout on a day: the curated workouts, a collection's, or the rider's own, with their planned load at the current FTP. */
export function AddWorkoutDialog({ view, day, onClose, onAdded }: { view: PlanView; day: PlanDay; onClose: () => void; onAdded: (message: string | null, undo: (() => Promise<void>) | null) => void }) {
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

  const addLibrary = async (workout: LibraryWorkout): Promise<void> => {
    setBusy(true)
    const outcome = await store.add(plannedFromLibrary(workout), day)
    setBusy(false)
    if (outcome.kind === 'failed') return setError(outcome.message)
    onAdded(null, null)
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
    <Sheet title="Add a workout" subtitle={dayHeading(day, day === view.today)} onClose={onClose} wide detents={['medium', 'large']}>
      <SegmentedControl
        kind="tabs"
        wide
        label="Where to choose from"
        segments={(Object.keys(sourceTitles) as Source[]).map((key) => ({ value: key, label: sourceTitles[key] }))}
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
