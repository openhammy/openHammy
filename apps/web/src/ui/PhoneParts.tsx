import type { ReactNode } from 'react'
import { followInApp } from '../history/links'
import { navigate } from '../router'
import { Icon, type IconName } from './Icon'

/** The chevron at the end of a row that opens something: pointing right, in the tertiary colour (styles/phone.css). */
export function Chev() {
  return (
    <span className="ph-chev" aria-hidden="true">
      <Icon name="back" size={18} />
    </span>
  )
}

/** The ⋯ glyph of a menu button. */
export function MoreGlyph({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.9" />
      <circle cx="12" cy="12" r="1.9" />
      <circle cx="19" cy="12" r="1.9" />
    </svg>
  )
}

/**
 * A screen with nothing on it yet, on a phone: one centred message (never a card inside a card) with the one
 * thing to do next as a button that goes to `href`.
 */
export function PhoneEmpty({ icon, title, children, action, href, testId }: { icon: IconName; title: string; children: ReactNode; action: string; href: string; testId?: string }) {
  return (
    <section className="ph-empty-state" aria-label={title} data-testid={testId}>
      <span className="ph-empty-icon" aria-hidden="true">
        <Icon name={icon} size={28} />
      </span>
      <p>
        <b>{title}</b>
        <span>{children}</span>
      </p>
      <a className="ph-pill primary" href={href} onClick={(event) => followInApp(event, href, navigate)}>
        {action}
      </a>
    </section>
  )
}
