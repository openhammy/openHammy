import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  type Catalog,
  type LibraryMenuAction,
  type LibraryQuery,
  type LibraryWorkout,
  type PlanAddition,
  type Rider,
  type WorkoutCollection,
  addedToPlan,
  additionMessage,
  deletionTitle,
  emptyQuery,
  newWorkoutDraft,
  removalTitle,
  upcomingEntries,
} from '@openhammy/domain'
import { AddToPlanDialog } from '../plan/AddToPlanDialog'
import { useNotice } from '../plan/PlanProvider'
import { planPath } from '../plan/planRoutes'
import { usePlanView } from '../plan/usePlan'
import { BackButton } from '../nav/NavContext'
import { navigate, usePathname } from '../router'
import { Alert } from '../ui/sheet/Alert'
import { Toolbar, ToolbarButtonMenu } from '../nav/Toolbar'
import { CollectionDetail, type CollectionPlanning, findCollectionWorkout } from './CollectionViews'
import { exportWorkoutAsFit } from './exportFit'
import { ImportFitSheet } from './ImportFitSheet'
import { LibraryList } from './LibraryList'
import { usePulse } from '../sync/pulse'
import { useCatalog, useLibraryStore } from './LibraryProvider'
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

/**
 * The Library: the curated workouts, the goal-based collections and the rider's own workouts, a
 * workout's page, and the editor in a panel. Riding isn't available on the web, so no page has a Ride
 * button. A collection's page adds it, or one of its weeks, to the Plan, and says whether it is on the Plan.
 */
export function LibraryPage({ rider, now }: { rider: Rider; now?: Date }) {
  const store = useLibraryStore(rider.id)
  const state = useSyncExternalStore(store.subscribe, store.getState)
  const { state: catalogState, retry } = useCatalog()
  const route = parseLibraryPath(usePathname())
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

  // Load the rider's workouts and FTP when the Library opens and when the window is back in front.
  useEffect(() => {
    void store.load()
  }, [store])
  const refresh = useCallback(() => void store.load(), [store])
  useEffect(() => {
    if (editing !== null) return
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [editing, refresh])
  usePulse(() => {
    if (editing === null) refresh()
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

  const startNew = (): void => setEditing({ id: crypto.randomUUID(), mode: 'new', source: newWorkoutDraft(crypto.randomUUID()) })

  const exportFit = async (workout: LibraryWorkout): Promise<void> => {
    const outcome = await exportWorkoutAsFit(workout, ftpWatts)
    setToast(outcome.message)
  }

  const startEditing = (action: LibraryMenuAction, workout: LibraryWorkout): void => {
    if (action === 'delete') {
      setDeleteError(null)
      setPendingDelete(workout)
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
    setToast(outcome.kind === 'removed' ? `Deleted '${removed.name}'.` : outcome.message)
    if (route.kind === 'workout' && route.id === removed.id && outcome.kind === 'removed') go({ kind: 'list', tab: 'mine' })
  }

  const workoutFor = (id: string): { workout: LibraryWorkout; mine: boolean } | null => {
    const curated = catalog?.library.find((item) => item.id === id)
    if (curated !== undefined) return { workout: curated, mine: false }
    const own = store.find(id)
    return own === undefined ? null : { workout: own.workout, mine: true }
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
  const added = catalog !== null && plan.state.status === 'ready' ? addedToPlan(catalog.collections, plan.state.plan, plan.today, plan.state.deletedRides) : []

  const confirmRemove = async (): Promise<void> => {
    if (removing === null) return
    const outcome = await plan.store.removeUpcoming(removing, plan.today)
    if (outcome.kind === 'failed') return setRemoveError(outcome.message)
    const addition = outcome.value
    setRemoving(null)
    showNotice(additionMessage(addition), async () => void (await plan.store.undo(addition)))
  }

  const addedToThePlan = (addition: PlanAddition): void => {
    setAdding(null)
    showNotice(additionMessage(addition), async () => void (await plan.store.undo(addition)))
    navigate(planPath(addition.firstDay ?? undefined))
  }

  const needsCatalog = route.kind !== 'list' || route.tab !== 'mine'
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
          added={added}
          go={go}
          onAction={startEditing}
          onNew={startNew}
          mineCount={state.status === 'ready' ? state.saved.length : null}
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
          <BackLink to={{ kind: 'list', tab: found.mine ? 'mine' : 'curated' }}>{found.mine ? 'My workouts' : 'Library'}</BackLink>
          <WorkoutDetail
            workout={found.workout}
            ftpWatts={ftpWatts}
            mine={found.mine}
            onAction={(action) => startEditing(action, found.workout)}
            onExport={() => void exportFit(found.workout)}
          />
        </>
      )
    }
  } else if (route.kind === 'collection') {
    const collection = catalog?.collections.find((item) => item.id === route.id)
    body =
      collection === undefined ? (
        <>
          <BackLink to={{ kind: 'list', tab: 'collections' }}>Collections</BackLink>
          <Notice title="Collection not found" />
        </>
      ) : (
        <>
          <BackLink to={{ kind: 'list', tab: 'collections' }}>Collections</BackLink>
          <CollectionDetail collection={collection} ftpWatts={ftpWatts} go={go} planning={planning(collection)} />
        </>
      )
  } else {
    const collection = catalog?.collections.find((item) => item.id === route.collectionId)
    const found = collection === undefined ? null : findCollectionWorkout(collection, route.workoutId)
    body =
      collection === undefined || found === null ? (
        <>
          <BackLink to={{ kind: 'list', tab: 'collections' }}>Collections</BackLink>
          <Notice title="Workout not found" />
        </>
      ) : (
        <>
          <BackLink to={{ kind: 'collection', id: collection.id }}>{collection.name}</BackLink>
          <WorkoutDetail
            workout={found.workout}
            caption={found.week === null ? undefined : `From ${collection.name} · Week ${found.week}`}
            ftpWatts={ftpWatts}
            mine={false}
            readOnly
            onAction={() => undefined}
            onExport={() => void exportFit(found.workout)}
          />
        </>
      )
  }

  return (
    <>
      {route.kind === 'list' ? (
        <header className="page-head library-head">
          <h1>Library</h1>
          <Toolbar>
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
      {body}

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

      {toast !== null && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  )
}
