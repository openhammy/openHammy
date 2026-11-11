import { Icon } from './Icon'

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
