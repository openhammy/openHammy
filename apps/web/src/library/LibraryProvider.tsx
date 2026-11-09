import { type ReactNode, createContext, useContext, useEffect, useRef, useState } from 'react'
import type { Catalog } from '@openhammy/domain'
import type { LibraryBackend } from './backend'
import { CollectionStore } from './collectionStore'
import { LibraryStore } from './libraryStore'

/** What the Library needs from outside: the account's workouts and FTP, and the curated catalog. */
export interface LibraryServices {
  readonly backend: LibraryBackend
  readonly loadCatalog: () => Promise<Catalog>
}

const ServicesContext = createContext<LibraryServices | null>(null)

/** Gives the Library its backend and catalog. One store per rider is kept, so switching back to a rider shows their workouts at once. */
export function LibraryProvider({ services, children }: { services: LibraryServices; children: ReactNode }) {
  return <ServicesContext.Provider value={services}>{children}</ServicesContext.Provider>
}

export function useLibraryServices(): LibraryServices {
  const services = useContext(ServicesContext)
  if (services === null) throw new Error('LibraryProvider is missing: wrap the app in <LibraryProvider>.')
  return services
}

/** The store of one rider's workouts; the same store for the same rider as long as the backend stays. */
export function useLibraryStore(profileId: string): LibraryStore {
  const { backend } = useLibraryServices()
  const stores = useRef(new Map<string, LibraryStore>())
  const owner = useRef(backend)
  if (owner.current !== backend) {
    owner.current = backend
    stores.current.clear()
  }
  let store = stores.current.get(profileId)
  if (store === undefined) {
    store = new LibraryStore({ backend, profileId })
    stores.current.set(profileId, store)
  }
  return store
}

/** The store of one rider's own collections; the same store for the same rider as long as the backend stays. */
export function useCollectionStore(profileId: string): CollectionStore {
  const { backend } = useLibraryServices()
  const stores = useRef(new Map<string, CollectionStore>())
  const owner = useRef(backend)
  if (owner.current !== backend) {
    owner.current = backend
    stores.current.clear()
  }
  let store = stores.current.get(profileId)
  if (store === undefined) {
    store = new CollectionStore({ backend, profileId })
    stores.current.set(profileId, store)
  }
  return store
}

export type CatalogState = { status: 'loading' } | { status: 'ready'; catalog: Catalog } | { status: 'failed' }

/** Loads the curated catalog once (it is a separate file, fetched when the Library is first opened). */
export function useCatalog(): { state: CatalogState; retry: () => void } {
  const { loadCatalog } = useLibraryServices()
  const [state, setState] = useState<CatalogState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    setState({ status: 'loading' })
    loadCatalog().then(
      (catalog) => {
        if (current) setState({ status: 'ready', catalog })
      },
      () => {
        if (current) setState({ status: 'failed' })
      },
    )
    return () => {
      current = false
    }
  }, [loadCatalog, attempt])
  return { state, retry: () => setAttempt((count) => count + 1) }
}
