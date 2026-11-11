import { useId, useState } from 'react'
import {
  type AddToCollectionRow,
  type CollectionItemAction,
  type CollectionSources,
  type CustomCollection,
  type CustomCollectionDraft,
  type ResolvedCollectionItem,
  GOALS,
  addToCollectionPrompt,
  addToCollectionRows,
  addedConfirmation,
  canMoveItem,
  collectionDeletionMessage,
  collectionDeletionTitle,
  collectionKicker,
  collectionRowLine,
  collectionWorkoutFor,
  collectionWorkoutsText,
  draftCanSave,
  draftFor,
  draftHasChanges,
  draftIsNew,
  editedMark,
  goalTitle,
  itemActions,
  maximumAboutLength,
  maximumNameLength,
  moveDraftItems,
  nameCountText,
  newDraft,
  removeDraftItem,
  resolvedItems,
  savedCopyNote,
  slotSubtitle,
  stripBars,
  toggleDraftGoal,
  totalText,
  upcomingText,
  yourCollectionsText,
} from '@openhammy/domain'
import { Button } from '../ui/controls/Button'
import { TextField } from '../ui/controls/TextField'
import { goalTint } from '../ui/colors'
import { Icon } from '../ui/Icon'
import { TileIcon } from '../ui/TileIcon'
import { AiBadge } from '../ui/AiBadge'
import { Alert } from '../ui/sheet/Alert'
import { Menu } from '../ui/sheet/Menu'
import { Sheet } from '../ui/sheet/Sheet'
import { Toolbar, ToolbarMenu } from '../nav/Toolbar'
import type { CollectionPlanning } from './CollectionViews'
import { ProfileChart } from './ProfileChart'
import { type LibraryRoute, libraryPath } from './routes'
import { safeSegments } from './WorkoutCard'

/** Plain left-clicks navigate inside the app; anything else (new tab, modifier keys) keeps the browser's behaviour. */
function inApp(event: React.MouseEvent, go: () => void): void {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  go()
}

/** A collection's workouts as bars: how long each is next to the longest, in the colour of its zone. */
export function CollectionBars({ collection, sources, height = 36 }: { collection: CustomCollection; sources: CollectionSources; height?: number }) {
  const bars = stripBars(collection, sources)
  if (bars.length === 0) return null
  return (
    <span className="collection-bars" style={{ height }} aria-hidden="true">
      {bars.map((bar, index) => (
        <i key={index} style={{ height: `${Math.round(bar.level * 100)}%`, background: `var(--z${bar.zone})` }} />
      ))}
    </span>
  )
}

/** A rider's own collection in the Library's grid: its name, goal and size, with its workouts as bars. */
export function CustomCollectionCard({
  collection,
  sources,
  note,
  go,
}: {
  collection: CustomCollection
  sources: CollectionSources
  /** "6 upcoming workouts in your Plan", for one that is pinned. */
  note?: string
  go: (route: LibraryRoute) => void
}) {
  const route: LibraryRoute = { kind: 'collection', id: collection.id }
  return (
    <article className="workout-card collection-card">
      <a className="card-link" href={libraryPath(route)} onClick={(event) => inApp(event, () => go(route))}>
        <span className="card-top">
          <span className="card-title">
            {collection.name}
            {collection.madeBy === 'ai' && <AiBadge />}
          </span>
        </span>
        {note !== undefined && <span className="added-pill">{note}</span>}
        {collection.goal !== null && <span className="card-meta">{goalTitle[collection.goal] ?? collection.goal}</span>}
        <span className="card-meta t">{collectionRowLine(collection, sources)}</span>
        <span className="card-strip">
          <CollectionBars collection={collection} sources={sources} />
        </span>
      </a>
    </article>
  )
}

/** "Your collections": New collection, the rider's collections that aren't on the Plan, and the hint for a rider with none. */
export function YourCollectionsSection({
  collections,
  sources,
  showHint,
  onNew,
  go,
}: {
  collections: readonly CustomCollection[]
  sources: CollectionSources
  showHint: boolean
  onNew: () => void
  go: (route: LibraryRoute) => void
}) {
  return (
    <section className="collection-section" aria-labelledby="your-collections-title">
      <div className="section-head">
        <h2 id="your-collections-title">{yourCollectionsText.heading}</h2>
        <button type="button" className="btn btn-soft btn-small" onClick={onNew}>
          <Icon name="plus" size={18} /> {yourCollectionsText.newCollection}
        </button>
      </div>
      {showHint && <p className="muted">{yourCollectionsText.hint}</p>}
      {collections.length > 0 && (
        <div className="collection-grid" aria-label="Your collections" role="group">
          {collections.map((collection) => (
            <CustomCollectionCard key={collection.id} collection={collection} sources={sources} go={go} />
          ))}
        </div>
      )}
    </section>
  )
}

export type CollectionRowAction = CollectionItemAction | 'up' | 'down'

const rowActionLabels: Record<CollectionRowAction, string> = { edit: 'Edit', revert: 'Revert to original', remove: 'Remove from collection', up: 'Move up', down: 'Move down' }

/** The page of a rider's own collection: its kicker, name and description, its figures, whether it is on the Plan, and its workouts in order. */
export function CustomCollectionDetail({
  collection,
  sources,
  ftpWatts,
  go,
  planning,
  busy,
  onEdit,
  onDelete,
  onRowAction,
}: {
  collection: CustomCollection
  sources: CollectionSources
  ftpWatts: number | null
  go: (route: LibraryRoute) => void
  planning: CollectionPlanning | null
  busy: boolean
  onEdit: () => void
  onDelete: () => void
  onRowAction: (action: CollectionRowAction, resolved: ResolvedCollectionItem) => void
}) {
  const resolved = resolvedItems(collection, sources)
  return (
    <>
      <header className="detail-head">
        <div className="detail-titles">
          <p className="detail-caption">
            {collectionKicker(collection)}
            {collection.madeBy === 'ai' && <AiBadge />}
          </p>
          <h2 className="detail-title" data-large-title="">
            {collection.name}
          </h2>
          {collection.about !== '' && <p className="detail-about">{collection.about}</p>}
        </div>
        <Toolbar>
          <ToolbarMenu
            label={`More for ${collection.name}`}
            items={[
              { label: 'Edit', onSelect: onEdit },
              { label: 'Delete collection', destructive: true, onSelect: onDelete },
            ]}
          />
        </Toolbar>
      </header>

      <dl className="stats stat-tiles two" aria-label={collectionRowLine(collection, sources)}>
        <div className="stat">
          <dt>Workouts</dt>
          <dd className="t">{collection.items.length}</dd>
        </div>
        <div className="stat">
          <dt>Time</dt>
          <dd className="t">{totalText(collection, sources)}</dd>
        </div>
      </dl>

      {collection.items.length > 0 && planning !== null && (
        <section className="card plan-status" aria-label="Your Plan">
          <p data-testid="collection-plan-status">{planning.upcoming > 0 ? upcomingText(planning.upcoming) : 'Not on your Plan yet'}</p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary btn-small" onClick={() => planning.onAdd(null)}>
              <Icon name="plan" size={18} /> Add to Plan
            </button>
            {planning.upcoming > 0 && (
              <button type="button" className="btn btn-soft danger btn-small" onClick={planning.onRemove}>
                Remove from Plan
              </button>
            )}
          </div>
        </section>
      )}

      <section className="grouped week-section" aria-labelledby="collection-workouts-title">
        <header className="week-head">
          <div>
            <h3 id="collection-workouts-title">Workouts</h3>
            <p className="muted t">{collectionWorkoutsText(collection)}</p>
          </div>
        </header>
        {resolved.length === 0 ? (
          <div className="card empty-card">
            <p className="muted">No workouts yet. Add them with Add to collection on any workout.</p>
            <div className="empty-actions">
              <a className="btn btn-soft btn-small" href="/library" onClick={(event) => inApp(event, () => go({ kind: 'list', tab: 'curated' }))}>
                Browse curated
              </a>
            </div>
          </div>
        ) : (
          <ul className="inset-list slot-list">
            {resolved.map((row) => {
              const slot = collectionWorkoutFor(collection, row, sources)
              const route: LibraryRoute = { kind: 'collectionWorkout', collectionId: collection.id, workoutId: row.id }
              const actions: CollectionRowAction[] = [...itemActions(collection, row)]
              if (canMoveItem(collection, row.id, -1)) actions.splice(actions.length - 1, 0, 'up')
              if (canMoveItem(collection, row.id, 1)) actions.splice(actions.length - 1, 0, 'down')
              const note = savedCopyNote(row)
              return (
                <li key={row.id} className="custom-slot">
                  <a className="slot-link" href={libraryPath(route)} onClick={(event) => inApp(event, () => go(route))}>
                    <span className="slot-chart">
                      <ProfileChart segments={safeSegments(slot.workout, ftpWatts)} label="Workout profile" decorative height={32} />
                    </span>
                    <span className="slot-text">
                      <b>
                        {slot.name}
                        {row.isEdited && <span className="edited-mark">{editedMark}</span>}
                      </b>
                      <span className="t">{slotSubtitle(slot, ftpWatts)}</span>
                      {note !== null && <span className="small">{note}</span>}
                    </span>
                  </a>
                  <Menu
                    label={`Actions for ${slot.name}`}
                    triggerLabel={`Actions for ${slot.name}`}
                    triggerClassName="slot-more"
                    align="end"
                    items={actions.map((action) => ({ label: rowActionLabels[action], destructive: action === 'remove', disabled: busy, onSelect: () => onRowAction(action, row) }))}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <circle cx="5" cy="12" r="1.8" />
                      <circle cx="12" cy="12" r="1.8" />
                      <circle cx="19" cy="12" r="1.8" />
                    </svg>
                  </Menu>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </>
  )
}

/** The goal cards of the form: one goal or none, picked again to clear. */
function GoalPicker({ value, onToggle }: { value: string | null; onToggle: (goal: string) => void }) {
  return (
    <ul className="goal-grid" aria-label="What is it for?">
      {GOALS.map((goal) => (
        <li key={goal.key}>
          <button type="button" className="goal-card" aria-pressed={value === goal.key} style={{ ['--goal' as string]: goalTint(goal.key) }} onClick={() => onToggle(goal.key)}>
            <TileIcon glyph={goal.icon} color={goalTint(goal.key)} />
            <span>{goal.title}</span>
            {value === goal.key && (
              <svg className="goal-check" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="11" fill="currentColor" />
                <path d="M7 12.5l3.5 3.5L17 9" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </button>
        </li>
      ))}
    </ul>
  )
}

/**
 * New collection and Edit: the name, the description and the one goal, and for an existing collection the order
 * of its workouts and which of them to take out. Nothing is stored until Save; closing with changes asks first.
 */
export function CollectionFormSheet({
  collection,
  sources,
  onSave,
  onClose,
}: {
  /** The collection to edit; none for a new one. */
  collection: CustomCollection | null
  sources: CollectionSources
  /** Saves the draft; the problem to show, or null once it is saved. */
  onSave: (draft: CustomCollectionDraft) => Promise<string | null>
  onClose: () => void
}) {
  const [draft, setDraft] = useState<CustomCollectionDraft>(() => (collection === null ? newDraft() : draftFor(collection)))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const aboutId = useId()
  const nameCount = nameCountText(draft)
  const original = draft.original
  const names = original === null ? new Map<string, string>() : new Map(resolvedItems(original, sources).map((row) => [row.id, row.workout.name]))
  const dirty = draftIsNew(draft) ? draft.name !== '' || draft.about !== '' || draft.goal !== null : draftHasChanges(draft)

  const save = async (): Promise<void> => {
    setBusy(true)
    const message = await onSave(draft)
    setBusy(false)
    if (message !== null) setProblem(message)
  }

  return (
    <Sheet title={draftIsNew(draft) ? yourCollectionsText.newCollection : 'Edit collection'} onClose={onClose} wide closeButton={false} dirty={dirty} initialFocus="first">
      <form
        className="collection-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (draftCanSave(draft) && !busy) void save()
        }}
      >
        <TextField
          label="Name"
          value={draft.name}
          autoComplete="off"
          enterKeyHint="done"
          {...(nameCount === null ? {} : { hint: nameCount })}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
        />
        <div className="field">
          <label htmlFor={aboutId} className="field-label">
            Description
          </label>
          <textarea id={aboutId} className="field-area" rows={3} value={draft.about} onChange={(event) => setDraft({ ...draft, about: event.target.value })} />
          {[...draft.about.trim()].length > maximumAboutLength - 50 && (
            <small className="muted">
              {[...draft.about.trim()].length} / {maximumAboutLength}
            </small>
          )}
        </div>
        <fieldset className="field-group">
          <legend>What is it for?</legend>
          <GoalPicker value={draft.goal} onToggle={(goal) => setDraft(toggleDraftGoal(draft, goal))} />
        </fieldset>
        {original !== null && (
          <fieldset className="field-group">
            <legend>Workouts</legend>
            {draft.items.length === 0 ? (
              <p className="muted">No workouts yet. Add them with Add to collection on any workout.</p>
            ) : (
              <ol className="inset-list reorder-list" aria-label="Workouts in this collection">
                {draft.items.map((item, index) => {
                  const name = names.get(item.id) ?? item.snapshot.name
                  return (
                    <li key={item.id} className="reorder-row">
                      <span className="reorder-name">{name}</span>
                      <button type="button" className="icon-button" aria-label={`Move ${name} up`} disabled={index === 0} onClick={() => setDraft(moveDraftItems(draft, [index], index - 1))}>
                        <Icon name="up" size={18} />
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`Move ${name} down`}
                        disabled={index === draft.items.length - 1}
                        onClick={() => setDraft(moveDraftItems(draft, [index], index + 2))}
                      >
                        <Icon name="down" size={18} />
                      </button>
                      <button type="button" className="icon-button danger" aria-label={`Remove ${name}`} onClick={() => setDraft(removeDraftItem(draft, item.id))}>
                        <Icon name="trash" size={18} />
                      </button>
                    </li>
                  )
                })}
              </ol>
            )}
          </fieldset>
        )}
        {problem !== null && (
          <p className="field-error" role="alert">
            {problem}
          </p>
        )}
        <p className="muted small">A name of up to {maximumNameLength} characters. Workouts are added with Add to collection on any workout.</p>
        <div className="modal-actions">
          <Button variant="tinted" size="small" onClick={() => (dirty ? setAsking(true) : onClose())} disabled={busy}>
            Cancel
          </Button>
          <Button size="small" type="submit" disabled={busy || !draftCanSave(draft)}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </form>
      {asking && (
        <Alert title="Discard your changes?" confirmLabel="Discard changes" cancelLabel="Keep editing" destructive onCancel={() => setAsking(false)} onConfirm={onClose}>
          <p>What you entered here isn’t saved.</p>
        </Alert>
      )}
    </Sheet>
  )
}

/** "Add to collection": the rider's collections to pick from, or a new one that starts with the workout. The sheet stays open after an add so the workout can go in several collections; Done closes it. */
export function AddToCollectionSheet({
  workoutName,
  collections,
  rows,
  onAdd,
  onCreate,
  onClose,
}: {
  workoutName: string
  collections: readonly CustomCollection[]
  rows: readonly AddToCollectionRow[]
  /** Adds the workout to the collection; the problem to show, or null once it is in. */
  onAdd: (collectionId: string) => Promise<string | null>
  /** Makes a new collection that starts with the workout; the problem to show, or null. */
  onCreate: (name: string, goal: string | null) => Promise<string | null>
  onClose: () => void
}) {
  const [added, setAdded] = useState<readonly string[]>([])
  const [creating, setCreating] = useState(false)
  const [draft, setDraft] = useState<CustomCollectionDraft>(newDraft())
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState<string | null>(null)
  void collections

  const run = async (work: () => Promise<string | null>, then: () => void): Promise<void> => {
    setBusy(true)
    setProblem(null)
    const message = await work()
    setBusy(false)
    if (message !== null) setProblem(message)
    else then()
  }

  return (
    <Sheet title="Add to collection" subtitle={addToCollectionPrompt(workoutName)} onClose={onClose} wide detents={['medium', 'large']}>
      {creating ? (
        <form
          className="collection-form"
          onSubmit={(event) => {
            event.preventDefault()
            if (draftCanSave(draft) && !busy) {
              void run(
                () => onCreate(draft.name, draft.goal),
                () => {
                  setConfirmation(addedConfirmation(draft.name.trim()))
                  setCreating(false)
                  setDraft(newDraft())
                },
              )
            }
          }}
        >
          <TextField label="Name" value={draft.name} autoComplete="off" enterKeyHint="done" autoFocus onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          <fieldset className="field-group">
            <legend>What is it for?</legend>
            <GoalPicker value={draft.goal} onToggle={(goal) => setDraft(toggleDraftGoal(draft, goal))} />
          </fieldset>
          <div className="modal-actions">
            <Button variant="tinted" size="small" onClick={() => setCreating(false)} disabled={busy}>
              Back
            </Button>
            <Button size="small" type="submit" disabled={busy || !draftCanSave(draft)}>
              Create and Add
            </Button>
          </div>
        </form>
      ) : (
        <button type="button" className="btn btn-soft new-collection-button" onClick={() => setCreating(true)}>
          <Icon name="plus" size={18} /> New collection…
        </button>
      )}
      {confirmation !== null && (
        <p className="muted" role="status">
          {confirmation}
        </p>
      )}
      {problem !== null && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      {rows.length > 0 && (
        <section className="grouped" aria-labelledby="add-to-collection-list">
          <h3 id="add-to-collection-list" className="grouped-header">
            {yourCollectionsText.heading}
          </h3>
          <ul className="inset-list choice-list">
            {rows.map((row) => (
              <li key={row.id} className="choice-row">
                <span className="choice-text">
                  <b>{row.name}</b>
                  <span className="t">{row.subtitle}</span>
                  {row.goal !== null && <span className="muted small">{goalTitle[row.goal] ?? row.goal}</span>}
                </span>
                <button
                  type="button"
                  className="btn btn-soft btn-small"
                  disabled={busy || row.isFull}
                  aria-label={`Add to ${row.name}`}
                  onClick={() =>
                    void run(
                      () => onAdd(row.id),
                      () => {
                        setAdded([...added, row.id])
                        setConfirmation(addedConfirmation(row.name))
                      },
                    )
                  }
                >
                  {added.includes(row.id) || row.containsWorkout ? 'Add again' : 'Add'}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="modal-actions">
        <Button size="small" onClick={onClose}>
          {added.length === 0 && confirmation === null ? 'Cancel' : 'Done'}
        </Button>
      </div>
    </Sheet>
  )
}

/** The question before a collection is deleted, and what Delete leaves alone. */
export function DeleteCollectionAlert({ collection, busy, error, onConfirm, onCancel }: { collection: CustomCollection; busy: boolean; error: string | null; onConfirm: () => void; onCancel: () => void }) {
  return (
    <Alert title={collectionDeletionTitle(collection)} confirmLabel="Delete" busyLabel="Deleting…" destructive busy={busy} onCancel={onCancel} onConfirm={onConfirm}>
      <p>{collectionDeletionMessage}</p>
      {error !== null && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </Alert>
  )
}

/** The rows the Add to collection sheet lists for a workout. */
export const rowsFor = addToCollectionRows
