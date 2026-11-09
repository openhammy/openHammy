import { HOW_TO_UPDATE_URL, RELEASES_URL } from '@openhammy/domain'
import { describeSystemError } from '../system/errors'
import { useSystem } from '../system/useSystem'
import { rowTint } from '../ui/colors'
import { InsetSection, Row } from '../ui/controls/InsetList'
import { Switch } from '../ui/controls/Switch'
import { TileIcon } from '../ui/TileIcon'
import { formatMoment } from './BackupsSection'

const external = { target: '_blank', rel: 'noopener noreferrer' } as const

/**
 * Updates: whether a newer openHammy exists ("openHammy 1.3.0 is available. What's new · How to update") and
 * the switch for the once-a-day check. The server asks GitHub; this page never does.
 */
export function UpdatesSection() {
  const { state, change, error } = useSystem()
  const loaded = state.status === 'loaded' ? state.value : null
  const update = loaded?.update ?? null
  const shownProblem = error !== null ? describeSystemError(error) : state.status === 'failed' ? describeSystemError(state.error) : null

  return (
    <InsetSection
      header="Updates"
      footer={
        shownProblem === null ? undefined : (
          <span className="form-error" role="alert">
            {shownProblem}
          </span>
        )
      }
    >
      {update?.available === true && update.latestVersion !== null ? (
        <Row
          title={`openHammy ${update.latestVersion} is available.`}
          subtitle={
            <>
              <a href={update.releaseUrl ?? RELEASES_URL} {...external}>
                What’s new
              </a>
              {' · '}
              <a href={HOW_TO_UPDATE_URL} {...external}>
                How to update
              </a>
            </>
          }
          leading={<TileIcon glyph="bolt" color={rowTint.pro} />}
        />
      ) : (
        <Row
          title={loaded === null ? 'openHammy' : `openHammy ${loaded.version}`}
          subtitle={
            loaded === null
              ? undefined
              : !update?.enabled
                ? 'Update checks are off.'
                : update.checkedAt === null
                  ? 'Not checked yet.'
                  : `You have the newest version. Checked ${formatMoment(update.checkedAt)}.`
          }
          leading={<TileIcon glyph="check" color={rowTint.export} />}
        />
      )}
      <Row
        title="Check for updates"
        subtitle="Once a day your server asks GitHub for the newest version. Nothing about you or your rides is sent. This page never contacts GitHub itself."
        trailing={<Switch label="Check for updates" checked={update?.enabled ?? true} disabled={update === null} onChange={(on) => void change((system) => system.setUpdateCheck(on))} />}
      />
    </InsetSection>
  )
}
