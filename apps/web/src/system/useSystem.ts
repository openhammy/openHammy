import { useCallback, useEffect, useRef, useState } from 'react'
import { useServices } from '../app-context'
import type { SystemBackend, SystemStatus } from './backend'

export type SystemState = { readonly status: 'loading' } | { readonly status: 'failed'; readonly error: unknown } | { readonly status: 'loaded'; readonly value: SystemStatus }

/**
 * The server's own state for Settings: its version, the nightly copy and the update notice. It loads when
 * the screen opens and again when the window comes back to the front; `change` applies a switch and shows
 * the server's answer. An answer that arrives after the screen has gone is dropped.
 */
export function useSystem(): { state: SystemState; change: (work: (system: SystemBackend) => Promise<SystemStatus>) => Promise<void>; error: unknown } {
  const { profile } = useServices()
  const system = profile.system
  const [state, setState] = useState<SystemState>({ status: 'loading' })
  const [error, setError] = useState<unknown>(null)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const load = useCallback(() => {
    system.status().then(
      (value) => {
        if (alive.current) setState({ status: 'loaded', value })
      },
      (failure: unknown) => {
        if (alive.current) setState((previous) => (previous.status === 'loaded' ? previous : { status: 'failed', error: failure }))
      },
    )
  }, [system])

  useEffect(() => {
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [load])

  const change = useCallback(
    async (work: (system: SystemBackend) => Promise<SystemStatus>) => {
      setError(null)
      try {
        const value = await work(system)
        if (alive.current) setState({ status: 'loaded', value })
      } catch (failure) {
        if (alive.current) setError(failure)
      }
    },
    [system],
  )

  return { state, change, error }
}
