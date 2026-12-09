import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  type Catalog,
  type CollectionItemSource,
  type CustomCollection,
  type CustomCollectionDraft,
  type LibraryMenuAction,
  type LibraryQuery,
  type LibraryWorkout,
  type PlanAddition,
  type PlanEntry,
  type PlannedWorkout,
  type ResolvedCollectionItem,
  type Rider,
  type WorkoutCollection,
  addToCollection,
  addToCollectionRows,
  addedMessage,
  additionMessage,
  applyDraft,
  collectionSections,
  collectionSourceOf,
  collectionWorkoutFor,
  createCollectionWith,
  deleteCollection,
  deletionTitle,
  editItem,
  emptyQuery,
  freeRideWorkout,
  makeSources,
  moveItem,
  newWorkoutDraft,
  removalTitle,
  removeItem,
  resolvedItems,
  revertItem,
  slotSource,
  suitsGoals,
  upcomingCustomEntries,
  upcomingEntries,
} from '@openhammy/domain'
import { AddCustomToPlanDialog, AddToPlanDialog } from '../plan/AddToPlanDialog'
import { useNotice } from '../plan/PlanProvider'
import { planPath } from '../plan/planRoutes'
import { usePlanView } from '../plan/usePlan'
import { BackButton } from '../nav/NavContext'
import { useSelection } from '../nav/selection'
import { navigate, usePathname } from '../router'
import { Alert } from '../ui/sheet/Alert'
import { useDesktop } from '../ui/useMediaQuery'
import { Toolbar, ToolbarButtonMenu, ToolbarTextButton } from '../nav/Toolbar'
import { useRideLauncher } from '../ride/RideProvider'
import { CollectionDetail, type CollectionPlanning, findCollectionWorkout } from './CollectionViews'
import { exportWorkoutAsFit } from './exportFit'
import { ImportFitSheet } from './ImportFitSheet'
import { type CollectionRowAction, AddToCollectionSheet, CollectionFormSheet, CustomCollectionDetail, DeleteCollectionAlert } from './CustomCollectionViews'
import { CollectionInspector, CustomCollectionInspector, WorkoutInspector } from './LibraryInspector'
import { LibraryList, LibraryTabs } from './LibraryList'
import { usePulse } from '../sync/pulse'
import { useCatalog, useCollectionStore, useLibraryStore } from './LibraryProvider'
import type { SaveOutcome } from './libraryStore'
import { type LibraryRoute, libraryPath, parseLibraryPath } from './routes'
import { WorkoutDetail } from './WorkoutDetail'
import { type EditorRequest, WorkoutEditor } from './WorkoutEditor'

const go = (route: LibraryRoute): void => navigate(libraryPath(route))

function BackLink({ to, children }: { to: LibraryRoute; children: string }) {
  return <BackButton to={libraryPath(to)}>{children}</BackButton>
}

function Notice({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <section className="card empty-card">
      <h2>{title}</h2>
      {children}
    </section>
  )
}

/** A workout the rider asked to put in a collection of their own. */
interface AddToCollectionRequest {
  /** Where the collection reads the workout from. */
  readonly source: CollectionItemSource
  readonly workoutName: string
  /** The rider's edited version, when the workout is an edited copy in one of their collections: it goes in as an edited copy of its own. */
  readonly edited?: PlannedWorkout
}

/**
 * The Library: the curated workouts, the goal-based collections and the rider's own, their own workouts, a
 * workout's page, and the editor (a sheet over the page; on a computer a page of its own). Riding isn't available on the web, so no page has a Ride
 * button. A collection's page adds it, or one of its weeks, to the Plan, and says whether it is on the Plan.
 * The rider's own collections are made, filled, edited and deleted here, and planned like the premade ones.
 *
 * On a computer a row that is clicked is picked for the inspector (LibraryInspector.tsx) and named in the
 * address (`?workout=`, `?collection=`): the workout or collection is looked at, put on the Plan or edited
 * from there, and its page is one more click away.
 */
export function LibraryPage({ rider, now }: { rider: Rider; now?: Date }) {
  const store = useLibraryStore(rider.id)
  const launchRide = useRideLauncher()
  const state = useSyncExternalStore(store.subscribe, store.getState)
  const collections = useCollectionStore(rider.id)
  const collectionsState = useSyncExternalStore(collections.subscribe, collections.getState)
  const { state: catalogState, retry } = useCatalog()
  const route = parseLibraryPath(usePathname())
  const desktop = useDesktop()
  const [query, setQuery] = useState<LibraryQuery>(emptyQuery)
  const [editing, setEditing] = useState<EditorRequest | null>(null)
  const [pendingDelete, setPendingDelete] = useState<LibraryWorkout | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [importing, setImporting] = useState<File | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const plan = usePlanView(rider, now, { library: store })
  const { showNotice } = useNotice()
  const [adding, setAdding] = useState<{ collection: WorkoutCollection; week: number | null } | null>(null)
  const [removing, setRemoving] = useState<WorkoutCollection | null>(null)
  const [removeError, setRemoveError] = useState<string | null>(null)
  // The rider's own collections.
  const [form, setForm] = useState<{ collection: CustomCollection | null } | null>(null)
  const [addingToCollection, setAddingToCollection] = useState<AddToCollectionRequest | null>(null)
  const [deletingCollection, setDeletingCollection] = useState<CustomCollection | null>(null)
  const [collectionBusy, setCollectionBusy] = useState(false)
  const [collectionError, setCollectionError] = useState<string | null>(null)
  const [addingCustom, setAddingCustom] = useState<CustomCollection | null>(null)
  const [removingCustom, setRemovingCustom] = useState<CustomCollection | null>(null)
  const [itemEditing, setItemEditing] = useState<{ collectionId: string; itemId: string; request: EditorRequest } | null>(null)

  // Load the rider's workouts, collections and FTP when the Library opens and when the window is back in front.
  useEffect(() => {
    void store.load()
    void collections.load()
  }, [store, collections])
  const refresh = useCallback(() => {
    void store.load()
    void collections.load()
  }, [store, collections])
  const busyEditing = editing !== null || itemEditing !== null || form !== null
  useEffect(() => {
    if (busyEditing) return
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [busyEditing, refresh])
  usePulse(() => {
    if (!busyEditing) refresh()
  })

  // A search or filter belongs to the list it was made on.
  const tab = route.kind === 'list' ? route.tab : null
  useEffect(() => setQuery(emptyQuery), [tab])

  useEffect(() => {
    if (toast === null) return
    const timer = window.setTimeout(() => setToast(null), 7000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const catalog: Catalog | null = catalogState.status === 'ready' ? catalogState.catalog : null
  const ftpWatts = state.ftpWatts
  const own = collectionsState.collections
  /** What the rider's collections read their workouts from: their own workouts, the curated Library and the premade collections. */
  const sources = useMemo(
    () => makeSources({ mine: state.saved.map((item) => item.workout), curated: catalog?.library ?? [], catalog: catalog?.collections ?? [] }),
    [state.saved, catalog],
  )

  const startNew = (): void => setEditing({ id: crypto.randomUUID(), mode: 'new', source: newWorkoutDraft(crypto.randomUUID()) })

  const exportFit = async (workout: LibraryWorkout): Promise<void> => {
    const outcome = await exportWorkoutAsFit(workout, ftpWatts)
    setToast(outcome.message)
  }

  const startEditing = (action: LibraryMenuAction, workout: LibraryWorkout): void => {
    if (action === 'delete') {
      setDeleteError(null)
      setPendingDelete(workout)
    } else if (action === 'addToCollection') {
      setAddingToCollection({ source: collectionSourceOf(workout), workoutName: workout.name })
    } else {
      setEditing({ id: crypto.randomUUID(), mode: action === 'edit' ? 'edit' : 'copy', source: workout })
    }
  }

  const confirmDelete = async (): Promise<void> => {
    if (pendingDelete === null) return
    setDeleting(true)
    const outcome = await store.remove(pendingDelete.id)
    setDeleting(false)
    if (outcome.kind === 'failed') {
      setDeleteError(outcome.message)
      return
    }
    const removed = pendingDelete
    setPendingDelete(null)
    if (outcome.kind === 'removed' && workoutSelection.id === removed.id) workoutSelection.clear()
    setToast(outcome.kind === 'removed' ? `Deleted '${removed.name}'.` : outcome.message)
    if (route.kind === 'workout' && route.id === removed.id && outcome.kind === 'removed') go({ kind: 'list', tab: 'mine' })
  }

  const workoutFor = (id: string): { workout: LibraryWorkout; mine: boolean } | null => {
    const curated = catalog?.library.find((item) => item.id === id)
    if (curated !== undefined) return { workout: curated, mine: false }
    const found = store.find(id)
    return found === undefined ? null : { workout: found.workout, mine: true }
  }

  const planning = (collection: WorkoutCollection): CollectionPlanning | null =>
    plan.state.status === 'ready'
      ? {
          upcoming: upcomingEntries(collection, plan.state.plan, plan.today, plan.state.deletedRides).length,
          onAdd: (week) => setAdding({ collection, week }),
          onRemove: () => {
            setRemoveError(null)
            setRemoving(collection)
          },
        }
      : null
  const customPlanning = (collection: CustomCollection): CollectionPlanning | null =>
    plan.state.status === 'ready'
      ? {
          upcoming: upcomingCustomEntries(collection, plan.state.plan, plan.today, plan.state.deletedRides).length,
          onAdd: () => setAddingCustom(collection),
          onRemove: () => {
            setRemoveError(null)
            setRemovingCustom(collection)
          },
        }
      : null
  // The row the inspector shows: a workout on Curated and My workouts, a collection on Collections.
  const listTab = route.kind === 'list' ? route.tab : null
  const workoutSelection = useSelection('workout', desktop && listTab !== null && listTab !== 'collections')
  const collectionSelection = useSelection('collection', desktop && listTab === 'collections')
  const selection = !desktop || listTab === null ? undefined : listTab === 'collections' ? collectionSelection : workoutSelection

  const sections = collectionSections(plan.state.goals, plan.state.status === 'ready' ? plan.state.plan : [], plan.today, catalog?.collections ?? [], own, plan.state.deletedRides)

  const confirmRemove = async (): Promise<void> => {
    if (removing === null) return
    const outcome = await plan.store.removeUpcoming(removing, plan.today)
    if (outcome.kind === 'failed') return setRemoveError(outcome.message)
    const addition = outcome.value
    setRemoving(null)
    showNotice(additionMessage(addition), async () => void (await plan.store.undo(addition)))
  }

  const confirmRemoveCustom = async (): Promise<void> => {
    if (removingCustom === null) return
    const outcome = await plan.store.removeUpcomingCustom(removingCustom, plan.today)
    if (outcome.kind === 'failed') return setRemoveError(outcome.message)
    const addition = outcome.value
    setRemovingCustom(null)
    showNotice(additionMessage(addition), async () => void (await plan.store.undo(addition)))
  }

  const addedToThePlan = (addition: PlanAddition): void => {
    setAdding(null)
    setAddingCustom(null)
    showNotice(additionMessage(addition), async () => void (await plan.store.undo(addition)))
    navigate(planPath(addition.firstDay ?? undefined))
  }

  /** A workout was put on a day from an inspector: say so, with Undo. */
  const addedToADay = (entry: PlanEntry): void => showNotice(addedMessage(entry), async () => void (await plan.store.remove(entry.id)))

  // MARK: The rider's own collections

  /** Runs a change to the collections; the problem to show, or null once it is in (a note about a conflict goes to the toast). */
  const changeCollections = async <T,>(
    change: (list: readonly CustomCollection[]) => { collections: readonly CustomCollection[]; value: T },
    then?: (value: T) => void,
  ): Promise<string | null> => {
    const outcome = await collections.mutate(change, sources)
    if (outcome.kind === 'failed') return outcome.message
    if (outcome.notice !== null) setToast(outcome.notice)
    then?.(outcome.value)
    return null
  }

  const saveForm = async (draft: CustomCollectionDraft): Promise<string | null> =>
    changeCollections(
      (list) => {
        const applied = applyDraft(draft, list)
        return { collections: applied.collections, value: applied.id }
      },
      (id) => {
        setForm(null)
        setToast(draft.original === null ? `Created '${draft.name.trim()}'.` : `Saved '${draft.name.trim()}'.`)
        if (draft.original === null) go({ kind: 'collection', id })
      },
    )

  const confirmDeleteCollection = async (): Promise<void> => {
    if (deletingCollection === null) return
    const target = deletingCollection
    setCollectionBusy(true)
    setCollectionError(null)
    const problem = await changeCollections(
      (list) => ({ collections: deleteCollection(list, target.id), value: undefined }),
      () => {
        setDeletingCollection(null)
        setToast(`Deleted '${target.name}'.`)
        if (route.kind !== 'list') go({ kind: 'list', tab: 'collections' })
      },
    )
    setCollectionBusy(false)
    if (problem !== null) setCollectionError(problem)
  }

  const addToOwn = (request: AddToCollectionRequest) => async (id: string): Promise<string | null> =>
    changeCollections((list) => {
      const added = addToCollection(request.source, id, list, sources, request.edited === undefined ? {} : { edited: request.edited })
      return { collections: added.collections, value: undefined }
    })

  const createWithWorkout = (request: AddToCollectionRequest) => async (name: string, goal: string | null): Promise<string | null> =>
    changeCollections((list) => {
      const created = createCollectionWith(name, request.source, list, sources, { goal, ...(request.edited === undefined ? {} : { edited: request.edited }) })
      return { collections: created.collections, value: undefined }
    })

  /** A collection's workout as the rest of the Library shows one. */
  const libraryWorkoutOf = (collection: CustomCollection, resolved: ResolvedCollectionItem): LibraryWorkout => collectionWorkoutFor(collection, resolved, sources).workout

  const rowAction = async (collection: CustomCollection, action: CollectionRowAction, resolved: ResolvedCollectionItem): Promise<void> => {
    if (action === 'edit') {
      setItemEditing({ collectionId: collection.id, itemId: resolved.id, request: { id: crypto.randomUUID(), mode: 'edit', source: libraryWorkoutOf(collection, resolved) } })
      return
    }
    setCollectionBusy(true)
    const name = resolved.workout.name
    const problem = await changeCollections((list) => {
      const next = (change: (target: CustomCollection) => CustomCollection): { collections: readonly CustomCollection[]; value: undefined } => ({
        collections: list.map((candidate) => (candidate.id === collection.id ? change(candidate) : candidate)),
        value: undefined,
      })
      switch (action) {
        case 'remove':
          return next((target) => removeItem(target, resolved.id))
        case 'revert':
          return next((target) => revertItem(target, resolved.id, sources))
        case 'up':
          return next((target) => moveItem(target, resolved.id, -1))
        case 'down':
          return next((target) => moveItem(target, resolved.id, 1))
      }
    })
    setCollectionBusy(false)
    if (problem !== null) setToast(problem)
    else if (action === 'remove') setToast(`Removed '${name}' from '${collection.name}'.`)
    else if (action === 'revert') setToast(`'${name}' is back to the original.`)
  }

  const saveItem = async (collectionId: string, itemId: string, name: string, steps: Parameters<typeof editItem>[3]): Promise<SaveOutcome> => {
    let saved: LibraryWorkout | null = null
    const problem = await changeCollections((list) => {
      const edited = list.map((candidate) => (candidate.id === collectionId ? editItem(candidate, itemId, name, steps, sources) : candidate))
      const target = edited.find((candidate) => candidate.id === collectionId)
      const row = target === undefined ? undefined : resolvedItems(target, sources).find((resolved) => resolved.id === itemId)
      if (target !== undefined && row !== undefined) saved = libraryWorkoutOf(target, row)
      return { collections: edited, value: undefined }
    })
    if (problem !== null || saved === null) return { kind: 'failed', message: problem ?? "That workout isn't in the collection." }
    return { kind: 'saved', workout: saved, notice: null }
  }

  const needsCatalog = route.kind !== 'list' || route.tab !== 'mine'
  const mineCount = state.status === 'ready' ? state.saved.length : null
  let body: React.ReactNode
  if (needsCatalog && catalogState.status === 'failed') {
    body = (
      <Notice title="Couldn't load the Library">
        <p className="muted">The curated workouts didn&apos;t load. Check your connection and try again.</p>
        <div className="empty-actions">
          <button type="button" className="btn btn-primary btn-small" onClick={retry}>
            Try again
          </button>
        </div>
      </Notice>
    )
  } else if (needsCatalog && catalog === null) {
    body = <p className="muted" role="status">Loading the Library…</p>
  } else if (route.kind === 'list') {
    if (route.tab === 'mine' && state.status === 'failed') {
      body = (
        <Notice title="Couldn't load your workouts">
          <p className="muted">{state.error}</p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary btn-small" onClick={refresh}>
              Try again
            </button>
          </div>
        </Notice>
      )
    } else if (route.tab === 'mine' && state.status !== 'ready') {
      body = <p className="muted" role="status">Loading your workouts…</p>
    } else {
      body = (
        <LibraryList
          tab={route.tab}
          query={query}
          onQuery={setQuery}
          catalog={catalog ?? { goals: [], library: [], collections: [] }}
          saved={state.saved}
          hidden={state.hidden}
          ftpWatts={ftpWatts}
          sections={sections}
          allCustom={own}
          sources={sources}
          go={go}
          onAction={startEditing}
          onNew={startNew}
          onNewCollection={() => setForm({ collection: null })}
          mineCount={mineCount}
          goals={plan.state.goals}
          showTabs={!desktop}
          selection={selection}
        />
      )
    }
  } else if (route.kind === 'workout') {
    const found = workoutFor(route.id)
    if (found === null && (state.status === 'idle' || state.status === 'loading')) {
      body = <p className="muted" role="status">Loading…</p>
    } else if (found === null) {
      body = (
        <>
          <BackLink to={{ kind: 'list', tab: 'curated' }}>Library</BackLink>
          <Notice title="Workout not found">
            <p className="muted">It may have been deleted on another device.</p>
          </Notice>
        </>
      )
    } else {
      body = (
        <>
          <WorkoutDetail
            workout={found.workout}
            back={<BackLink to={{ kind: 'list', tab: found.mine ? 'mine' : 'curated' }}>{found.mine ? 'My workouts' : 'Library'}</BackLink>}
            planning={plan.state.status === 'ready' ? { view: plan, onAdded: addedToADay } : undefined}
            ftpWatts={ftpWatts}
            mine={found.mine}
            canAddToCollection
            onAction={(action) => startEditing(action, found.workout)}
            onExport={() => void exportFit(found.workout)}
          />
        </>
      )
    }
  } else if (route.kind === 'collection') {
    const custom = collections.find(route.id)
    const collection = catalog?.collections.find((item) => item.id === route.id)
    if (custom !== undefined) {
      body = (
        <>
          <BackLink to={{ kind: 'list', tab: 'collections' }}>Collections</BackLink>
          <CustomCollectionDetail
            collection={custom}
            sources={sources}
            ftpWatts={ftpWatts}
            go={go}
            planning={customPlanning(custom)}
            busy={collectionBusy}
            onEdit={() => setForm({ collection: custom })}
            onDelete={() => {
              setCollectionError(null)
              setDeletingCollection(custom)
            }}
            onRowAction={(action, resolved) => void rowAction(custom, action, resolved)}
          />
        </>
      )
    } else if (collection !== undefined) {
      body = (
        <>
          <BackLink to={{ kind: 'list', tab: 'collections' }}>Collections</BackLink>
          <CollectionDetail collection={collection} ftpWatts={ftpWatts} go={go} planning={planning(collection)} />
        </>
      )
    } else if (collectionsState.status === 'idle' || collectionsState.status === 'loading') {
      body = <p className="muted" role="status">Loading…</p>
    } else {
      body = (
        <>
          <BackLink to={{ kind: 'list', tab: 'collections' }}>Collections</BackLink>
          <Notice title="Collection not found">
            <p className="muted">It may have been deleted on another device.</p>
          </Notice>
        </>
      )
    }
  } else {
    const custom = collections.find(route.collectionId)
    const collection = catalog?.collections.find((item) => item.id === route.collectionId)
    const row = custom === undefined ? undefined : resolvedItems(custom, sources).find((resolved) => resolved.id === route.workoutId)
    const found = collection === undefined ? null : findCollectionWorkout(collection, route.workoutId)
    if (custom !== undefined && row !== undefined) {
      body = (
        <>
          <WorkoutDetail
            back={<BackLink to={{ kind: 'collection', id: custom.id }}>{custom.name}</BackLink>}
            workout={libraryWorkoutOf(custom, row)}
            caption={row.isEdited ? `From ${custom.name} · Edited` : `From ${custom.name}`}
            ftpWatts={ftpWatts}
            mine={false}
            readOnly
            canAddToCollection
            onAction={() => setAddingToCollection({ source: row.item.source, workoutName: row.workout.name, ...(row.isEdited ? { edited: row.workout } : {}) })}
            onExport={() => void exportFit(libraryWorkoutOf(custom, row))}
          />
        </>
      )
    } else if (collection !== undefined && found !== null) {
      body = (
        <>
          <WorkoutDetail
            back={<BackLink to={{ kind: 'collection', id: collection.id }}>{collection.name}</BackLink>}
            workout={found.workout}
            caption={found.week === null ? undefined : `From ${collection.name} · Week ${found.week}`}
            ftpWatts={ftpWatts}
            mine={false}
            readOnly
            canAddToCollection
            onAction={() => setAddingToCollection({ source: slotSource(found.slot, collection.id), workoutName: found.workout.name })}
            onExport={() => void exportFit(found.workout)}
          />
        </>
      )
    } else if (custom === undefined && collection === undefined && (collectionsState.status === 'idle' || collectionsState.status === 'loading')) {
      body = <p className="muted" role="status">Loading…</p>
    } else {
      body = (
        <>
          <BackLink to={{ kind: 'list', tab: 'collections' }}>Collections</BackLink>
          <Notice title="Workout not found" />
        </>
      )
    }
  }

  // The inspector, once what its row names is known: a workout of the tab on show, or a collection.
  let inspector: React.ReactNode = null
  if (workoutSelection.id !== null && listTab !== null) {
    const found = workoutFor(workoutSelection.id)
    if (found !== null && found.mine === (listTab === 'mine')) {
      inspector = (
        <WorkoutInspector
          key={found.workout.id}
          workout={found.workout}
          mine={found.mine}
          ftpWatts={ftpWatts}
          plan={plan}
          onAction={(action) => startEditing(action, found.workout)}
          onAdded={addedToADay}
          onClose={workoutSelection.clear}
        />
      )
    }
  } else if (collectionSelection.id !== null) {
    const custom = collections.find(collectionSelection.id)
    const premade = catalog?.collections.find((item) => item.id === collectionSelection.id)
    if (custom !== undefined) {
      inspector = <CustomCollectionInspector collection={custom} sources={sources} planning={customPlanning(custom)} onClose={collectionSelection.clear} />
    } else if (premade !== undefined) {
      inspector = <CollectionInspector collection={premade} suggested={suitsGoals(premade, plan.state.goals)} planning={planning(premade)} onClose={collectionSelection.clear} />
    }
  }

  const editingCollection = itemEditing === null ? undefined : collections.find(itemEditing.collectionId)
  const addRows = addingToCollection === null ? [] : addToCollectionRows(addingToCollection.source, own, { edited: addingToCollection.edited !== undefined })

  // On a computer the editor is a page: it takes the place of the list or the workout it was opened from.
  const editorPage = desktop && (editing !== null || (itemEditing !== null && editingCollection !== undefined))

  return (
    <>
      {editorPage ? (
        <h1 className="sr-only">Library</h1>
      ) : route.kind === 'list' ? (
        <header className="page-head library-head">
          <h1>Library</h1>
          {/* On a computer the sections are tabs in the page's bar, whatever the list under them is doing. */}
          {desktop && <LibraryTabs tab={route.tab} mineCount={mineCount} go={go} />}
          <Toolbar>
            {launchRide !== null && <ToolbarTextButton label="Free ride" onClick={() => launchRide(freeRideWorkout)} />}
            <ToolbarButtonMenu
              icon="plus"
              label="Add workout"
              items={[
                { label: 'New workout', onSelect: startNew },
                { label: 'Import FIT workout…', onSelect: () => fileInput.current?.click() },
              ]}
            />
          </Toolbar>
        </header>
      ) : (
        // A pushed screen's title is its workout's or collection's name; the section's stays for the outline.
        <h1 className="sr-only">Library</h1>
      )}
      {/* The file chooser for Import; the file never leaves the page. */}
      <input
        ref={fileInput}
        type="file"
        className="sr-only"
        accept=".fit,application/octet-stream"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="import-fit-input"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file !== undefined) setImporting(file)
        }}
      />
      {state.error !== null && state.status === 'ready' && (
        <p className="field-error" role="alert">
          {state.error}
        </p>
      )}
      {collectionsState.error !== null && (
        <p className="field-error" role="alert">
          {collectionsState.error}
        </p>
      )}
      {!editorPage && body}
      {!editorPage && inspector}

      {editing !== null && (
        <WorkoutEditor
          key={editing.id}
          request={editing}
          ftpWatts={ftpWatts}
          save={(name, steps) => store.save({ id: editing.id, mode: editing.mode, source: editing.source, name, steps })}
          onClose={() => setEditing(null)}
          onSaved={(outcome) => {
            setEditing(null)
            setToast(outcome.notice ?? `Saved '${outcome.workout.name}'.`)
            go({ kind: 'workout', id: outcome.workout.id })
          }}
        />
      )}

      {importing !== null && (
        <ImportFitSheet
          key={`${importing.name}:${importing.lastModified}:${importing.size}`}
          file={importing}
          ftpWatts={ftpWatts}
          save={({ id, source, name, steps }) => store.save({ id, mode: 'copy', source, name, steps })}
          onClose={() => setImporting(null)}
          onSaved={(outcome) => {
            setImporting(null)
            setToast(outcome.notice ?? `Imported '${outcome.workout.name}' into My workouts.`)
            go({ kind: 'workout', id: outcome.workout.id })
          }}
        />
      )}

      {itemEditing !== null && editingCollection !== undefined && (
        <WorkoutEditor
          key={itemEditing.request.id}
          request={itemEditing.request}
          ftpWatts={ftpWatts}
          save={(name, steps) => saveItem(itemEditing.collectionId, itemEditing.itemId, name, steps)}
          onClose={() => setItemEditing(null)}
          onSaved={(outcome) => {
            setItemEditing(null)
            setToast(outcome.notice ?? `Saved '${outcome.workout.name}' in '${editingCollection.name}'.`)
          }}
        />
      )}

      {pendingDelete !== null && (
        <Alert
          title={deletionTitle(pendingDelete)}
          confirmLabel={deleting ? 'Deleting…' : 'Delete'}
          destructive
          busy={deleting}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => void confirmDelete()}
        >
          <p>It is removed from your Library on all your devices. Rides you have already done stay as they are.</p>
          {deleteError !== null && (
            <p className="field-error" role="alert">
              {deleteError}
            </p>
          )}
        </Alert>
      )}

      {adding !== null && <AddToPlanDialog view={plan} collection={adding.collection} week={adding.week} onClose={() => setAdding(null)} onAdded={addedToThePlan} />}
      {addingCustom !== null && <AddCustomToPlanDialog view={plan} collection={addingCustom} sources={sources} onClose={() => setAddingCustom(null)} onAdded={addedToThePlan} />}

      {removing !== null && (
        <Alert
          title={removalTitle(upcomingEntries(removing, plan.state.plan, plan.today, plan.state.deletedRides).length)}
          confirmLabel="Remove"
          destructive
          onCancel={() => setRemoving(null)}
          onConfirm={() => void confirmRemove()}
        >
          <p>Only {removing.name} workouts still to ride come off. Rides you have done, past days and workouts you added yourself stay.</p>
          {removeError !== null && (
            <p className="field-error" role="alert">
              {removeError}
            </p>
          )}
        </Alert>
      )}

      {removingCustom !== null && (
        <Alert
          title={removalTitle(upcomingCustomEntries(removingCustom, plan.state.plan, plan.today, plan.state.deletedRides).length)}
          confirmLabel="Remove"
          destructive
          onCancel={() => setRemovingCustom(null)}
          onConfirm={() => void confirmRemoveCustom()}
        >
          <p>Only {removingCustom.name} workouts still to ride come off. Rides you have done, past days and workouts you added yourself stay.</p>
          {removeError !== null && (
            <p className="field-error" role="alert">
              {removeError}
            </p>
          )}
        </Alert>
      )}

      {form !== null && <CollectionFormSheet collection={form.collection} sources={sources} onSave={saveForm} onClose={() => setForm(null)} />}

      {addingToCollection !== null && (
        <AddToCollectionSheet
          workoutName={addingToCollection.workoutName}
          collections={own}
          rows={addRows}
          onAdd={addToOwn(addingToCollection)}
          onCreate={createWithWorkout(addingToCollection)}
          onClose={() => setAddingToCollection(null)}
        />
      )}

      {deletingCollection !== null && (
        <DeleteCollectionAlert collection={deletingCollection} busy={collectionBusy} error={collectionError} onCancel={() => setDeletingCollection(null)} onConfirm={() => void confirmDeleteCollection()} />
      )}

      {toast !== null && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  )
}
