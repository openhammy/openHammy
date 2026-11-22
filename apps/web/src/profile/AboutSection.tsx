import { useEffect, useId, useState } from 'react'
import { RELEASES_URL } from '@openhammy/domain'
import { navigate, usePathname } from '../router'
import { useSystem } from '../system/useSystem'
import { rowTint } from '../ui/colors'
import { InsetSection, Row } from '../ui/controls/InsetList'
import { TileIcon } from '../ui/TileIcon'
import { licencesShownAt } from './routes'

const external = { target: '_blank', rel: 'noopener noreferrer' } as const

const REPOSITORY_URL = 'https://github.com/openhammy/openHammy'
const LICENCE_URL = `${REPOSITORY_URL}/blob/main/LICENSE`
const TRADEMARK_URL = `${REPOSITORY_URL}/blob/main/TRADEMARK.md`
const ISSUES_URL = `${REPOSITORY_URL}/issues`

/** One library in the Licences list: its name and version, then its licence and the text its authors wrote. */
export interface LicenceEntry {
  readonly name: string
  readonly version: string
  readonly license: string
  readonly source: string | null
  readonly text: string
}

export interface Licences {
  readonly intro: string
  readonly entries: readonly LicenceEntry[]
}

/** The list, fetched when it is shown: it is plain text that ships with the app, so it reads offline once seen. */
function useLicences(): Licences | null {
  const [licences, setLicences] = useState<Licences | null>(null)
  useEffect(() => {
    let current = true
    void import('./licences.json').then((module) => {
      if (current) setLicences(module.default as Licences)
    })
    return () => {
      current = false
    }
  }, [])
  return licences
}

/** The open-source libraries openHammy is built with, each with its licence text. */
export function LicencesList({ licences }: { licences: Licences }) {
  return (
    <div className="licences" data-testid="licences">
      <p className="muted">{licences.intro}</p>
      <ul>
        {licences.entries.map((entry) => (
          <li key={entry.name}>
            <details>
              <summary>
                <b>{entry.name}</b> <span className="muted">{entry.version} · {entry.license}</span>
              </summary>
              {entry.source !== null && (
                <p className="muted small">
                  <a href={entry.source} {...external}>
                    {entry.source}
                  </a>
                </p>
              )}
              <pre>{entry.text}</pre>
            </details>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Licences: the open-source libraries openHammy is built with, loaded when it is shown. */
export function LicencesSection() {
  const titleId = useId()
  const licences = useLicences()
  return (
    <section aria-labelledby={titleId}>
      <h2 id={titleId}>Licences</h2>
      {licences === null ? (
        <p className="muted" role="status">
          Loading the licences…
        </p>
      ) : (
        <LicencesList licences={licences} />
      )}
    </section>
  )
}

/**
 * About openHammy: the version it is running, then Legal and support (the licence, the source, where to
 * report a problem and the licences of the libraries it is built with). Read-only: what to change about the
 * app's updates is on Updates.
 *
 * Licences opens `licencesHref`. On a phone that is a screen of its own; at regular widths, given `closeHref`,
 * the list shows under the section while the address names it, and the row closes it again.
 */
export function AboutSection({ licencesHref, closeHref }: { licencesHref: string; closeHref?: string }) {
  const { state } = useSystem()
  const version = state.status === 'loaded' ? state.value.version : null
  const shown = closeHref !== undefined && licencesShownAt(usePathname())
  const licencesTarget = shown ? closeHref : licencesHref
  return (
    <>
      <InsetSection header="About openHammy">
        <Row title="Version" detail={<span data-testid="about-version">{version ?? '…'}</span>} leading={<TileIcon glyph="check" color={rowTint.export} />} />
        <Row title="Release notes" subtitle={<a href={RELEASES_URL} {...external}>What changed in each version</a>} leading={<TileIcon glyph="star" color={rowTint.pro} />} />
      </InsetSection>
      <InsetSection header="Legal and support" footer="openHammy is free software. The Hammy name and artwork are not part of that licence: see Trademark.">
        <Row title="Licence" subtitle={<a href={LICENCE_URL} {...external}>GNU Affero General Public License, v3 or later</a>} leading={<TileIcon glyph="shield" color={rowTint.privacy} />} />
        <Row title="Source code" subtitle={<a href={REPOSITORY_URL} {...external}>github.com/openhammy/openHammy</a>} leading={<TileIcon glyph="link" color={rowTint.strava} />} />
        <Row title="Support" subtitle={<a href={ISSUES_URL} {...external}>Report a problem or ask for help</a>} leading={<TileIcon glyph="mail" color={rowTint.riders} />} />
        <Row title="Trademark" subtitle={<a href={TRADEMARK_URL} {...external}>The name and artwork</a>} leading={<TileIcon glyph="person" color={rowTint.account} />} />
        <Row
          title="Licences"
          detail={shown ? 'Hide' : undefined}
          subtitle="The open-source libraries openHammy is built with"
          leading={<TileIcon glyph="download" color={rowTint.units} />}
          href={licencesTarget}
          onSelect={(event) => {
            event.preventDefault()
            navigate(licencesTarget)
          }}
        />
      </InsetSection>
      {shown && <LicencesSection />}
    </>
  )
}
