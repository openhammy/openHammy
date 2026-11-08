import { type ReactNode, useId, useRef } from 'react'
import { commitHaptic } from '../../platform'
import styles from './Alert.module.css'
import { useModalDialog, useSheetHistory } from './overlay'

export interface AlertProps {
  title: string
  /** The message, and anything that goes with it (an error after a failed try). */
  children?: ReactNode
  confirmLabel: string
  cancelLabel?: string
  /** Shown on the confirm button while `busy`; the label stays as it is without one. */
  busyLabel?: string
  destructive?: boolean
  busy?: boolean
  /** `alertdialog` for a question that needs an answer; a few older questions are plain dialogs. */
  role?: 'alertdialog' | 'dialog'
  onConfirm: () => void
  onCancel: () => void
}

/**
 * A question that needs an answer before anything is lost: an iOS alert on Apple devices and the web, a
 * Material 3 dialog on Android. Escape, a tap outside, or Android's back answer "no"; the safe button has
 * focus when it opens; the confirm button is red for a destructive action.
 */
export function Alert({
  title,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  busyLabel,
  destructive = false,
  busy = false,
  role = 'alertdialog',
  onConfirm,
  onCancel,
}: AlertProps) {
  const titleId = useId()
  const messageId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const id = useModalDialog(dialog, panel, cancel, onCancel)
  // Two short labels side by side; longer ones one above the other, as iOS lays out an alert's buttons.
  const stacked = confirmLabel.length + cancelLabel.length > 20
  useSheetHistory(id, onCancel)

  return (
    <dialog
      ref={dialog}
      className={styles.root}
      role={role}
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={children === undefined ? undefined : messageId}
    >
      <div className={styles.scrim} aria-hidden="true" onClick={onCancel} />
      <div ref={panel} className={styles.panel} tabIndex={-1}>
        <h2 id={titleId} className={styles.title}>
          {title}
        </h2>
        {children !== undefined && (
          <div id={messageId} className={styles.message}>
            {children}
          </div>
        )}
        <div className={styles.actions} data-stacked={stacked ? '' : undefined}>
          <button ref={cancel} type="button" className={`${styles.button} ${styles.cancel}`} data-dismiss="" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`${styles.button} ${destructive ? styles.destructive : styles.confirm}`}
            onClick={() => {
              commitHaptic()
              onConfirm()
            }}
            disabled={busy}
          >
            {busy && busyLabel !== undefined ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  )
}
