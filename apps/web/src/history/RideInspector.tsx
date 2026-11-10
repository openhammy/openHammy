import { useMemo } from 'react'
import type { Rider } from '@openhammy/domain'
import { bins as chartBins, rideEnd } from '@openhammy/domain/rideChart'
import type { RideListItem } from '@openhammy/domain/rideRows'
import { decodeSamples } from '@openhammy/domain/rideSamples'
import { type Figure, dateLine, endingWord, figures, ftpLine, rideTitle } from '@openhammy/domain/rideWording'
import { useServices } from '../app-context'
import { FigureStrip } from '../library/WorkoutPreview'
import { navigate, ridePath } from '../router'
import { Inspector } from '../shell/Inspector'
import { describeHistoryError } from './errors'
import { Glyph } from './glyphs'
import { followInApp } from './links'
import { RideChart } from './RideChart'
import { useLoad } from './useLoad'

/** A figure in the strip: its value and unit, or a dash for one the ride doesn't have (its page says why). */
const shown = (label: string, figure: Figure, unit?: string): { label: string; value: string; unit?: string | undefined } =>
  figure.value === null ? { label, value: '–' } : { label, value: figure.value, unit }

/** Power against target for the ride, from its stored samples: the same chart its page draws, in the pane's width. */
function PowerPreview({ rider, ride }: { rider: Rider; ride: RideListItem }) {
  const { history } = useServices()
  const [state, retry] = useLoad(async () => {
    const detail = await history.loadRide(rider.id, ride.id)
    if (detail === null || detail.samplesPath === null || detail.samplesSha256 === null) return { detail, samples: [] }
    const bytes = await history.downloadSamples(detail.samplesPath)
    return { detail, samples: await decodeSamples(bytes, { sha256: detail.samplesSha256, count: detail.sampleCount }) }
  }, [history, rider.id, ride.id])
  const loaded = state.status === 'loaded' ? state.value : null
  const chart = useMemo(() => (loaded === null || loaded.detail === null ? null : chartBins(loaded.samples, rideEnd(loaded.samples, loaded.detail.events))), [loaded])
  return (
    <section className="preview-chart ride-preview-chart" aria-label="Power against target">
      {state.status === 'loading' && (
        <p className="muted small" role="status">
          Loading the ride&apos;s samples…
        </p>
      )}
      {state.status === 'failed' && (
        <p className="muted small" role="alert" data-testid="samples-failed">
          {describeHistoryError(state.error)}{' '}
          <button type="button" className="link-button" onClick={retry}>
            Try again
          </button>
        </p>
      )}
      {chart !== null && chart.length === 0 && (
        <p className="muted small" data-testid="ride-no-samples">
          No samples were recorded.
        </p>
      )}
      {chart !== null && chart.length > 0 && loaded?.detail != null && <RideChart bins={chart} spans={loaded.detail.intervals.spans} compact />}
    </section>
  )
}

/**
 * The ride whose row is picked in History, on a computer: when it was and how it ended, power against
 * target, and its figures from the stored summary. Its page (the zones, the intervals, Strava, Delete)
 * opens from here.
 */
export function RideInspector({ rider, ride, onClose }: { rider: Rider; ride: RideListItem; onClose: () => void }) {
  const tiles = figures(ride.summary)
  const path = ridePath(ride.id)
  return (
    <Inspector label="Ride" title={<span data-testid="inspector-ride-date">{dateLine(ride.startedAt)}</span>} onClose={onClose}>
      <div className="preview">
        <div className="preview-titles">
          <h3 className="preview-title">{rideTitle(ride)}</h3>
          <p className="preview-caption ride-ending">
            <span className={`ending ${ride.ending}`}>
              <Glyph name={ride.ending === 'completed' ? 'complete' : ride.ending === 'ended_early' ? 'stopped' : 'recovered'} size={16} />
              {endingWord(ride.ending)}
            </span>
            <span>· {ftpLine(ride.ftpWatts)}</span>
            {ride.source === 'simulated' && <span>· Simulated</span>}
          </p>
        </div>
        <PowerPreview rider={rider} ride={ride} />
        <FigureStrip label="Figures" figures={[shown('Time', tiles.time), shown('NP', tiles.normalizedPower, 'W'), shown('IF', tiles.intensityFactor)]} />
        <FigureStrip label="More figures" figures={[shown('TSS', tiles.trainingStress), shown('Avg HR', tiles.heartRate, 'bpm'), shown('Work', tiles.work, 'kJ')]} />
        <div className="pane-actions">
          <a className="btn btn-primary btn-small" href={path} onClick={(event) => followInApp(event, path, navigate)}>
            Open ride
          </a>
        </div>
      </div>
    </Inspector>
  )
}
