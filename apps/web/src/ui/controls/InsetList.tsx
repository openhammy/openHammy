import { type MouseEvent, type ReactNode, type TouchEvent, useId, useRef, useState } from 'react'
import { commitHaptic } from '../../platform'
import styles from './InsetList.module.css'
import { restsOpen, rowOffset } from './swipe'

/**
 * An inset grouped list, as in Settings on iOS: rows on a rounded card, separated by hairlines, with a
 * header above and a footnote below. On Android it is Material 3's list on a surface container.
 */
export function InsetSection({ header, footer, children }: { header?: string; footer?: ReactNode; children: ReactNode }) {
  const headerId = useId()
  return (
    <section className={styles.section} aria-labelledby={header === undefined ? undefined : headerId}>
      {header !== undefined && (
        <h3 id={headerId} className={styles.header}>
          {header}
        </h3>
      )}
      <ul className={styles.list} role="list">
        {children}
      </ul>
      {footer !== undefined && <p className={styles.footer}>{footer}</p>}
    </section>
  )
}

export interface SwipeAction {
  readonly label: string
  readonly destructive?: boolean
  readonly onSelect: () => void
}

export interface RowProps {
  title: string
  subtitle?: string
  /** A value at the trailing edge, such as "250 W". */
  detail?: string
  /** A tile or icon at the leading edge. */
  leading?: ReactNode
  /** A control at the trailing edge, such as a switch, in place of the detail and chevron. */
  trailing?: ReactNode
  /** A row that opens something: a link (with `href`) or a button, with a chevron. */
  href?: string
  onSelect?: (event: MouseEvent<HTMLElement>) => void
  /** Actions a swipe to the left shows (Move, Delete). They are buttons in the row too, for the keyboard and screen readers. */
  actions?: readonly SwipeAction[]
}

/** One row of an inset list. With `actions`, a swipe to the left shows them at the trailing edge, as in Mail. */
export function Row({ title, subtitle, detail, leading, trailing, href, onSelect, actions = [] }: RowProps) {
  const content = useRef<HTMLDivElement>(null)
  const tray = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const drag = useRef<{ x: number; y: number; lastX: number; lastTime: number; velocity: number; horizontal: boolean | null } | null>(null)

  const width = (): number => tray.current?.offsetWidth ?? 0
  const place = (offset: number, animate: boolean): void => {
    const element = content.current
    if (element === null) return
    element.style.transition = animate ? 'transform 0.25s cubic-bezier(0.2, 0.9, 0.3, 1)' : 'none'
    element.style.transform = offset === 0 ? '' : `translateX(${offset}px)`
  }
  const settle = (next: boolean): void => {
    setOpen(next)
    place(next ? -width() : 0, true)
  }

  const onTouchStart = (event: TouchEvent<HTMLDivElement>): void => {
    const touch = event.touches[0]
    if (actions.length === 0 || touch === undefined) return
    drag.current = { x: touch.clientX, y: touch.clientY, lastX: touch.clientX, lastTime: event.timeStamp, velocity: 0, horizontal: null }
  }
  const onTouchMove = (event: TouchEvent<HTMLDivElement>): void => {
    const state = drag.current
    const touch = event.touches[0]
    if (state === null || touch === undefined) return
    const dx = touch.clientX - state.x
    const dy = touch.clientY - state.y
    if (state.horizontal === null) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return
      state.horizontal = Math.abs(dx) > Math.abs(dy)
    }
    if (!state.horizontal) return
    const elapsed = event.timeStamp - state.lastTime
    if (elapsed > 0) state.velocity = (touch.clientX - state.lastX) / elapsed
    state.lastX = touch.clientX
    state.lastTime = event.timeStamp
    place(rowOffset(dx, open, width()), false)
  }
  const onTouchEnd = (): void => {
    const state = drag.current
    drag.current = null
    if (state === null || state.horizontal !== true) return
    settle(restsOpen(rowOffset(state.lastX - state.x, open, width()), state.velocity, width()))
  }

  const chevron = (href !== undefined || onSelect !== undefined) && trailing === undefined
  const body = (
    <>
      {leading !== undefined && <span className={styles.leading}>{leading}</span>}
      <span className={styles.text}>
        <span className={styles.title}>{title}</span>
        {subtitle !== undefined && <span className={styles.subtitle}>{subtitle}</span>}
      </span>
      {detail !== undefined && <span className={styles.detail}>{detail}</span>}
      {chevron && (
        <svg className={styles.chevron} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 5l7 7-7 7" />
        </svg>
      )}
    </>
  )

  return (
    <li className={styles.row} data-open={open ? '' : undefined}>
      {actions.length > 0 && (
        <div ref={tray} className={styles.actions}>
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              className={`${styles.action}${action.destructive === true ? ` ${styles.destructive}` : ''}`}
              tabIndex={open ? 0 : -1}
              aria-label={`${action.label}: ${title}`}
              onClick={() => {
                if (action.destructive === true) commitHaptic()
                settle(false)
                action.onSelect()
              }}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
      <div
        ref={content}
        className={styles.content}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        onClickCapture={(event) => {
          // A tap on a row with its actions showing closes them, as in Mail, instead of opening the row.
          if (!open || (event.target as HTMLElement).closest('[aria-expanded]') !== null) return
          event.preventDefault()
          event.stopPropagation()
          settle(false)
        }}
      >
        {href !== undefined ? (
          <a className={styles.main} href={href} onClick={onSelect}>
            {body}
          </a>
        ) : onSelect !== undefined ? (
          <button type="button" className={styles.main} onClick={onSelect}>
            {body}
          </button>
        ) : (
          <div className={styles.main}>
            {body}
            {trailing}
          </div>
        )}
        {actions.length > 0 && (
          // The same actions without a swipe: for the keyboard, a screen reader, or a mouse.
          <button type="button" className={styles.more} aria-expanded={open} aria-label={`Actions for ${title}`} onClick={() => settle(!open)}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="5" cy="12" r="1.8" />
              <circle cx="12" cy="12" r="1.8" />
              <circle cx="19" cy="12" r="1.8" />
            </svg>
          </button>
        )}
      </div>
    </li>
  )
}
