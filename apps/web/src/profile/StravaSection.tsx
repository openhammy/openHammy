import { rowTint } from '../ui/colors'
import { TileIcon } from '../ui/TileIcon'

/** Strava for the riding rider. It isn't set up in this version: connecting arrives with the server (Phase 4). */
export function StravaSection({ riderName }: { riderName: string }) {
  return (
    <section className="card" aria-labelledby="strava-title">
      <div className="card-title">
        <TileIcon glyph="link" color={rowTint.strava} />
        <h2 id="strava-title">Strava</h2>
      </div>
      <p className="value-line">
        <span>{riderName}’s rides</span>
        <b data-testid="strava-status">Not connected</b>
      </p>
      <p className="muted">Strava isn’t set up in this version yet.</p>
    </section>
  )
}
