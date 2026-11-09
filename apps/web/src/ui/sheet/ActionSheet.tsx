import { useId, useRef } from 'react'
import { commitHaptic } from '../../platform'
import styles from './ActionSheet.module.css'
import { useModalDialog, useSheetHistory } from './overlay'

export interface SheetAction {
  readonly label: string
  readonly destructive?: boolean
  readonly disabled?: boolean
  /** The choice that holds now (the rider riding): marked with a check, and read out as current. */
  readonly current?: boolean
  readonly onSelect: () => void
}

/**
 * A short list of things to do, one of them maybe destructive: iOS's action sheet from the bottom of a
 * phone, with Cancel on its own; a list in Material's bottom sheet on Android; a small card in the middle
 * of the window at regular widths. Escape, a tap outside and Android's back cancel.
 */
export function ActionSheet({
  title,
  message,
  actions,
  cancelLabel = 'Cancel',
  onCancel,
}: {
  title: string
  message?: string
  actions: readonly SheetAction[]
  cancelLabel?: string
  onCancel: () => void
}) {
  const titleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useModalDialog(dialog, panel, 'first', onCancel)
  useSheetHistory(id, onCancel)

  return (
    <dialog ref={dialog} className={styles.root} aria-modal="true" aria-labelledby={titleId}>
      <div className={styles.scrim} aria-hidden="true" onClick={onCancel} />
      <div ref={panel} className={styles.panel} tabIndex={-1}>
        <div className={styles.group}>
          <div className={styles.header}>
            <h2 id={titleId} className={styles.title}>
              {title}
            </h2>
            {message !== undefined && <p className={styles.message}>{message}</p>}
          </div>
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              className={`${styles.action}${action.destructive === true ? ` ${styles.destructive}` : ''}`}
              disabled={action.disabled}
              aria-current={action.current === true ? 'true' : undefined}
              onClick={() => {
                if (action.destructive === true) commitHaptic()
                action.onSelect()
              }}
            >
              {action.label}
              {action.current === true && (
                <svg className={styles.check} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              )}
            </button>
          ))}
        </div>
        <div className={styles.group}>
          <button type="button" className={`${styles.action} ${styles.cancel}`} onClick={onCancel}>
            {cancelLabel}
          </button>
        </div>
      </div>
    </dialog>
  )
}
