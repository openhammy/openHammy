import { useMemo, useRef, useState } from 'react'
import { type LibraryWorkout, profileOf } from '@openhammy/domain'
import { zoneCount, zoneNames, zonePercentText } from '@openhammy/domain/powerZones'
import { zoneShares } from '@openhammy/domain/rideChart'
import { clock, percentText, roundedWhole } from '@openhammy/domain/rideWording'
import { FitFailure, encodeFitActivity, fitBlocker, fitFailureText, fitFileName } from '@openhammy/ride/fit'
import { evaluateFtpTest } from '@openhammy/ride/ftpTest'
import { rideRecord } from '@openhammy/ride/journal'
import {
  type Figure,
  RideCompletion,
  RideIntervalResults,
  RideSummaryMetrics,
  type StepResult,
  endingOf,
  figureValue,
  rideTimeInZone,
  spanDuration,
  stepDuration,
  unavailableText,
} from '@openhammy/ride/summary'
import { downloadBlob } from '../profile/accountExport'
import { Button } from '../ui/controls/Button'
import { useModalDialog, useSheetHistory } from '../ui/sheet/overlay'
import { FtpTestCard, useAwaitsDecision } from './FtpTestCard'
import { RideIcon } from './glyphs'
import type { CompletedRide, RideHost } from './rideHost'
import styles from './completion.module.css'

/** "Mon 12 Oct, 18:04". */
function startedLine(startedAt: Date): string {
  return startedAt.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

function planOf(workout: LibraryWorkout): ReturnType<typeof profileOf> | undefined {
  try {
    return profileOf(workout)
  } catch {
    return undefined
  }
}

/** A figure's value and unit, or why there is none. */
function tile(figure: Figure | number | undefined, format: (value: number) => string, none: string): { value: string | null; note: string | null } {
  if (typeof figure === 'number') return { value: format(figure), note: null }
  if (figure === undefined) return { value: null, note: none }
  const value = figureValue(figure)
  return value === undefined ? { value: null, note: 'unavailable' in figure ? unavailableText(figure.unavailable) : none } : { value: format(value), note: null }
}

/**
 * The ride, after it: how much of the workout was ridden as a ring, the figures worked out from what was
 * recorded (and left out, with the reason, where they can't be), power against target, time in each zone
 * and each interval's result. The FIT file of the ride downloads from here. Nothing is filled in: a stretch
 * without power is a gap. The ride is kept on this device, in the ride journal, and uploaded to the server (`ride/rideUploader.ts`).
 */
export function CompletionScreen({ host, completion }: { host: RideHost; completion: CompletedRide }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [fitError, setFitError] = useState<string | null>(null)

  const { record, metrics, shape, results, zones, ending, ftpTest } = useMemo(() => {
    const record = rideRecord(completion.ride)
    const planned = planOf(completion.workout)
    return {
      record,
      ftpTest: evaluateFtpTest(record),
      metrics: new RideSummaryMetrics(record),
      shape: new RideCompletion(record, planned),
      results: new RideIntervalResults(record, planned),
      zones: rideTimeInZone(record),
      ending: endingOf(record),
    }
  }, [completion])

  // A test ride's suggestion is answered before the screen closes (Done, Escape and the back gesture wait), unless answers can't be saved.
  const awaiting = useAwaitsDecision(completion.ride.id, ftpTest?.outcome)
  const close = (): void => {
    if (!awaiting) host.dismissCompletion()
  }
  const id = useModalDialog(dialog, panel, 'panel', close)
  useSheetHistory(id, close)

  const title = ending === 'completed' ? 'Ride complete' : 'Ride ended'
  const shares = zoneShares(zones)
  const blocker = fitBlocker(record)

  const download = (): void => {
    try {
      const offset = -record.startedAt.getTimezoneOffset() * 60
      const bytes = encodeFitActivity(record, { utcOffsetSeconds: offset })
      downloadBlob(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }), fitFileName(record, Intl.DateTimeFormat().resolvedOptions().timeZone))
      setFitError(null)
    } catch (error) {
      setFitError(error instanceof FitFailure ? fitFailureText(error.kind) : 'The FIT file could not be made.')
    }
  }

  const tiles: { label: string; unit?: string; value: string | null; note: string | null; id: string }[] = [
    { label: 'Time', value: clock(metrics.duration), note: null, id: 'time' },
    { label: 'Avg power', unit: 'W', ...tile(metrics.averagePower, (value) => String(roundedWhole(value)), 'No power data'), id: 'avg-power' },
    { label: 'NP', unit: 'W', ...tile(metrics.normalizedPower, (value) => String(roundedWhole(value)), 'No power data'), id: 'np' },
    { label: 'IF', ...tile(metrics.intensityFactor, (value) => value.toFixed(2), 'No FTP on this ride'), id: 'if' },
    { label: 'TSS', ...tile(metrics.trainingStressScore, (value) => String(roundedWhole(value)), 'No FTP on this ride'), id: 'tss' },
    { label: 'Work', unit: 'kJ', ...tile(metrics.workKilojoules, (value) => String(roundedWhole(value)), 'No power data'), id: 'work' },
    { label: 'Calories', unit: 'kcal', ...tile(metrics.kilocalories, (value) => String(roundedWhole(value)), 'No power data'), id: 'kcal' },
    { label: 'Avg HR', unit: 'bpm', ...tile(metrics.averageHeartRate, (value) => String(roundedWhole(value)), 'Not recorded'), id: 'hr' },
    { label: 'Avg cadence', unit: 'rpm', ...tile(metrics.averageCadence, (value) => String(roundedWhole(value)), 'Not recorded'), id: 'cadence' },
  ]

  return (
    <dialog ref={dialog} className={styles.root} aria-modal="true" aria-labelledby="completion-title" data-testid="completion-screen">
      <div ref={panel} className={styles.panel} tabIndex={-1}>
        <div className={styles.scroll}>
          <header className={styles.head}>
            <Ring completion={shape} />
            <div>
              <h2 id="completion-title" className={styles.title}>
                {title}
              </h2>
              <p className={styles.workout}>{completion.workout.name}</p>
              <p className={styles.when}>
                {startedLine(record.startedAt)}
                {shape.planShare !== undefined && <> · {percentText(shape.planShare)} of the workout ridden</>}
              </p>
              {shape.endedAt !== undefined && <p className={styles.note}>Ended at {clock(shape.endedAt)}.</p>}
              {shape.intensity?.changed === true && <p className={styles.note}>Ridden at {percentText(shape.intensity.atEnd)} intensity at the end.</p>}
              <p className={styles.saved} data-testid="completion-saved">
                <RideIcon name="check-circle" size={16} /> Saved on this device
              </p>
            </div>
          </header>

          {ftpTest !== undefined && <FtpTestCard test={ftpTest.test} outcome={ftpTest.outcome} rideId={completion.ride.id} />}

          <section className={styles.tiles} aria-label="Figures">
            {tiles.map((each) => (
              <div key={each.id} className={styles.tile} data-testid={`completion-${each.id}`}>
                <span className={styles.tileLabel}>{each.label}</span>
                {each.value === null ? (
                  <>
                    <b className={styles.none}>—</b>
                    <small>{each.note}</small>
                  </>
                ) : (
                  <b>
                    {each.value}
                    {each.unit !== undefined && <small> {each.unit}</small>}
                  </b>
                )}
              </div>
            ))}
          </section>

          <section className={styles.card} aria-labelledby="chart-title">
            <h3 id="chart-title">Power vs target</h3>
            <PowerChart completion={shape} />
            <SpanLegend results={results} />
          </section>

          <section className={styles.card} aria-labelledby="zones-title" data-testid="completion-zones">
            <h3 id="zones-title">Time in zone</h3>
            {shares === null ? (
              <p className={styles.note}>{zones.unavailable === 'noFTP' ? 'This ride has no FTP, so its power can’t be placed in zones.' : 'No power was recorded, so there is no time in zone.'}</p>
            ) : (
              <ul className={styles.zones}>
                {Array.from({ length: zoneCount }, (_, index) => (
                  <li key={index} data-testid={`completion-zone-${index + 1}`}>
                    <span className={styles.zoneName}>
                      <b>Z{index + 1}</b> · {zoneNames[index]}
                      <small>{zonePercentText(index + 1)} of FTP</small>
                    </span>
                    <span className={styles.zoneBar} aria-hidden="true">
                      <span style={{ width: `${shares[index]! * 100}%`, background: `var(--z${index + 1})` }} />
                    </span>
                    <span className={styles.zoneValue}>
                      <b>{percentText(shares[index]!)}</b>
                      <small>{clock(zones.seconds[index]!)}</small>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className={styles.card} aria-labelledby="intervals-title">
            <h3 id="intervals-title">Intervals</h3>
            <Intervals steps={results.steps} />
          </section>
        </div>

        <div className={styles.footer}>
          {fitError !== null && (
            <p className={styles.error} role="alert">
              {fitError}
            </p>
          )}
          {awaiting && (
            <p className={styles.note} data-testid="completion-awaits">
              Use or dismiss the FTP suggestion to finish.
            </p>
          )}
          <Button variant="tinted" onClick={download} disabled={blocker !== undefined} data-testid="completion-fit">
            <RideIcon name="download" size={18} /> Download FIT file
          </Button>
          <Button onClick={close} disabled={awaiting} data-testid="completion-done">
            Done
          </Button>
        </div>
      </div>
    </dialog>
  )
}

/** How much of the workout was ridden: one bar per moment of it, as tall as its target, filled where it was ridden. */
function Ring({ completion }: { completion: RideCompletion }) {
  const bars = completion.ringIntensities
  const size = 96
  const middle = size / 2
  if (bars.length === 0) {
    return (
      <span className={styles.ring} aria-hidden="true">
        <RideIcon name="check-seal" size={44} strokeWidth={1.6} />
      </span>
    )
  }
  const peak = Math.max(1.2, ...bars)
  return (
    <svg className={styles.ring} width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${percentText(completion.planShare ?? 0)} of the workout ridden`}>
      {bars.map((intensity, index) => {
        const angle = (index / bars.length) * Math.PI * 2 - Math.PI / 2
        const inner = 26
        const outer = inner + 8 + (Math.min(intensity, peak) / peak) * 14
        return (
          <line
            key={index}
            x1={middle + Math.cos(angle) * inner}
            y1={middle + Math.sin(angle) * inner}
            x2={middle + Math.cos(angle) * outer}
            y2={middle + Math.sin(angle) * outer}
            stroke={completion.ringRidden[index] === true ? 'var(--accent)' : 'var(--label-3)'}
            strokeWidth={2.4}
            strokeLinecap="round"
          />
        )
      })}
    </svg>
  )
}

function PowerChart({ completion }: { completion: RideCompletion }) {
  const { bins, gaps } = completion
  if (bins.length === 0) return <p className={styles.note}>No samples were recorded.</p>
  const width = 1000
  const height = 200
  const total = bins.length * RideCompletion.binSeconds
  const top = Math.max(100, ...bins.flatMap((bin) => [bin.power ?? 0, bin.target ?? 0])) * 1.1
  const x = (seconds: number): number => (seconds / total) * width
  const y = (watts: number): number => height - (watts / top) * height
  /** A line through the bins that have a value; a missing one is a gap in the line, never bridged. */
  const line = (value: (bin: (typeof bins)[number]) => number | null, step: boolean): string => {
    let path = ''
    let open = false
    for (const bin of bins) {
      const watts = value(bin)
      if (watts === null) {
        open = false
        continue
      }
      const start = x(bin.time)
      const end = x(bin.time + RideCompletion.binSeconds)
      path += open ? ` L${start} ${y(watts)}` : `M${start} ${y(watts)}`
      path += step ? ` L${end} ${y(watts)}` : ` L${(start + end) / 2} ${y(watts)}`
      open = true
    }
    return path
  }
  return (
    <svg className={styles.chart} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="Power against target" data-testid="completion-chart">
      {gaps.map((gap) => (
        <rect key={`${gap.kind}-${gap.start}`} x={x(gap.start)} y={0} width={Math.max(2, x(gap.end) - x(gap.start))} height={height} fill={gap.kind === 'released' ? 'var(--warning-tint)' : 'var(--fill)'} />
      ))}
      <path d={line((bin) => bin.target, true)} fill="none" stroke="var(--label-3)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      <path d={line((bin) => bin.power, false)} fill="none" stroke="var(--accent)" strokeWidth={2.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** "ERG released: 2 times, 1:30 in total", with ", still ongoing when the ride ended" for one never closed. */
function SpanLegend({ results }: { results: RideIntervalResults }) {
  const kinds = (['ergReleased', 'sensorDropout'] as const).filter((kind) => results.spans.some((span) => span.kind === kind))
  if (kinds.length === 0) return null
  return (
    <ul className={styles.legend}>
      {kinds.map((kind) => {
        const spans = results.spans.filter((span) => span.kind === kind)
        const total = spans.reduce((sum, span) => sum + spanDuration(span), 0)
        return (
          <li key={kind}>
            {kind === 'ergReleased' ? 'ERG released' : 'Sensor dropout'}: {spans.length} {spans.length === 1 ? 'time' : 'times'}, {clock(total)} in total
            {spans.some((span) => span.isOpen) ? ', still ongoing when the ride ended' : ''}
          </li>
        )
      })}
    </ul>
  )
}

function Intervals({ steps }: { steps: readonly StepResult[] }) {
  if (steps.length === 0) return <p className={styles.note}>No intervals were recorded.</p>
  const dash = <span className={styles.none}>—</span>
  const target = (step: StepResult): string | null => {
    if (step.targetStartWatts === undefined || step.targetEndWatts === undefined) return null
    return Math.abs(step.targetEndWatts - step.targetStartWatts) >= 1
      ? `${roundedWhole(step.targetStartWatts)}–${roundedWhole(step.targetEndWatts)} W`
      : `${roundedWhole(step.targetStartWatts)} W`
  }
  return (
    <ol className={styles.intervals}>
      {steps.map((step) => (
        <li key={`${step.index}-${step.startSeconds}`} data-testid={`completion-interval-${step.index}`}>
          <div className={styles.intervalHead}>
            <b>Interval {step.index + 1}</b>
            {step.status === 'skipped' && <span className={styles.badge}>Skipped</span>}
            {step.status === 'partial' && <span className={styles.badge}>Partial</span>}
            {step.extendedSeconds > 0 && <span className={styles.badge}>Extended +{clock(step.extendedSeconds)}</span>}
            <span className={styles.intervalTime}>{clock(stepDuration(step))}</span>
          </div>
          <dl className={styles.intervalFigures}>
            <div>
              <dt>Target</dt>
              <dd>{target(step) ?? dash}</dd>
            </div>
            <div>
              <dt>Avg</dt>
              <dd>{step.averagePower === undefined ? dash : `${roundedWhole(step.averagePower)} W`}</dd>
            </div>
            <div>
              <dt>NP</dt>
              <dd>{step.normalizedPower === undefined ? dash : `${roundedWhole(step.normalizedPower)} W`}</dd>
            </div>
            <div>
              <dt>In band</dt>
              <dd>{step.timeInBand === undefined ? dash : percentText(step.timeInBand)}</dd>
            </div>
            {step.releasedSeconds !== undefined && (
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
