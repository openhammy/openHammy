import { type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import styles from './Menu.module.css'
import { useOverlay } from './overlay'

export interface MenuItem {
  readonly label: string
  readonly onSelect: () => void
  /** A choice among several (a filter): shown with a checkmark when on. */
  readonly checked?: boolean
  readonly destructive?: boolean
  readonly disabled?: boolean
}

/** Whether this browser has the Popover API (the menu then sits in the top layer and closes on a tap outside by itself). */
function hasPopover(): boolean {
  return typeof HTMLElement !== 'undefined' && typeof (HTMLElement.prototype as { showPopover?: unknown }).showPopover === 'function'
}

/** Escape closes the open menu before anything under it, through the same stack as the sheets. */
function OpenMenu({ onClose }: { onClose: () => void }) {
  useOverlay(onClose)
  return null
}

/**
 * A button that opens a short menu next to it: iOS's context-menu look, Material's menu on Android.
 * Built on the Popover API, so the menu sits above everything and a tap outside closes it; the arrow keys
 * move through the items and Escape closes it, giving focus back to the button.
 */
export function Menu({
  label,
  items,
  children,
  triggerClassName,
  triggerLabel,
  align = 'start',
}: {
  /** The menu's name, read out with it. */
  label: string
  items: readonly MenuItem[]
  /** What the button shows. */
  children: ReactNode
  triggerClassName?: string
  /** The button's accessible name, when what it shows isn't enough. */
  triggerLabel?: string
  align?: 'start' | 'end'
}) {
  const menuId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [popover] = useState(hasPopover)

  // The Popover API opens and closes it (the button's popovertarget, a tap outside); React follows.
  useEffect(() => {
    const element = menu.current
    if (element === null || !popover) return
    const onToggle = (event: Event): void => setOpen((event as ToggleEvent).newState === 'open')
    element.addEventListener('toggle', onToggle)
    return () => element.removeEventListener('toggle', onToggle)
  }, [popover])

  // Next to the button, inside the window; then the first item takes focus.
  useLayoutEffect(() => {
    const element = menu.current
    const button = trigger.current
    if (!open || element === null || button === null) return
    const anchor = button.getBoundingClientRect()
    const width = element.offsetWidth
    const height = element.offsetHeight
    const margin = 8
    let left = align === 'end' ? anchor.right - width : anchor.left
    left = Math.max(margin, Math.min(left, window.innerWidth - width - margin))
    let top = anchor.bottom + 6
    if (top + height > window.innerHeight - margin && anchor.top - height - 6 > margin) top = anchor.top - height - 6
    element.style.left = `${Math.round(left)}px`
    element.style.top = `${Math.round(top)}px`
    element.querySelector<HTMLElement>('[role^="menuitem"]:not(:disabled)')?.focus()
  }, [open, align])

  const close = (): void => {
    if (popover && menu.current?.matches(':popover-open') === true) menu.current.hidePopover()
    setOpen(false)
    trigger.current?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const all = [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])]
    if (all.length === 0) return
    const at = all.indexOf(document.activeElement as HTMLElement)
    let next: HTMLElement | undefined
    if (event.key === 'ArrowDown') next = all[(at + 1) % all.length]
    else if (event.key === 'ArrowUp') next = all[(at - 1 + all.length) % all.length]
    else if (event.key === 'Home') next = all[0]
    else if (event.key === 'End') next = all[all.length - 1]
    else if (event.key === 'Tab') close()
    if (next !== undefined) {
      event.preventDefault()
      next.focus()
    }
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={triggerClassName}
        aria-label={triggerLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        popoverTarget={popover ? menuId : undefined}
        onClick={popover ? undefined : () => setOpen((value) => !value)}
      >
        {children}
      </button>
      <div
        ref={menu}
        id={menuId}
        role="menu"
        aria-label={label}
        className={styles.menu}
        popover={popover ? 'auto' : undefined}
        hidden={popover ? undefined : !open}
        onKeyDown={onKeyDown}
      >
        {items.map((item) => (
          <button
            key={item.label}
            type="button"
            role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={item.checked}
            className={`${styles.item}${item.destructive === true ? ` ${styles.destructive}` : ''}`}
            disabled={item.disabled}
            tabIndex={-1}
            onClick={() => {
              close()
              item.onSelect()
            }}
          >
            <span className={styles.check} aria-hidden="true">
              {item.checked === true && (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12.5l4.5 4.5L19 7" />
                </svg>
              )}
            </span>
            {item.label}
          </button>
        ))}
      </div>
      {open && <OpenMenu onClose={close} />}
    </>
  )
}
