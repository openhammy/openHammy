import { Menu } from '../sheet/Menu'
import styles from './FilterMenu.module.css'

export interface FilterOption<T extends string> {
  readonly value: T
  readonly label: string
}

/**
 * One filter as a menu, as Hammy's Library has Focus, Duration and TSS: a capsule showing the filter's
 * name, or the chosen value once one is chosen (then tinted), that opens the choices with a check on the
 * current one. The first option is "no filter".
 */
export function FilterMenu<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: readonly FilterOption<T>[]
  value: T
  onChange: (value: T) => void
}) {
  const chosen = options.find((option) => option.value === value)
  const filtering = chosen !== undefined && chosen !== options[0]
  return (
    <Menu
      label={label}
      triggerClassName={`${styles.trigger}${filtering ? ` ${styles.active}` : ''}`}
      triggerLabel={`${label}: ${chosen?.label ?? ''}`}
      items={options.map((option) => ({ label: option.label, checked: option.value === value, onSelect: () => onChange(option.value) }))}
    >
      <span className={styles.text}>{filtering ? chosen.label : label}</span>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M6 9l6 6 6-6" />
      </svg>
    </Menu>
  )
}
