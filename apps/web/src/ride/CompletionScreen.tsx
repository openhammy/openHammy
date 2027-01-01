import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { type LibraryWorkout, dayDate, isFreeRide, nextEntry, profileOf } from '@openhammy/domain'
import { zoneCount, zoneNames, zonePercentText } from '@openhammy/domain/powerZones'
import { zoneShares } from '@openhammy/domain/rideChart'
import type { SpanResult as ChartSpan } from '@openhammy/domain/rideRows'
import { clock, percentText, roundedWhole } from '@openhammy/domain/rideWording'
import { weekdayDayMonth } from '@openhammy/domain/shortDates'
import { FitFailure, encodeFitActivity, fitBlocker, fitFailureText, fitFileName, fitSoftwareVersion } from '@openhammy/ride/fit'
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
import { RideChart } from '../history/RideChart'
import { followInApp } from '../history/links'
import { downloadBytes } from '../library/download'
import { usePlanStore } from '../plan/PlanProvider'
import { plannedWorkoutPath } from '../plan/planRoutes'
import { useToday } from '../plan/usePlan'
import { navigate } from '../router'
import { Button } from '../ui/controls/Button'
import { useModalDialog, useSheetHistory } from '../ui/sheet/overlay'
import { useDesktop, usePhone } from '../ui/useMediaQuery'
import { FtpTestCard, useAwaitsDecision } from './FtpTestCard'
import { missingFigureLines, recordedFigures } from './completionFigures'
import { RideIcon } from './glyphs'
import type { CompletedRide, RideHost } from './rideHost'
import styles from './completion.module.css'

/** "Mon 12 Oct, 18:04". */
function startedLine(startedAt: Date): string {
  return startedAt.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/** Where the ride is kept, or that the browser has not confirmed it. */
function SavedWords({ completion, size }: { completion: CompletedRide; size: number }) {
  if (completion.unconfirmed === true) {
    return (
      <>
        <RideIcon name="warning" size={size} /> Not confirmed as saved on this device. Keep this page open until the ride is in History.
      </>
    )
  }
  return (
    <>
      <RideIcon name="check-circle" size={size} /> Saved on this device
    </>
  )
}

function planOf(workout: LibraryWorkout): ReturnType<typeof profileOf> | undefined {
  // A free ride has no plan to measure the ride against, so Completion draws no ring and no share of it.
  if (isFreeRide(workout)) return undefined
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
 *
 * On a computer the same ride is laid out for the width: a bar with the ending, the workout and the two
 * buttons, one divided strip of figures, the chart with its axes, the intervals as a table, and a rail with
 * the time in each zone and, for `riderId`, what is next on their plan.
 */
export function CompletionScreen({ host, completion, riderId }: { host: RideHost; completion: CompletedRide; riderId?: string | undefined }) {
  const desktop = useDesktop()
  const phone = usePhone()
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

  // A free ride has no intervals or plan: Completion shows its figures and chart, with no ring or interval table.
  const freeRide = isFreeRide(completion.workout)
  const title = ending === 'completed' ? 'Ride complete' : 'Ride ended'
  const shares = zoneShares(zones)
  const blocker = fitBlocker(record)

  const download = (): void => {
    try {
      const offset = -record.startedAt.getTimezoneOffset() * 60
      const bytes = encodeFitActivity(record, { utcOffsetSeconds: offset, softwareVersion: fitSoftwareVersion(__APP_VERSION__) })
      downloadBytes(bytes, fitFileName(record, Intl.DateTimeFormat().resolvedOptions().timeZone))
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

  if (desktop) {
    const strip = tiles.filter((each) => !asides.includes(each.id))
    const zonesNote = zones.unavailable === 'noFTP' ? 'This ride has no FTP, so its power can’t be placed in zones.' : 'No power was recorded, so there is no time in zone.'
    return (
      <dialog ref={dialog} className={`${styles.root} ride-surface`} aria-modal="true" aria-labelledby="completion-title" data-desktop="" data-testid="completion-screen">
        <div ref={panel} className={styles.deskPanel} tabIndex={-1}>
          <header className={styles.deskTop}>
            <h2 id="completion-title" className={styles.deskEnding} data-ending={ending}>
              {ending === 'completed' && <RideIcon name="check-circle" size={18} />}
              {title}
            </h2>
            <p className={styles.deskName}>{completion.workout.name}</p>
            <p className={styles.deskWhen}>
              {startedLine(record.startedAt)}
              {record.ftpWatts !== null && <> · FTP {roundedWhole(record.ftpWatts)} W</>}
            </p>
            <span className={styles.deskSpacer} />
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
            <Button variant="tinted" size="small" onClick={download} disabled={blocker !== undefined} data-testid="completion-fit">
              <RideIcon name="download" size={16} /> Download FIT file
            </Button>
            <Button size="small" onClick={close} disabled={awaiting} data-testid="completion-done">
              Done
            </Button>
          </header>

          <div className={styles.deskBody}>
            <div className={styles.deskMain}>
              <p className={styles.deskNotes}>
                {shape.planShare !== undefined && <span>{percentText(shape.planShare)} of the workout ridden</span>}
                {shape.endedAt !== undefined && <span>Ended at {clock(shape.endedAt)}</span>}
                {shape.intensity?.changed === true && <span>Ridden at {percentText(shape.intensity.atEnd)} intensity at the end</span>}
                <span className={styles.saved} data-unconfirmed={completion.unconfirmed} data-testid="completion-saved">
                  <SavedWords completion={completion} size={15} />
                </span>
              </p>

              {ftpTest !== undefined && <FtpTestCard test={ftpTest.test} outcome={ftpTest.outcome} rideId={completion.ride.id} />}

              <section className={styles.deskFigures} aria-label="Figures">
                {strip.map((each) => (
                  <div key={each.id} data-testid={`completion-${each.id}`}>
                    <span>{each.label}</span>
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

              <section aria-labelledby="chart-title">
                <div className={styles.deskHead}>
                  <h3 id="chart-title">{freeRide ? 'Power' : 'Power vs target'}</h3>
                  <p>
                    {tiles
                      .filter((each) => asides.includes(each.id))
                      .map((each) => (
                        <span key={each.id} data-testid={`completion-${each.id}`}>
                          {each.label} {each.value === null ? <>— ({each.note})</> : `${each.value} ${each.unit ?? ''}`}
                        </span>
                      ))}
                  </p>
                </div>
                {shape.bins.length === 0 ? (
                  <p className={styles.deskEmpty}>No samples were recorded.</p>
                ) : (
                  <div data-testid="completion-chart">
                    <RideChart bins={shape.bins} spans={chartSpans(results)} />
                  </div>
                )}
                <SpanLegend results={results} />
              </section>

              {!freeRide && (
                <section aria-labelledby="intervals-title">
                  <div className={styles.deskHead}>
                    <h3 id="intervals-title">Intervals</h3>
                  </div>
                  <IntervalTable steps={results.steps} />
                </section>
              )}
            </div>

            <aside className={styles.rail} aria-label="Zones and what is next">
              <section aria-labelledby="zones-title" data-testid="completion-zones">
                <h3 id="zones-title" className={styles.railLabel}>
                  Time in zone
                </h3>
                {shares === null ? (
                  <p className={styles.railNote}>{zonesNote}</p>
                ) : (
                  <ul className={styles.railZones}>
                    {Array.from({ length: zoneCount }, (_, index) => (
                      <li key={index} data-testid={`completion-zone-${index + 1}`} title={`${zonePercentText(index + 1)} of FTP`}>
                        <i style={{ background: `var(--z${index + 1})` }} aria-hidden="true" />
                        <span>
                          Z{index + 1} {zoneNames[index]}
                        </span>
                        <span className={styles.zoneBar} aria-hidden="true">
                          <span style={{ width: `${shares[index]! * 100}%`, background: `var(--z${index + 1})` }} />
                        </span>
                        <b>{percentText(shares[index]!)}</b>
                        <small>{clock(zones.seconds[index]!)}</small>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              {riderId !== undefined && <NextPlanned riderId={riderId} onOpen={close} held={awaiting} />}
            </aside>
          </div>
        </div>
      </dialog>
    )
  }

  if (!phone) {
    return (
      <dialog ref={dialog} className={`${styles.root} ride-surface`} aria-modal="true" aria-labelledby="completion-title" data-testid="completion-screen">
        <div ref={panel} className={styles.panel} tabIndex={-1}>
          <div className={styles.scroll}>
            <header className={styles.head}>
              {!freeRide && <Ring completion={shape} />}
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
                <p className={styles.saved} data-unconfirmed={completion.unconfirmed} data-testid="completion-saved">
                  <SavedWords completion={completion} size={16} />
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
              <h3 id="chart-title">{freeRide ? 'Power' : 'Power vs target'}</h3>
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

            {!freeRide && (
              <section className={styles.card} aria-labelledby="intervals-title">
                <h3 id="intervals-title">Intervals</h3>
                <Intervals steps={results.steps} />
              </section>
            )}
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

  // What the ride supports is drawn; what it can't support is named in a line or two with its reason.
  const recorded = recordedFigures(tiles)
  const missing = missingFigureLines(tiles)
  // Under the chart; a ride not confirmed as saved says so first, where it is seen without scrolling.
  const savedLine = (
    <p className={styles.saved} data-unconfirmed={completion.unconfirmed} data-testid="completion-saved">
      <SavedWords completion={completion} size={16} />
    </p>
  )
  const planNote = shape.planShare === undefined ? null : `${percentText(shape.planShare)} of the workout ridden`

  return (
    <dialog ref={dialog} className={`${styles.root} ride-surface`} aria-modal="true" aria-labelledby="completion-title" data-phone="" data-testid="completion-screen">
      <div ref={panel} className={styles.panel} tabIndex={-1}>
        <div className={styles.scroll}>
          <header className={styles.hero}>
            <button type="button" className={styles.heroAction} onClick={download} disabled={blocker !== undefined} aria-label="Download FIT file" data-testid="completion-fit">
              <RideIcon name="download" size={16} /> FIT file
            </button>
            {!freeRide && <Ring completion={shape} />}
            <h2 id="completion-title" className={styles.title}>
              {title}
            </h2>
            <p className={styles.workout}>{completion.workout.name}</p>
            <p className={styles.when}>
              {startedLine(record.startedAt)}
              {planNote !== null && <> · {planNote}</>}
            </p>
            {shape.endedAt !== undefined && <p className={styles.heroNote}>Ended at {clock(shape.endedAt)}.</p>}
          </header>

          <div className={styles.sheet}>
            {completion.unconfirmed === true && savedLine}
            {ftpTest !== undefined && <FtpTestCard test={ftpTest.test} outcome={ftpTest.outcome} rideId={completion.ride.id} />}

            <section className={styles.tiles} data-columns={recorded.length >= 6 ? 3 : 2} aria-label="Figures">
              {recorded.map((each) => (
                <div key={each.id} className={styles.tile} data-testid={`completion-${each.id}`}>
                  <span className={styles.tileLabel}>{each.label}</span>
                  <b>
                    {each.value}
                    {each.unit !== undefined && <small> {each.unit}</small>}
                  </b>
                </div>
              ))}
            </section>
            {missing.length > 0 && (
              <p className={styles.missing} data-testid="completion-missing">
                {missing.join('. ')}.
              </p>
            )}
            {shape.intensity?.changed === true && <p className={styles.line}>Ridden at {percentText(shape.intensity.atEnd)} intensity at the end.</p>}

            <section className={styles.card} aria-labelledby="chart-title">
              <h3 id="chart-title">{freeRide ? 'Power' : 'Power vs target'}</h3>
              <PowerChart completion={shape} />
              <SpanLegend results={results} />
            </section>

            {completion.unconfirmed !== true && savedLine}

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

            {!freeRide && (
              <section className={styles.card} aria-labelledby="intervals-title">
                <h3 id="intervals-title">Intervals</h3>
                <Intervals steps={results.steps} />
              </section>
            )}
          </div>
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
          <Button onClick={close} disabled={awaiting} data-testid="completion-done">
            Done
          </Button>
        </div>
      </div>
    </dialog>
  )
}

/** The figures a computer's Completion names beside the chart's title rather than in the strip. */
const asides = ['cadence', 'hr', 'kcal']

/** The ride's ERG-released and dropout stretches, as the chart marks them. */
function chartSpans(results: RideIntervalResults): ChartSpan[] {
  return results.spans.map((span) => ({
    kind: span.kind === 'ergReleased' ? 'erg_released' : 'sensor_dropout',
    startSeconds: span.startSeconds,
    endSeconds: span.endSeconds,
    isOpen: span.isOpen,
  }))
}

/**
 * What is next on the rider's plan, after this ride: the first workout still to ride in the coming week,
 * which opens its page (and closes Completion, unless an FTP suggestion still waits for an answer).
 */
function NextPlanned({ riderId, onOpen, held }: { riderId: string; onOpen: () => void; held: boolean }) {
  const store = usePlanStore(riderId)
  const state = useSyncExternalStore(store.subscribe, store.getState)
  const { today } = useToday()
  useEffect(() => {
    void store.load()
  }, [store])
  const entry = state.status === 'ready' ? nextEntry(state.plan, today, state.deletedRides) : undefined
  const line =
    entry === undefined ? null : (
      <>
        <b>{weekdayDayMonth(dayDate(entry.day))}</b>
        <span>{entry.workout.name}</span>
      </>
    )
  return (
    <section aria-labelledby="next-title" data-testid="completion-next">
      <h3 id="next-title" className={styles.railLabel}>
        Next
      </h3>
      {entry === undefined ? (
        <p className={styles.railNote}>
          {state.status === 'failed' ? 'The plan couldn’t be loaded.' : state.status === 'ready' ? 'Nothing else is planned for the next 7 days.' : 'Loading the plan…'}
        </p>
      ) : held ? (
        <p className={styles.nextRow}>{line}</p>
      ) : (
        <a
          className={styles.nextRow}
          href={plannedWorkoutPath(entry.id)}
          onClick={(event) => {
            followInApp(event, plannedWorkoutPath(entry.id), navigate)
            if (event.defaultPrevented) onOpen()
          }}
        >
          {line}
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 5.5l6.5 6.5L9 18.5" />
          </svg>
        </a>
      )}
    </section>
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

/** "243 W", or "150–200 W" for a ramp; null without a target. */
function targetOf(step: StepResult): string | null {
  if (step.targetStartWatts === undefined || step.targetEndWatts === undefined) return null
  return Math.abs(step.targetEndWatts - step.targetStartWatts) >= 1
    ? `${roundedWhole(step.targetStartWatts)}–${roundedWhole(step.targetEndWatts)} W`
    : `${roundedWhole(step.targetStartWatts)} W`
}

/** The intervals on a computer: a row each, the figures in columns to compare, and what happened to it as a note. */
function IntervalTable({ steps }: { steps: readonly StepResult[] }) {
  if (steps.length === 0) return <p className={styles.deskEmpty}>No intervals were recorded.</p>
  const dash = <span className={styles.none}>—</span>
  return (
    <table className={styles.deskTable}>
      <thead>
        <tr>
          <th scope="col">Interval</th>
          <th scope="col">Time</th>
          <th scope="col">Target</th>
          <th scope="col">Avg power</th>
          <th scope="col">NP</th>
          <th scope="col">In band</th>
          <th scope="col">Note</th>
        </tr>
      </thead>
      <tbody>
        {steps.map((step) => {
          const notes = [
            step.status === 'skipped' ? 'Skipped' : step.status === 'partial' ? 'Partial' : null,
            step.extendedSeconds > 0 ? `Extended +${clock(step.extendedSeconds)}` : null,
            step.releasedSeconds !== undefined ? `Released ${clock(step.releasedSeconds)}` : null,
          ].filter((note) => note !== null)
          return (
            <tr key={`${step.index}-${step.startSeconds}`} data-testid={`completion-interval-${step.index}`}>
              <th scope="row">
                Interval {step.index + 1}
                <span>
                  {clock(step.startSeconds)}–{clock(step.endSeconds)}
                </span>
              </th>
              <td>{clock(stepDuration(step))}</td>
              <td>{targetOf(step) ?? dash}</td>
              <td>{step.averagePower === undefined ? dash : `${roundedWhole(step.averagePower)} W`}</td>
              <td>{step.normalizedPower === undefined ? dash : `${roundedWhole(step.normalizedPower)} W`}</td>
              <td>{step.timeInBand === undefined ? dash : percentText(step.timeInBand)}</td>
              <td>{notes.length === 0 ? dash : notes.join(' · ')}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function Intervals({ steps }: { steps: readonly StepResult[] }) {
  if (steps.length === 0) return <p className={styles.note}>No intervals were recorded.</p>
  const dash = <span className={styles.none}>—</span>
  const target = targetOf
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
