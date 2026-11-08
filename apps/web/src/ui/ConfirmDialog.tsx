import { type ReactNode, useEffect, useId, useRef } from 'react'
import { commitHaptic } from '../platform'

/**
 * A question that needs an answer before anything is lost. Escape or a tap outside answers "no";
 * the safe button has focus when it opens. The confirm button is red for a destructive action.
 */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  title: string
  children?: ReactNode
  confirmLabel: string
  cancelLabel?: string
  destructive?: boolean
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const titleId = useId()
  const cancel = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    cancel.current?.focus()
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      // Only the dialog on top answers.
      event.stopPropagation()
      onCancel()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onCancel])

  return (
    <div className="scrim confirm-scrim" onClick={onCancel}>
      <div
        className="dialog confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id={titleId}>{title}</h2>
        {children !== undefined && <div className="confirm-body">{children}</div>}
        <div className="confirm-actions">
          <button ref={cancel} type="button" className="btn btn-soft btn-small" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn btn-small ${destructive ? 'btn-danger' : 'btn-primary'}`}
            onClick={() => {
              commitHaptic()
              onConfirm()
            }}
            disabled={busy}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
