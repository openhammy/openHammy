import type { StravaAppStatus, StravaStatus, StravaUpload } from '@openhammy/domain'
import { useCallback, useEffect, useState } from 'react'
import { useServices } from '../app-context'
import { usePulse } from '../sync/pulse'

export interface StravaSnapshot {
  readonly app: StravaAppStatus
  readonly status: StravaStatus
  readonly uploads: readonly StravaUpload[]
}

export type StravaState = { readonly status: 'loading' } | { readonly status: 'failed'; readonly error: unknown } | { readonly status: 'loaded'; readonly value: StravaSnapshot }

/**
 * The household's Strava app and this rider's standing and uploads, loaded from the server. It loads
 * again when the window comes back to the front and on the sync pulse, and `reload` loads on demand
 * (after a connect, a disconnect or a save). An answer that arrives after the rider changed is dropped.
 */
export function useStravaState(profileId: string): { state: StravaState; reload: () => void } {
  const { strava } = useServices()
  const [state, setState] = useState<StravaState>({ status: 'loading' })
  const [count, setCount] = useState(0)
  const reload = useCallback(() => setCount((value) => value + 1), [])

  useEffect(() => {
    let current = true
    // Keep what is shown while it loads again; start over only for another rider.
    Promise.all([strava.app(), strava.status(profileId), strava.uploads(profileId)]).then(
      ([app, status, uploads]) => {
        if (current) setState({ status: 'loaded', value: { app, status, uploads } })
      },
      (error: unknown) => {
        if (current) setState((previous) => (previous.status === 'loaded' ? previous : { status: 'failed', error }))
      },
    )
    return () => {
      current = false
    }
  }, [strava, profileId, count])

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
