import { useState } from 'react'
import { useServices } from '../app-context'
import type { Rider } from '@openhammy/domain'
import { defaultWeekCount, weeklyLoad } from '@openhammy/domain/weeklyLoad'
import { BackButton } from '../nav/NavContext'
import { SegmentedControl } from '../ui/controls/SegmentedControl'
import { useWide } from '../ui/useMediaQuery'
import { WeeklyTssCard } from './WeeklyTssCard'
import { describeHistoryError } from './errors'
import { useLoad } from './useLoad'

/** How many weeks the chart can show on a wide screen; the app's eight is the middle one. */
const weekCounts = [4, defaultWeekCount, 26] as const

/** "History › Training load": the weekly TSS chart that used to open History, on a page of its own. A wide screen chooses how many weeks it shows. */
export function TrainingLoadPage({ rider, now }: { rider: Rider; now?: Date }) {
  const { history } = useServices()
  const [mountedAt] = useState(() => now ?? new Date())
  const [state, retry] = useLoad(() => history.listRides(rider.id), [history, rider.id])
  const wide = useWide()
  const [weekCount, setWeekCount] = useState<number>(defaultWeekCount)
  return (
    <>
      <BackButton to="/history">History</BackButton>
      <header className="page-head history-bar">
        <h1 data-large-title="">Training load</h1>
        {wide && (
          <SegmentedControl
            label="Weeks in the chart"
            segments={weekCounts.map((count) => ({ value: String(count), label: `${count} weeks` }))}
            value={String(weekCount)}
            onChange={(value) => setWeekCount(Number(value))}
          />
        )}
      </header>
      {state.status === 'loading' && (
        <p className="muted" role="status">
          Loading rides…
        </p>
      )}
      {state.status === 'failed' && (
        <section className="card" aria-label="Rides couldn't be loaded">
          <p role="alert">
            <b>Rides couldn&apos;t be loaded</b> {describeHistoryError(state.error)}
          </p>
          <button type="button" className="btn btn-primary btn-small" onClick={retry}>
            Try again
          </button>
        </section>
      )}
      {state.status === 'loaded' && (
        <WeeklyTssCard
          weeks={weeklyLoad(
            state.value.rides.map((ride) => ({ startedAt: ride.startedAt, trainingStress: ride.summary.trainingStressScore })),
            mountedAt,
            wide ? weekCount : defaultWeekCount,
          )}
        />
      )}
    </>
  )
}
