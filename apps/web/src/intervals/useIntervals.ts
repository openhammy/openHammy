import type { IntervalsStatus, IntervalsUpload } from '@openhammy/domain'
import { useCallback, useEffect, useState } from 'react'
import { useServices } from '../app-context'
import { usePulse } from '../sync/pulse'

export interface IntervalsSnapshot {
  readonly status: IntervalsStatus
  readonly uploads: readonly IntervalsUpload[]
}

export type IntervalsState = { readonly status: 'loading' } | { readonly status: 'failed'; readonly error: unknown } | { readonly status: 'loaded'; readonly value: IntervalsSnapshot }

/**
 * This rider's intervals.icu standing and uploads, loaded from the server. It loads again when the window
 * comes back to the front and on the sync pulse, and `reload` loads on demand (after a connect or a
 * disconnect). An answer that arrives after the rider changed is dropped.
 */
export function useIntervalsState(profileId: string): { state: IntervalsState; reload: () => void } {
  const { intervals } = useServices()
  const [state, setState] = useState<IntervalsState>({ status: 'loading' })
  const [count, setCount] = useState(0)
  const reload = useCallback(() => setCount((value) => value + 1), [])

  useEffect(() => {
    let current = true
    // Keep what is shown while it loads again; start over only for another rider.
    Promise.all([intervals.status(profileId), intervals.uploads(profileId)]).then(
      ([status, uploads]) => {
        if (current) setState({ status: 'loaded', value: { status, uploads } })
      },
      (error: unknown) => {
        if (current) setState((previous) => (previous.status === 'loaded' ? previous : { status: 'failed', error }))
      },
    )
    return () => {
      current = false
    }
  }, [intervals, profileId, count])

  useEffect(() => {
    setState({ status: 'loading' })
  }, [profileId])

  useEffect(() => {
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [reload])
  usePulse(reload)
  return { state, reload }
}
