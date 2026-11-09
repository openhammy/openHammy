import { type MouseEvent, type ReactNode, useId } from 'react'
import { commitHaptic } from '../../platform'
import styles from './InsetList.module.css'
import { useSwipeActions } from './useSwipeActions'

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
  /** A line under the title: words, or words with links in them. */
  subtitle?: ReactNode
  /** A value at the trailing edge, such as "250 W", or a state with its glyph. */
  detail?: ReactNode
  /** A tile or icon at the leading edge. */
  leading?: ReactNode
  /** A control at the trailing edge, such as a switch, in place of the detail and chevron. */
  trailing?: ReactNode
  /** A row that opens something: a link (with `href`) or a button, with a chevron. */
  href?: string
  onSelect?: (event: MouseEvent<HTMLElement>) => void
  /** Actions a swipe to the left shows (Move, Delete). They are buttons in the row too, for the keyboard and screen readers. */
  actions?: readonly SwipeAction[]
  /** A row that deletes or signs out: its title in the destructive colour. */
  destructive?: boolean
}

/** One row of an inset list. With `actions`, a swipe to the left shows them at the trailing edge, as in Mail. */
export function Row({ title, subtitle, detail, leading, trailing, href, onSelect, actions = [], destructive = false }: RowProps) {
  const { open, settle, tray, contentProps } = useSwipeActions(actions.length > 0)

  const chevron = (href !== undefined || onSelect !== undefined) && trailing === undefined && !destructive
  const body = (
    <>
      {leading !== undefined && <span className={styles.leading}>{leading}</span>}
      <span className={styles.text}>
        <span className={destructive ? `${styles.title} ${styles.titleDanger}` : styles.title}>{title}</span>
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
      <div className={styles.content} {...contentProps}>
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
