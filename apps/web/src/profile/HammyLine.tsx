import { HAMMY_LINK_SETTINGS } from '@openhammy/domain'

/** The one line that points to the paid app. The address is HAMMY_LINK_SETTINGS in the domain package. */
export function HammyLine() {
  return (
    <p className="hammy-line footnote">
      Don’t want to self-host?{' '}
      <a href={HAMMY_LINK_SETTINGS} target="_blank" rel="noopener noreferrer">
        Hammy does it all for you
      </a>
    </p>
  )
}
