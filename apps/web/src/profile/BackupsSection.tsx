import { HOW_TO_RESTORE_URL } from '@openhammy/domain'
import { useState } from 'react'
import { useServices } from '../app-context'
import { describeSystemError } from '../system/errors'
import { useSystem } from '../system/useSystem'
import { rowTint } from '../ui/colors'
import { InsetSection, Row } from '../ui/controls/InsetList'
import { Switch } from '../ui/controls/Switch'
import { TileIcon } from '../ui/TileIcon'

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** A moment from the server as the browser's locale writes it. */
export function formatMoment(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : when.format(date)
}

/**
 * Backups: "Keep a nightly copy" (off until the household turns it on), the state of the last copy, and
 * "Download everything", the zip of rides, workouts, plan and rider details.
 */
export function BackupsSection() {
  const { profile } = useServices()
  const { state, change, error } = useSystem()
  const [downloading, setDownloading] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const loaded = state.status === 'loaded' ? state.value.backups : null

  async function download(): Promise<void> {
    setNotice(null)
    setProblem(null)
    setDownloading(true)
    try {
      const file = await profile.system.downloadEverything()
      profile.download(file.bytes, file.filename, 'application/zip')
      setNotice(`Saved ${file.filename} to your downloads.`)
    } catch (failure) {
      setProblem(describeSystemError(failure))
    }
    setDownloading(false)
  }

  const shownProblem = problem ?? (error !== null ? describeSystemError(error) : state.status === 'failed' ? describeSystemError(state.error) : null)

  return (
    <InsetSection
      header="Backups"
      footer={
        <>
          {shownProblem !== null && (
            <span className="form-error" role="alert">
              {shownProblem}{' '}
            </span>
          )}
          {notice !== null && (
            <span className="form-notice" role="status">
              {notice}{' '}
            </span>
          )}
          <a href={HOW_TO_RESTORE_URL} target="_blank" rel="noopener noreferrer">
            How to restore a backup
          </a>
        </>
      }
    >
      <Row
        title="Keep a nightly copy"
        subtitle="Off until you turn it on. A copy of everything is made at 3:00 a.m., server time, and the newest 14 are kept in the backups folder of your data folder."
        leading={<TileIcon glyph="shield" color={rowTint.privacy} />}
        trailing={<Switch label="Keep a nightly copy" checked={loaded?.enabled ?? false} disabled={loaded === null} onChange={(on) => void change((system) => system.setNightlyBackups(on))} />}
      />
      {loaded?.enabled === true && (
        <Row
          title="Last copy"
          subtitle={loaded.failed ? 'The last try failed. The server tries again within the hour; its log says why.' : undefined}
          detail={<span data-testid="last-backup">{loaded.lastAt === null ? 'None yet' : formatMoment(loaded.lastAt)}</span>}
        />
      )}
      <Row
        title="Download everything"
        subtitle="Your rides as FIT files, your workouts, plan and rider details, in one zip."
        leading={<TileIcon glyph="download" color={rowTint.export} />}
        trailing={
          <button type="button" className="btn btn-soft btn-small" disabled={downloading} onClick={() => void download()}>
            {downloading ? 'Preparing…' : 'Download'}
          </button>
        }
      />
    </InsetSection>
  )
}
