import { useCallback, useEffect, useState } from 'react'

export type Loadable<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'failed'; readonly error: unknown }
  | { readonly status: 'loaded'; readonly value: T }

/**
 * Runs `load` when `key` changes and returns where it stands, with a function that runs it again.
 * A result that arrives after the screen moved on (another rider, another ride, unmounted) is dropped.
 */
export function useLoad<T>(load: () => Promise<T>, key: readonly unknown[]): [Loadable<T>, () => void] {
  const [state, setState] = useState<Loadable<T>>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  // `key` is the caller's list of what `load` depends on.
  const run = useCallback(load, [...key, attempt])
  useEffect(() => {
    let current = true
    setState({ status: 'loading' })
    run().then(
      (value) => {
        if (current) setState({ status: 'loaded', value })
      },
      (error: unknown) => {
        if (current) setState({ status: 'failed', error })
      },
    )
    return () => {
      current = false
    }
  }, [run])
  return [state, useCallback(() => setAttempt((count) => count + 1), [])]
}
