import { type PlanSyncSkip, dayHeading } from '@openhammy/domain'
import { useEffect, useState } from 'react'
import { useServices } from '../app-context'
import { usePulse } from '../sync/pulse'

/**
 * The planned workouts that did not cross between this Plan and the rider's intervals.icu calendar, with the
 * reason. Opening the Plan also asks the server to look at the calendar now. Nothing shows for a rider who
 * has not connected, or when everything crossed.
 */
export function PlanSyncNotes({ profileId, today }: { profileId: string; today: string }) {
  const { intervals } = useServices()
  const [skipped, setSkipped] = useState<readonly PlanSyncSkip[]>([])
  const [count, setCount] = useState(0)
  usePulse(() => setCount((value) => value + 1))

  useEffect(() => {
    void intervals.syncPlan(profileId).catch(() => undefined)
  }, [intervals, profileId])

  useEffect(() => {
    let current = true
    intervals.notSynced(profileId).then(
      (list) => {
        if (current) setSkipped(list)
      },
      () => undefined,
    )
    return () => {
      current = false
    }
  }, [intervals, profileId, count])

  if (skipped.length === 0) return null
  return (
    <details className="muted small" data-testid="plan-not-synced">
      <summary>{skipped.length === 1 ? '1 workout did not sync with intervals.icu' : `${skipped.length} workouts did not sync with intervals.icu`}</summary>
      <ul>
        {skipped.map((item) => (
          <li key={`${item.direction}-${item.day}-${item.name}`}>
            <b>{item.name}</b>, {dayHeading(item.day, item.day === today)} ({item.direction === 'in' ? 'on intervals.icu' : 'in openHammy'}): {item.reason.replace(/\.$/u, '')}.
          </li>
        ))}
      </ul>
    </details>
  )
}
