import './history.css'
import { useMemo, useState } from 'react'
import { useServices } from '../app-context'
import { type Rider, freeRideId } from '@openhammy/domain'
import { zoneCount, zoneNames, zonePercentText } from '@openhammy/domain/powerZones'
import { type Bin, bins as chartBins, rideEnd, timeInZone, zoneShares } from '@openhammy/domain/rideChart'
import type { RideDetail, StepResult } from '@openhammy/domain/rideRows'
import { decodeSamples } from '@openhammy/domain/rideSamples'
import {
  type Figure,
  clock,
  dateLine,
  deletionMessage,
  endingWord,
  figures,
  ftpLine,
  ftpTestName,
  legendLine,
  percentText,
  powerText,
  rideTitle,
  stepTarget,
} from '@openhammy/domain/rideWording'
import { monthsShort } from '@openhammy/domain/shortDates'
import { usePage } from '../router'
import { RideChart } from './RideChart'
import type { FtpTestDecision } from './backend'
import { describeHistoryError } from './errors'
import { Glyph } from './glyphs'
import { BackButton } from '../nav/NavContext'
import { InsetSection, Row } from '../ui/controls/InsetList'
import { Alert } from '../ui/sheet/Alert'
import { IntervalsRideRow } from './IntervalsRideRow'
import { StravaRideRow } from './StravaRideRow'
import { useLoad } from './useLoad'

/**
 * One ride: when and what, its figures from the stored summary, power against target, time in each zone, the intervals, and Delete.
 * On a wide screen it is the pane beside History's list (`embedded`): no Back of its own, and a deleted ride is `onDeleted`'s to leave.
 */
export function RideDetailPage({ rider, rideId, embedded = false, onDeleted }: { rider: Rider; rideId: string; embedded?: boolean; onDeleted?: () => void }) {
  const { history } = useServices()
  const [state, retry] = useLoad(() => history.loadRide(rider.id, rideId), [history, rider.id, rideId])

  const back = embedded ? null : <BackButton to="/history">History</BackButton>

  if (state.status === 'loading') {
    return (
      <>
        {back}
        <p className="muted" role="status">
          Loading the ride…
        </p>
      </>
    )
  }
  if (state.status === 'failed') {
    return (
      <>
        {back}
        <section className="card" aria-label="The ride couldn't be loaded">
          <div className="empty-state" role="alert">
            <p>
              <b>The ride couldn&apos;t be loaded</b>
              {describeHistoryError(state.error)}
            </p>
            <button type="button" className="btn btn-primary btn-small" onClick={retry}>
              Try again
            </button>
          </div>
        </section>
      </>
    )
  }
  if (state.value === null) {
    return (
      <>
        {back}
        <section className="card" aria-label="This ride is gone" data-testid="ride-gone">
          <div className="empty-state tall">
            <p>
              <b>This ride is gone</b>
              It was deleted from History.
            </p>
          </div>
        </section>
      </>
    )
  }
  return <Ride ride={state.value} rider={rider} back={back} embedded={embedded} onDeleted={onDeleted} />
}

function Ride({ ride, rider, back, embedded, onDeleted }: { ride: RideDetail; rider: Rider; back: React.ReactNode; embedded: boolean; onDeleted?: (() => void) | undefined }) {
  const { go } = usePage()
  const { history } = useServices()
  const [confirming, setConfirming] = useState(false)
  const tiles = figures(ride.summary)
  // A free ride has no plan, so no intervals and no target to ride against.
  const freeRide = ride.workoutId === freeRideId

  return (
    <>
      {back}
      <header className="ride-head">
        <p className="sub" data-testid="ride-date">
          {dateLine(ride.startedAt)}
        </p>
        {embedded ? <h2 className="ride-title">{rideTitle(ride)}</h2> : <h1>{rideTitle(ride)}</h1>}
        <p className="ride-ending">
          <span className={`ending ${ride.ending}`}>
            <Glyph name={ride.ending === 'completed' ? 'complete' : ride.ending === 'ended_early' ? 'stopped' : 'recovered'} size={20} />
            <span data-testid="ride-ending">{endingWord(ride.ending)}</span>
          </span>
          <span className="muted" data-testid="ride-ftp">
            · {ftpLine(ride.ftpWatts)}
          </span>
          {ride.source === 'simulated' && <span className="badge">Simulated</span>}
        </p>
      </header>

      <FtpTestCard ride={ride} profileId={rider.id} />

      <section className="stat-grid" aria-label="Figures">
        <Tile label="Time" figure={tiles.time} id="time" />
        <Tile label="NP" unit="W" figure={tiles.normalizedPower} id="np" />
        <Tile label="IF" figure={tiles.intensityFactor} id="if" />
        <Tile label="TSS" figure={tiles.trainingStress} id="tss" />
        <Tile label="Avg HR" unit="bpm" figure={tiles.heartRate} id="hr" />
        <Tile label="Work" unit="kJ" figure={tiles.work} id="work" />
      </section>

      <RideSamples ride={ride} />

      {!freeRide && (
        <section aria-labelledby="intervals-title" className="intervals">
          <h2 id="intervals-title" className="section-title">
            Intervals
          </h2>
          <IntervalTable steps={ride.intervals.steps} />
        </section>
      )}

      <StravaRideRow profileId={rider.id} rideId={ride.id} />
      <IntervalsRideRow profileId={rider.id} rideId={ride.id} />

      <InsetSection>
        <Row title="Delete ride" destructive onSelect={() => setConfirming(true)} />
      </InsetSection>

      {confirming && (
        <DeleteDialog
          name={rideTitle(ride)}
          startedAt={ride.startedAt}
          onCancel={() => setConfirming(false)}
          onDelete={async () => {
            await history.deleteRide(rider.id, ride.id)
            if (onDeleted === undefined) go('/history')
            else onDeleted()
          }}
        />
      )}
    </>
  )
}

function Tile({ label, unit, figure, id }: { label: string; unit?: string; figure: Figure; id: string }) {
  return (
    <div className="tile" data-testid={`ride-${id}`}>
      <span className="tile-label">{label}</span>
      {figure.value === null ? (
        <>
          <b className="none">—</b>
          <small>{figure.note}</small>
        </>
      ) : (
        <b>
          {figure.value}
          {unit && <small> {unit}</small>}
        </b>
      )}
    </div>
  )
}

// MARK: Samples

/** The chart and the zones, from the ride's stored samples (downloaded, checked against the row's hash, decoded). */
function RideSamples({ ride }: { ride: RideDetail }) {
  const { history } = useServices()
  const [state, retry] = useLoad(async () => {
    if (ride.samplesPath === null || ride.samplesSha256 === null) return []
    const bytes = await history.downloadSamples(ride.samplesPath)
    return decodeSamples(bytes, { sha256: ride.samplesSha256, count: ride.sampleCount })
  }, [history, ride.id, ride.samplesPath, ride.samplesSha256])

  const samples = state.status === 'loaded' ? state.value : null
  const chart = useMemo<Bin[] | null>(() => (samples === null ? null : chartBins(samples, rideEnd(samples, ride.events))), [samples, ride.events])
  const zones = useMemo(() => (samples === null ? null : timeInZone(samples, ride.ftpWatts)), [samples, ride.ftpWatts])
  const spans = ride.intervals.spans
  const kinds = (['erg_released', 'sensor_dropout'] as const).filter((kind) => spans.some((span) => span.kind === kind))

  return (
    <>
      <section className="card" aria-labelledby="chart-title">
        <div className="card-head">
          <h2 id="chart-title">{ride.workoutId === freeRideId ? 'Power' : 'Power vs target'}</h2>
          <span className="muted small">20-s bins · 1 Hz stored</span>
        </div>
        {state.status === 'loading' && (
          <p className="muted" role="status">
            Loading the ride&apos;s samples…
          </p>
        )}
        {state.status === 'failed' && (
          <div className="empty-state" role="alert" data-testid="samples-failed">
            <p>{describeHistoryError(state.error)}</p>
            <button type="button" className="btn btn-primary btn-small" onClick={retry}>
              Try again
            </button>
          </div>
        )}
        {chart !== null && chart.length === 0 && (
          <p className="muted" data-testid="ride-no-samples">
            No samples were recorded.
          </p>
        )}
        {chart !== null && chart.length > 0 && <RideChart bins={chart} spans={spans} />}
        {kinds.length > 0 && (
          <ul className="span-legend">
            {kinds.map((kind) => (
              <li key={kind} className={kind}>
                <span aria-hidden="true" className="swatch" />
                {legendLine(kind, spans)}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card" aria-labelledby="zones-title" data-testid="ride-zones">
        <div className="card-head">
          <h2 id="zones-title">Time in zone</h2>
          <span className="muted small">% of recorded time</span>
        </div>
        {zones === null && state.status !== 'failed' && (
          <p className="muted" role="status">
            Loading…
          </p>
        )}
        {state.status === 'failed' && <p className="muted small">Time in zone needs the ride&apos;s samples.</p>}
        {zones !== null && <Zones zones={zones} />}
      </section>
    </>
  )
}

function Zones({ zones }: { zones: ReturnType<typeof timeInZone> }) {
  const shares = zoneShares(zones)
  if (shares === null) {
    return (
      <p className="muted small" data-testid="zones-unavailable">
        {zones.unavailable === 'noFTP'
          ? "This ride has no FTP, so its power can't be placed in zones."
          : 'No power was recorded, so there is no time in zone.'}
      </p>
    )
  }
  return (
    <ul className="zones">
      {Array.from({ length: zoneCount }, (_, index) => (
        <li key={index} data-testid={`zone-${index + 1}`}>
          <span className="zone-name">
            <span>
              <b>Z{index + 1}</b> · {zoneNames[index]}
            </span>
            <small>{zonePercentText(index + 1)} of FTP</small>
          </span>
          <span className="zone-bar" aria-hidden="true">
            <span style={{ width: `${shares[index]! * 100}%` }} />
          </span>
          <span className="zone-value">
            <b>{percentText(shares[index]!)}</b>
            <small>{clock(zones.seconds[index]!)}</small>
          </span>
        </li>
      ))}
    </ul>
  )
}

// MARK: Intervals

function IntervalTable({ steps }: { steps: readonly StepResult[] }) {
  if (steps.length === 0) {
    return (
      <div className="card" data-testid="no-intervals">
        <p className="muted">No intervals were recorded.</p>
      </div>
    )
  }
  const dash = <span className="none">—</span>
  return (
    <ol className="interval-list">
      {steps.map((step) => (
        <li key={`${step.index}-${step.startSeconds}`} data-testid={`interval-${step.index}`}>
          <div className="interval-head">
            <b>Interval {step.index + 1}</b>
            {step.status === 'skipped' && <span className="badge">Skipped</span>}
            {step.status === 'partial' && <span className="badge">Partial</span>}
            {step.extendedSeconds > 0 && <span className="badge">Extended +{clock(step.extendedSeconds)}</span>}
            <span className="muted interval-time">{clock(step.endSeconds - step.startSeconds)}</span>
          </div>
          <dl className="interval-figures">
            <div>
              <dt>Target</dt>
              <dd>{stepTarget(step) ?? dash}</dd>
            </div>
            <div>
              <dt>Avg</dt>
              <dd>{step.averagePower === null ? dash : powerText(step.averagePower)}</dd>
            </div>
            <div>
              <dt>NP</dt>
              <dd>{step.normalizedPower === null ? dash : powerText(step.normalizedPower)}</dd>
            </div>
            <div>
              <dt>In band</dt>
              <dd>{step.timeInBand === null ? dash : percentText(step.timeInBand)}</dd>
            </div>
            {step.releasedSeconds !== null && (
              <div>
                <dt>Released</dt>
                <dd>{clock(step.releasedSeconds)}</dd>
              </div>
            )}
          </dl>
        </li>
      ))}
    </ol>
  )
}

// MARK: FTP test

/** "30 Oct 2026". */
function abbreviatedDate(date: Date): string {
  return `${date.getDate()} ${monthsShort[date.getMonth()]} ${date.getFullYear()}`
}

/** What the rider decided about an FTP test's suggestion, as the app's card says it (`FTPTestResult.decided`). */
export function decisionWords(decision: FtpTestDecision): { title: string; note: string } {
  return decision.choice === 'accepted'
    ? {
        title: `FTP set to ${decision.watts} W from this ride`,
        note: `Added to your FTP history on ${abbreviatedDate(decision.decidedAt)}. Rides you saved earlier keep the FTP they were ridden with.`,
      }
    : { title: 'Dismissed · FTP unchanged', note: `The suggestion of ${decision.watts} W was not used.` }
}

function FtpTestCard({ ride, profileId }: { ride: RideDetail; profileId: string }) {
  const { history } = useServices()
  const test = ftpTestName(ride.workoutId)
  const [state] = useLoad(async () => (test === null ? null : history.ftpTestDecision(profileId, ride.id)), [history, profileId, ride.id, test])
  if (test === null || state.status !== 'loaded' || state.value === null) return null
  const words = decisionWords(state.value)
  return (
    <section className="card ftp-card" aria-label={`FTP test · ${test}`} data-testid="ftp-test-card">
      <p className="eyebrow">FTP test · {test}</p>
      <p className="ftp-title">
        <Glyph name={state.value.choice === 'accepted' ? 'complete' : 'stopped'} size={22} />
        <b data-testid="ftp-test-title">{words.title}</b>
      </p>
      <p className="muted small">{words.note}</p>
    </section>
  )
}

// MARK: Delete

function DeleteDialog({
  name,
  startedAt,
  onCancel,
  onDelete,
}: {
  name: string
  startedAt: Date
  onCancel: () => void
  onDelete: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function confirm(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await onDelete()
    } catch (failure) {
      setError(`The ride wasn't deleted: ${describeHistoryError(failure)}`)
      setBusy(false)
    }
  }

  return (
    <Alert
      title="Delete this ride?"
      confirmLabel="Delete Ride"
      busyLabel="Deleting…"
      busy={busy}
      destructive
      onConfirm={() => void confirm()}
      onCancel={() => {
        if (!busy) onCancel()
      }}
    >
      <p>{deletionMessage(name, startedAt)}</p>
      {error !== null && (
        <p className="auth-error" role="alert" data-testid="delete-error">
          {error}
        </p>
      )}
    </Alert>
  )
}
