import { FROM_INTERVALS } from '@openhammy/domain'

/**
 * The small "AI" label on a workout or a plan entry that an AI app created through the AI connection, so the
 * rider can tell what came from the AI from what they made. Screen readers hear "made by an AI".
 */
export function AiBadge() {
  return (
    <span className="ai-badge" title="Made by an AI app">
      <span aria-hidden="true">AI</span>
      <span className="sr-only">made by an AI</span>
    </span>
  )
}

/** The small "intervals.icu" label on a plan entry read from the rider's intervals.icu calendar, which is edited there, not here. */
export function IntervalsBadge() {
  return (
    <span className="ai-badge" title="From your intervals.icu calendar">
      {FROM_INTERVALS}
    </span>
  )
}

/** The label of whoever made a plan entry, when it was not the rider. */
export function EntryBadge({ madeBy }: { madeBy: 'ai' | 'intervals' | undefined }) {
  if (madeBy === 'ai') return <AiBadge />
  return madeBy === 'intervals' ? <IntervalsBadge /> : null
}
