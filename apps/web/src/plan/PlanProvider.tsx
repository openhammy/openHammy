import './plan.css'
import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useServices } from '../app-context'
import type { PlanBackend } from './backend'
import { PlanStore } from './planStore'

/** What the Plan needs from outside: the account's plan entries. */
export interface PlanServices {
  readonly backend: PlanBackend
}

/** A message with the Undo that takes it back, floating for a few seconds: a deleted workout, or workouts added from a collection. */
export interface PlanNotice {
  readonly id: number
  readonly message: string
  readonly undo: () => Promise<void>
}

interface PlanContextValue {
  readonly services: PlanServices
  readonly notice: PlanNotice | null
  readonly showNotice: (message: string, undo: () => Promise<void>) => void
  readonly dismissNotice: () => void
}

const Context = createContext<PlanContextValue | null>(null)

/** How long Undo is offered before the change stands. */
export const noticeSeconds = 8

/** Gives the Plan and Today their backend, keeps one store per rider and holds the Undo notice. */
export function PlanProvider({ services, children }: { services: PlanServices; children: ReactNode }) {
  const [notice, setNotice] = useState<PlanNotice | null>(null)
  const counter = useRef(0)
  const showNotice = useCallback((message: string, undo: () => Promise<void>) => {
    counter.current += 1
    setNotice({ id: counter.current, message, undo })
  }, [])
  const dismissNotice = useCallback(() => setNotice(null), [])
  useEffect(() => {
    if (notice === null) return
    const timer = window.setTimeout(() => setNotice((current) => (current?.id === notice.id ? null : current)), noticeSeconds * 1000)
    return () => window.clearTimeout(timer)
  }, [notice])
  const value = useMemo(() => ({ services, notice, showNotice, dismissNotice }), [services, notice, showNotice, dismissNotice])
  return <Context.Provider value={value}>{children}</Context.Provider>
}

function usePlanContext(): PlanContextValue {
  const value = useContext(Context)
  if (value === null) throw new Error('PlanProvider is missing: wrap the app in <PlanProvider>.')
  return value
}

/** The notice floating now, and how to raise or clear one. */
export function useNotice(): Pick<PlanContextValue, 'notice' | 'showNotice' | 'dismissNotice'> {
  const { notice, showNotice, dismissNotice } = usePlanContext()
  return { notice, showNotice, dismissNotice }
}

/** The store of one rider's plan; the same store for the same rider as long as the backends stay, so coming back to a rider shows their plan at once. */
export function usePlanStore(profileId: string): PlanStore {
  const { services } = usePlanContext()
  const { history } = useServices()
  const stores = useRef(new Map<string, PlanStore>())
  const owner = useRef<unknown[]>([])
  if (owner.current[0] !== services.backend || owner.current[1] !== history) {
    owner.current = [services.backend, history]
    stores.current.clear()
  }
  let store = stores.current.get(profileId)
  if (store === undefined) {
    store = new PlanStore({ backend: services.backend, history, profileId })
    stores.current.set(profileId, store)
  }
  return store
}
