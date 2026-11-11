import type { ReactNode } from 'react'
import { Icon, type IconName } from '../ui/Icon'
import { type MenuItem, Menu } from '../ui/sheet/Menu'
import styles from './Toolbar.module.css'

/**
 * A screen's own buttons at the trailing end of the top bar on a phone, as a navigation bar's toolbar
 * items are on iOS (round glass buttons) and a top app bar's action icons are in Material 3. At regular
 * widths they sit where the screen puts them (beside its title), the button with its label.
 */
export function Toolbar({ children }: { children: ReactNode }) {
  return <div className={styles.toolbar}>{children}</div>
}

/** A toolbar button: a round icon on a phone, its label read out; a labelled button at regular widths. */
export function ToolbarButton({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return (
    <button type="button" className={`btn btn-primary btn-small ${styles.button}`} onClick={onClick}>
      <Icon name={icon} size={20} />
      <span className={styles.label}>{label}</span>
    </button>
  )
}

/** A toolbar button that says its word (Month, Week) where the others are round icons: a pill of glass on iOS, a text button in the top app bar on Android. At regular widths it looks as a `ToolbarButton` does. */
export function ToolbarTextButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className={`btn btn-soft btn-small ${styles.button} ${styles.text}`} onClick={onClick}>
      {label}
    </button>
  )
}

/**
 * The screen's one prominent action, its word in a filled pill beside the ⋯ (Ride on a workout's page), as the
 * navigation bar of a pushed page carries one. On a computer the screen draws its own button where it needs one.
 */
export function ToolbarProminent({ label, onClick, testId }: { label: string; onClick: () => void; testId?: string }) {
  return (
    <button type="button" className={`btn btn-primary btn-small ${styles.button} ${styles.prominent}`} onClick={onClick} data-testid={testId}>
      {label}
    </button>
  )
}

/** A toolbar button that opens a menu instead of doing one thing: the + of the Library. Looks as a `ToolbarButton` does. */
export function ToolbarButtonMenu({ icon, label, items }: { icon: IconName; label: string; items: readonly MenuItem[] }) {
  return (
    <Menu label={label} triggerLabel={label} triggerClassName={`btn btn-primary btn-small ${styles.button}`} items={items} align="end">
      <Icon name={icon} size={20} />
      <span className={styles.label}>{label}</span>
    </Menu>
  )
}

/** The ⋯ of a screen: a menu of what else can be done with what it shows. */
export function ToolbarMenu({ label, items }: { label: string; items: readonly MenuItem[] }) {
  return (
    <Menu label={label} triggerLabel={label} triggerClassName={`${styles.button} ${styles.more}`} items={items} align="end">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <circle cx="5" cy="12" r="1.9" />
        <circle cx="12" cy="12" r="1.9" />
        <circle cx="19" cy="12" r="1.9" />
      </svg>
    </Menu>
  )
}
