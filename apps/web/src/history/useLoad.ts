import { useCallback, useEffect, useRef, useState } from 'react'

export type Loadable<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'failed'; readonly error: unknown }
  | { readonly status: 'loaded'; readonly value: T }

/**
 * Runs `load` when `key` changes and returns where it stands, with a function that runs it again and
 * one that runs it again quietly (the screen keeps what it shows until the new answer comes, and keeps
 * it if that fails: for the pulse that brings in what other devices did). A result that arrives after
 * the screen moved on (another rider, another ride, unmounted) is dropped.
 */
export function useLoad<T>(load: () => Promise<T>, key: readonly unknown[]): [Loadable<T>, () => void, () => void] {
  const [state, setState] = useState<Loadable<T>>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [refreshes, setRefreshes] = useState(0)
  const quiet = useRef(false)
  // `key` is the caller's list of what `load` depends on.
  const run = useCallback(load, [...key, attempt])
  useEffect(() => {
    let current = true
    const refreshing = quiet.current
    quiet.current = false
    if (!refreshing) setState({ status: 'loading' })
    run().then(
      (value) => {
        if (current) setState({ status: 'loaded', value })
      },
      (error: unknown) => {
        if (current) setState((previous) => (refreshing && previous.status === 'loaded' ? previous : { status: 'failed', error }))
      },
    )
    return () => {
      current = false
    }
  }, [run, refreshes])
  return [
    state,
    useCallback(() => setAttempt((count) => count + 1), []),
    useCallback(() => {
      quiet.current = true
      setRefreshes((count) => count + 1)
    }, []),
  ]
}
