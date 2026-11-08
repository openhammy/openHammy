import { useState } from 'react'
import { useNotice } from './PlanProvider'

/** The Undo bar floating over the page for a few seconds after a delete or after workouts were added from a collection. */
export function NoticeBar() {
  const { notice, dismissNotice } = useNotice()
  const [busy, setBusy] = useState(false)
  if (notice === null) return null
  return (
    <div className="undo-bar" role="status" data-testid="undo-bar">
      <span>{notice.message}</span>
      <button
        type="button"
        className="link-button"
        disabled={busy}
        onClick={() => {
          setBusy(true)
          void notice.undo().finally(() => {
            setBusy(false)
            dismissNotice()
          })
        }}
      >
        Undo
      </button>
      <button type="button" className="icon-button" aria-label="Dismiss" onClick={dismissNotice}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  )
}
