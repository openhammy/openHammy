import { type ReactNode, useEffect, useId, useRef } from 'react'

/** A modal over the app: Escape and a click outside close it, and the first field or button takes focus. */
export function Dialog({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
}) {
  const titleId = useId()
  const box = useRef<HTMLDivElement>(null)
  const returnTo = useRef<Element | null>(null)

  useEffect(() => {
    returnTo.current = document.activeElement
    box.current?.querySelector<HTMLElement>('input, select, textarea, button:not([data-dismiss])')?.focus()
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (returnTo.current instanceof HTMLElement) returnTo.current.focus()
    }
    // The dialog is mounted for one purpose: a new onClose on every render must not steal focus back.
  }, [])

  return (
    <div className="scrim" onClick={onClose}>
      <div
        ref={box}
        className={wide ? 'dialog dialog-wide' : 'dialog'}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id={titleId}>{title}</h2>
        {children}
      </div>
    </div>
  )
}

/** "Delete this ride?"-style questions: a message, the action and Cancel. */
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  destructive = true,
  busy = false,
  error = null,
  onConfirm,
  onCancel,
}: {
  title: string
  message: string
  confirmLabel: string
  destructive?: boolean
  busy?: boolean
  error?: string | null
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <Dialog title={title} onClose={onCancel}>
      <p className="dialog-message">{message}</p>
      <p className="form-error" role="alert" hidden={error === null}>
        {error}
      </p>
      <div className="dialog-actions">
        <button type="button" className={destructive ? 'btn btn-danger' : 'btn btn-primary'} disabled={busy} onClick={onConfirm}>
          {busy ? 'One moment…' : confirmLabel}
        </button>
        <button type="button" className="btn btn-ghost btn-small" data-dismiss disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </Dialog>
  )
}
