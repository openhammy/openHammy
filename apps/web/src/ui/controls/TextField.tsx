import { type InputHTMLAttributes, useId } from 'react'
import styles from './TextField.module.css'

/**
 * A labelled text field: iOS's filled field with its label above; Material 3's outlined field on
 * Android, its label in the outline. A problem with what was typed shows under it and is tied to the
 * field (aria-describedby, aria-invalid). At least 16 px on a touch screen, so iOS doesn't zoom in.
 */
export function TextField({
  label,
  problem,
  hint,
  id,
  ...input
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> & {
  label: string
  problem?: string | undefined
  hint?: string
  id?: string
}) {
  const own = useId()
  const fieldId = id ?? own
  const noteId = `${fieldId}-note`
  const note = problem ?? hint
  return (
    <div className={styles.field} data-problem={problem === undefined ? undefined : ''}>
      <label className={styles.label} htmlFor={fieldId}>
        {label}
      </label>
      <input
        id={fieldId}
        className={styles.input}
        aria-invalid={problem === undefined ? undefined : true}
        aria-describedby={note === undefined ? undefined : noteId}
        {...input}
      />
      {note !== undefined && (
        <small id={noteId} className={problem === undefined ? styles.hint : styles.problem}>
          {note}
        </small>
      )}
    </div>
  )
}
