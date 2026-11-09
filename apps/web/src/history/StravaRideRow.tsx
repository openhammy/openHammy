import { useEffect, useState } from 'react'
import { VIEW_ON_STRAVA, type StravaUpload, stravaActivityLink, stravaUploadWords } from '@openhammy/domain'
import { useServices } from '../app-context'
import { profilePath } from '../profile/routes'
import { navigate } from '../router'
import { describeStravaError } from '../strava/errors'
import { rowTint } from '../ui/colors'
import { InsetSection, Row } from '../ui/controls/InsetList'
import { TileIcon } from '../ui/TileIcon'
import { useLoad } from './useLoad'

/** How often a ride that is on its way to Strava is asked about. */
const POLL_MS = 5000

/**
 * Where this ride stands with Strava, and the action that fits: Upload to Strava for a ride that was
 * never sent, the progress of one that is on its way, View on Strava (Strava's prescribed words, in
 * bold Strava orange) once it is there, Retry when Strava refused the file, and a way back to Connect
 * when Strava stopped accepting the rider. Nothing is shown for a rider who isn't using Strava.
 */
export function StravaRideRow({ profileId, rideId }: { profileId: string; rideId: string }) {
  const { strava } = useServices()
  const [state, , refresh] = useLoad(async () => {
    const [status, uploads] = await Promise.all([strava.status(profileId), strava.uploads(profileId)])
    return { status, upload: uploads.find((candidate) => candidate.rideId === rideId) ?? null }
  }, [strava, profileId, rideId])
  const [sent, setSent] = useState<StravaUpload | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loaded = state.status === 'loaded' ? state.value : null
  // What the rider's own tap returned stands in until the server's list has caught up with it.
  const upload = sent ?? loaded?.upload ?? null
  const pending = upload?.state === 'queued' || upload?.state === 'processing'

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
      setSent(await strava.uploadRide(profileId, rideId))
      refresh()
    } catch (failure) {
      setError(describeStravaError(failure))
    }
    setBusy(false)
  }

  const leading = <TileIcon glyph="link" color={rowTint.strava} />
  const reconnect = (
    <Row
      title="Reconnect Strava to upload"
      leading={leading}
      href={profilePath('strava')}
      onSelect={(event) => {
        event.preventDefault()
        navigate(profilePath('strava'))
      }}
    />
  )
  let row
  if (upload === null) {
    row = loaded.status.connected ? <Row title="Upload to Strava" leading={leading} onSelect={() => void send()} /> : reconnect
  } else if (upload.state === 'reconnect') {
    row = reconnect
  } else if (upload.state === 'uploaded') {
    row = (
      <Row
        title={stravaUploadWords(upload)}
        leading={leading}
        detail={
          <a className="strava-link" href={stravaActivityLink(upload.activityId)} target="_blank" rel="noopener noreferrer">
            {VIEW_ON_STRAVA}
          </a>
        }
      />
    )
  } else if (upload.state === 'failed') {
    row = <Row title={stravaUploadWords(upload)} detail="Retry" leading={leading} onSelect={() => void send()} {...(upload.detail === null ? {} : { subtitle: upload.detail })} />
  } else {
    row = <Row title="Uploading to Strava…" subtitle={stravaUploadWords(upload)} leading={leading} />
  }

  return (
    <InsetSection
      header="Strava"
      footer={
        error === null ? undefined : (
          <span className="form-error" role="alert">
            {error}
          </span>
        )
      }
    >
      {busy ? <Row title="Sending to Strava…" leading={leading} /> : row}
    </InsetSection>
  )
}
