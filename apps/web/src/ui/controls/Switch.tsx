import styles from './Switch.module.css'

/**
 * An on/off switch: iOS's green toggle, Material 3's switch on Android (a track in the primary colour, a
 * handle that grows when on). A `role="switch"` button, named by the label `id` is given to.
 */
export function Switch({
  id,
  checked,
  onChange,
  disabled = false,
  label,
}: {
  id?: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  /** The switch's name when no `<label htmlFor>` names it. */
  label?: string
}) {
  return (
    <button id={id} type="button" role="switch" aria-checked={checked} aria-label={label} className={styles.switch} disabled={disabled} onClick={() => onChange(!checked)}>
      <span className={styles.handle} aria-hidden="true" />
    </button>
  )
}
