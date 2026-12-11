import { useEffect, useState } from 'react'
import { type IntervalsUpload, VIEW_ON_INTERVALS, intervalsActivityLink, intervalsUploadWords } from '@openhammy/domain'
import { useServices } from '../app-context'
import { describeIntervalsError } from '../intervals/errors'
import { profilePath } from '../profile/routes'
import { navigate } from '../router'
import { rowTint } from '../ui/colors'
import { InsetSection, Row } from '../ui/controls/InsetList'
import { TileIcon } from '../ui/TileIcon'
import { useLoad } from './useLoad'

/** How often a ride that is on its way to intervals.icu is asked about. */
const POLL_MS = 5000

/**
 * Where this ride stands with intervals.icu, and the action that fits: Upload for a ride that was never
 * sent, the progress of one that is on its way, View on intervals.icu once it is there, Retry when
 * intervals.icu refused the file, and a way back to Connect when it stopped accepting the rider's key.
 * Nothing is shown for a rider who isn't using intervals.icu.
 */
export function IntervalsRideRow({ profileId, rideId }: { profileId: string; rideId: string }) {
  const { intervals } = useServices()
  const [state, , refresh] = useLoad(async () => {
    const [status, uploads] = await Promise.all([intervals.status(profileId), intervals.uploads(profileId)])
    return { status, upload: uploads.find((candidate) => candidate.rideId === rideId) ?? null }
  }, [intervals, profileId, rideId])
  const [sent, setSent] = useState<IntervalsUpload | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loaded = state.status === 'loaded' ? state.value : null
  // What the rider's own tap returned stands in until the server's list has caught up with it.
  const upload = sent ?? loaded?.upload ?? null
  const pending = upload?.state === 'queued'

  useEffect(() => setSent(null), [state])

  // While it is on its way, ask again; the timer goes with the page.
  useEffect(() => {
    if (!pending) return
    const timer = setInterval(refresh, POLL_MS)
    return () => clearInterval(timer)
  }, [pending, refresh])

  if (loaded === null || !(loaded.status.connected || loaded.status.reconnectNeeded)) return null

  async function send(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      setSent(await intervals.uploadRide(profileId, rideId))
      refresh()
    } catch (failure) {
      setError(describeIntervalsError(failure))
    }
    setBusy(false)
  }

  const leading = <TileIcon glyph="link" color={rowTint.intervals} />
  const reconnect = (
    <Row
      title="Reconnect intervals.icu to upload"
      leading={leading}
      href={profilePath('intervals')}
      onSelect={(event) => {
        event.preventDefault()
        navigate(profilePath('intervals'))
      }}
    />
  )
  let row
  if (upload === null) {
    row = loaded.status.connected ? <Row title="Upload to intervals.icu" leading={leading} onSelect={() => void send()} /> : reconnect
  } else if (upload.state === 'reconnect') {
    row = reconnect
  } else if (upload.state === 'uploaded') {
    row = (
      <Row
        title={intervalsUploadWords(upload)}
        leading={leading}
        // Under the title, not beside it: on a phone "View on intervals.icu" does not fit beside "On intervals.icu".
        subtitle={
          <a href={intervalsActivityLink(upload.activityId)} target="_blank" rel="noopener noreferrer">
            {VIEW_ON_INTERVALS}
          </a>
        }
      />
    )
  } else if (upload.state === 'failed') {
    row = <Row title={intervalsUploadWords(upload)} detail="Retry" leading={leading} onSelect={() => void send()} {...(upload.detail === null ? {} : { subtitle: upload.detail })} />
  } else {
    row = <Row title="Uploading to intervals.icu…" subtitle={intervalsUploadWords(upload)} leading={leading} />
  }

  return (
    <InsetSection
      header="intervals.icu"
      footer={
        error === null ? undefined : (
          <span className="form-error" role="alert">
            {error}
          </span>
        )
      }
    >
      {busy ? <Row title="Sending to intervals.icu…" leading={leading} /> : row}
    </InsetSection>
  )
}
