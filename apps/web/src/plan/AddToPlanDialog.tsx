import { useState } from 'react'
import {
  type AdditionChoices,
  type ClashResolution,
  type CollectionPlacement,
  type CollectionSources,
  type CustomAdditionChoices,
  type CustomCollection,
  type PlanAddition,
  type PlanDay,
  type WorkoutCollection,
  additionButtonTitle,
  additionTitle,
  additionTotals,
  availableWeekdays,
  canUseCollections,
  choicePlacements,
  clashNote,
  customAdditionTitle,
  customAdditionTotals,
  customButtonTitle,
  customChoicePlacements,
  customDaysNote,
  customPickedText,
  customWillAdd,
  daysNote,
  dayHeading,
  firstCustomMonday,
  firstMonday,
  isClash,
  maximumPickedDays,
  pickedText,
  requiredFor,
  settleCustomStart,
  settleStart,
  startingChoices,
  startingCustomChoices,
  thisCustomWeekAllowed,
  thisWeekAllowed,
  toggleCustomWeekday,
  toggleWeekday,
  weekStartOf,
  willAdd,
} from '@openhammy/domain'
import { SegmentedControl } from '../ui/controls/SegmentedControl'
import { Sheet } from '../ui/sheet/Sheet'
import type { PlanView } from './usePlan'

const weekdayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const

/** What the sheet shows and does, the same for a premade collection and for one of the rider's own. */
interface AdditionModel {
  readonly title: string
  readonly name: string
  readonly start: 'thisWeek' | 'nextWeek'
  readonly setStart: (start: 'thisWeek' | 'nextWeek') => void
  readonly thisWeekAllowed: boolean
  readonly monday: PlanDay
  readonly picked: readonly number[]
  readonly pickedText: string
  readonly note: string
  readonly canPick: (weekday: number) => boolean
  readonly toggle: (weekday: number) => void
  readonly resolutions: Readonly<Record<PlanDay, ClashResolution>>
  readonly resolve: (day: PlanDay, value: ClashResolution) => void
  readonly placements: CollectionPlacement[] | null
  readonly totals: { title: string; figures: string; detail: string | null }
  readonly count: number
  readonly buttonTitle: string
}

function usePremadeModel(view: PlanView, collection: WorkoutCollection, week: number | null): AdditionModel {
  const { today, state, library } = view
  const [choices, setChoices] = useState<AdditionChoices>(() => startingChoices(collection, week, library.ftpWatts !== null))
  const placements = choicePlacements(choices, state.plan, today, state.deletedRides)
  const required = requiredFor(choices)
  return {
    title: additionTitle(choices),
    name: collection.name,
    start: choices.start,
    setStart: (start) => setChoices({ ...choices, start }),
    thisWeekAllowed: thisWeekAllowed(choices, today),
    monday: firstMonday(choices, today),
    picked: choices.picked,
    pickedText: pickedText(choices),
    note: daysNote(choices),
    canPick: (weekday) => choices.picked.includes(weekday) || choices.picked.length < required,
    toggle: (weekday) => setChoices((current) => settleStart(toggleWeekday(current, weekday), today)),
    resolutions: choices.resolutions,
    resolve: (day, value) => setChoices((current) => ({ ...current, resolutions: { ...current.resolutions, [day]: value } })),
    placements,
    totals: additionTotals(choices, placements, library.ftpWatts),
    count: placements === null ? 0 : willAdd(choices, placements),
    buttonTitle: additionButtonTitle(choices, placements),
  }
}

function useCustomModel(view: PlanView, collection: CustomCollection, sources: CollectionSources): AdditionModel {
  const { today, state, library } = view
  const [choices, setChoices] = useState<CustomAdditionChoices>(() => startingCustomChoices(collection, sources, library.ftpWatts !== null))
  const placements = customChoicePlacements(choices, state.plan, today, state.deletedRides)
  const most = maximumPickedDays(choices)
  return {
    title: customAdditionTitle,
    name: collection.name,
    start: choices.start,
    setStart: (start) => setChoices({ ...choices, start }),
    thisWeekAllowed: thisCustomWeekAllowed(choices, today),
    monday: firstCustomMonday(choices, today),
    picked: choices.picked,
    pickedText: customPickedText(choices),
    note: customDaysNote(choices),
    canPick: (weekday) => choices.picked.includes(weekday) || choices.picked.length < most,
    toggle: (weekday) => setChoices((current) => settleCustomStart(toggleCustomWeekday(current, weekday), today)),
    resolutions: choices.resolutions,
    resolve: (day, value) => setChoices((current) => ({ ...current, resolutions: { ...current.resolutions, [day]: value } })),
    placements,
    totals: customAdditionTotals(choices, placements, library.ftpWatts),
    count: placements === null ? 0 : customWillAdd(choices, placements),
    buttonTitle: customButtonTitle(choices, placements),
  }
}

/** The sheet for a premade collection, or for one of the rider's own. */
export function AddToPlanDialog(props: { view: PlanView; collection: WorkoutCollection; week: number | null; onClose: () => void; onAdded: (addition: PlanAddition) => void }) {
  const model = usePremadeModel(props.view, props.collection, props.week)
  return <AdditionSheet model={model} view={props.view} onClose={props.onClose} onAdded={props.onAdded} />
}

export function AddCustomToPlanDialog(props: { view: PlanView; collection: CustomCollection; sources: CollectionSources; onClose: () => void; onAdded: (addition: PlanAddition) => void }) {
  const model = useCustomModel(props.view, props.collection, props.sources)
  return <AdditionSheet model={model} view={props.view} onClose={props.onClose} onAdded={props.onAdded} />
}

/**
 * Add a collection's week, or all of it, to the Plan: this week or next, the days to ride on (a premade
 * collection's long ride takes the first weekend day; the rider's own collection is split into weeks of as many
 * workouts as days), and for each day that already has a workout whether to keep it or use the collection's.
 * Nothing changes until Add.
 */
function AdditionSheet({ model, view, onClose, onAdded }: { model: AdditionModel; view: PlanView; onClose: () => void; onAdded: (addition: PlanAddition) => void }) {
  const { today } = view
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { placements, totals } = model
  const available = availableWeekdays(weekStartOf(today), today)
  const clashes = placements?.filter(isClash) ?? []

  const add = async (): Promise<void> => {
    if (placements === null) return
    setBusy(true)
    const outcome = await view.store.addPlacements(placements, model.resolutions)
    setBusy(false)
    if (outcome.kind === 'failed') return setError(outcome.message)
    onAdded(outcome.value)
  }

  return (
    <Sheet title={model.title} subtitle={model.name} onClose={onClose} wide>
      <fieldset className="field-group">
        <legend>Start</legend>
        <SegmentedControl
          label="Start"
          segments={[
            { value: 'thisWeek', label: 'This week', disabled: !model.thisWeekAllowed },
            { value: 'nextWeek', label: 'Next week' },
          ]}
          value={model.start}
          onChange={model.setStart}
        />
        <p className="muted small">Starts {dayHeading(model.monday, model.monday === today)}.</p>
      </fieldset>

      <fieldset className="field-group">
        <legend>
          Days to ride <span className="muted t">{model.pickedText}</span>
        </legend>
        <div className="weekday-row" role="group" aria-label="Days to ride">
          {weekdayNames.map((name, index) => {
            const weekday = index + 1
            const on = model.picked.includes(weekday)
            // A day that has passed this week can't be picked while the week starts now.
            const past = model.start === 'thisWeek' && !available.includes(weekday)
            return (
              <button key={name} type="button" className={`weekday${on ? ' on' : ''}`} aria-pressed={on} disabled={!model.canPick(weekday) || past} onClick={() => model.toggle(weekday)}>
                {name}
              </button>
            )
          })}
        </div>
        <p className="muted small">{model.note}</p>
      </fieldset>

      <div className="totals" data-testid="add-totals">
        <b>{totals.title}</b>
        <span className="t">{totals.figures}</span>
        {totals.detail !== null && <span className="muted t">{totals.detail}</span>}
      </div>

      {clashes.length > 0 && (
        <fieldset className="field-group">
          <legend>Days that already have a workout</legend>
          <ul className="clash-list">
            {clashes.map((placement) => (
              <li key={placement.day}>
                <b>{dayHeading(placement.day, placement.day === today)}</b>
                <span className="muted">{clashNote(placement)}</span>
                <span className="clash-choice" role="radiogroup" aria-label={`Day ${placement.day}`}>
                  <button type="button" role="radio" aria-checked={model.resolutions[placement.day] !== 'useCollections'} onClick={() => model.resolve(placement.day, 'keepMine')}>
                    Keep mine
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={model.resolutions[placement.day] === 'useCollections'}
                    disabled={!canUseCollections(placement)}
                    onClick={() => model.resolve(placement.day, 'useCollections')}
                  >
                    Use {placement.workout.name}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </fieldset>
      )}

      {error !== null && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="btn btn-soft btn-small" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary btn-small" disabled={busy || placements === null || model.count === 0} onClick={() => void add()}>
          {busy ? 'Adding…' : model.buttonTitle}
        </button>
      </div>
    </Sheet>
  )
}
