import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { type Catalog, type PlanDay, type PlanInputs, type Rider, planDayOf } from '@openhammy/domain'
import { useCatalog, useLibraryStore } from '../library/LibraryProvider'
import type { LibraryState, LibraryStore } from '../library/libraryStore'
import type { PlanState, PlanStore } from './planStore'
import { usePulse } from '../sync/pulse'
import { usePlanStore } from './PlanProvider'

/** The rider's day now, kept current: it moves at midnight, with a new time zone, and when the window comes back to the front. */
export function useToday(fixed?: Date): { today: PlanDay; now: Date } {
  const [now, setNow] = useState(() => fixed ?? new Date())
  useEffect(() => {
    if (fixed !== undefined) return
    const refresh = (): void => setNow((current) => (planDayOf(current) === planDayOf(new Date()) ? current : new Date()))
    const timer = window.setInterval(refresh, 30_000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [fixed])
  return { today: planDayOf(now), now }
}

export interface PlanView {
  readonly store: PlanStore
  readonly state: PlanState
  readonly library: LibraryState
  /** The curated workouts and collections; null while they load. */
  readonly catalog: Catalog | null
  readonly catalogFailed: boolean
  readonly retryCatalog: () => void
  readonly today: PlanDay
  readonly now: Date
  /** Everything the week and month models need. */
  readonly inputs: PlanInputs
  /** The plan, the rides and the catalog are all in. */
  readonly ready: boolean
  readonly reload: () => void
}

/**
 * Loads one rider's plan, rides, FTP and saved workouts when a screen opens and when the window is back in front, and keeps them current.
 * A screen that loads the saved workouts itself passes its `library` store, which is then read but not loaded here.
 */
export function usePlanView(rider: Rider, fixedNow?: Date, { library: ownLibrary }: { library?: LibraryStore } = {}): PlanView {
  const store = usePlanStore(rider.id)
  const planLibrary = useLibraryStore(rider.id)
  const libraryStore = ownLibrary ?? planLibrary
  const loadsLibrary = ownLibrary === undefined
  const state = useSyncExternalStore(store.subscribe, store.getState)
  const library = useSyncExternalStore(libraryStore.subscribe, libraryStore.getState)
  const { state: catalogState, retry } = useCatalog()
  const { today, now } = useToday(fixedNow)

  const reload = useCallback(() => {
    void store.load()
    if (loadsLibrary) void libraryStore.load()
  }, [store, libraryStore, loadsLibrary])
  useEffect(() => {
    reload()
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [reload])
  usePulse(reload)

  const catalog = catalogState.status === 'ready' ? catalogState.catalog : null
  return {
    store,
    state,
    library,
    catalog,
    catalogFailed: catalogState.status === 'failed',
    retryCatalog: retry,
    today,
    now,
    inputs: { plan: state.plan, today, rides: state.rides, deletedRides: state.deletedRides, ftpWatts: library.ftpWatts },
    ready: state.status === 'ready' && catalog !== null,
    reload,
  }
}
