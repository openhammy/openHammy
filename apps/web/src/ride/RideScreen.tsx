import { type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject, useEffect, useId, useMemo, useRef, useState } from 'react'
import { clock } from '@openhammy/domain/rideWording'
import { rideRecord, type StoredRide } from '@openhammy/ride/journal'
import { type Figure, RideSummaryMetrics } from '@openhammy/ride/summary'
import { timeStep } from '../history/RideChart'
import { zoneFill } from '../library/ProfileChart'
import { ActionSheet, type SheetAction } from '../ui/sheet/ActionSheet'
import { useModalDialog, useSheetHistory } from '../ui/sheet/overlay'
import { useDesktop, useMediaQuery, usePhone } from '../ui/useMediaQuery'
import { RideIcon } from './glyphs'
import { HoldButton } from './HoldButton'
import { RideBoard, RideEndSummary, targetQualifierLabel } from './rideBoard'
import { HeartRateLine } from './HeartRateLine'
import { heartRateLegend, showsHeartRate, spokenHeartRate } from './heartRateStrip'
import { type RideBoardFit, powerScale, timelineScale } from './rideBoardFit'
import { applyControl, type RideControlCommand } from './rideControls'
import { type RideModel, rideModelOf } from './rideModel'
import { splitNext, visibleSensorTiles } from './sensorTiles'
import type { ActiveRide, RideHost } from './rideHost'
import type { RideEngineView, RideSensorsView } from './rideEngineView'
import type { RideStatus, Tone } from './rideStatus'
import { vibrateForHold } from './vibrate'
import styles from './ride.module.css'

/** The tone's colour pair: the ink for text and glyphs, and the tint behind a chip. */
function toneStyle(tone: Tone): CSSProperties {
  const ink = { success: 'var(--success-ink)', warning: 'var(--warning-ink)', danger: 'var(--danger-ink)', accent: 'var(--accent-ink)', neutral: 'var(--label-2)' }[tone]
  const tint = { success: 'color-mix(in srgb, var(--success-ink) 14%, transparent)', warning: 'var(--warning-tint)', danger: 'var(--danger-tint)', accent: 'var(--accent-tint)', neutral: 'var(--fill)' }[tone]
  return { ['--tone-ink' as string]: ink, ['--tone-tint' as string]: tint }
}

/**
 * How tightly the board is drawn. A foldable held closed is the only screen the Swift board tightens for, and a
 * browser doesn't report a hinge, so the web board is the regular one; a short screen (a phone on its side) is
 * handled in CSS, in the same spirit.
 */
const fit: RideBoardFit = 'regular'
const fitStyle = { ['--power-scale' as string]: powerScale(fit), ['--timeline-scale' as string]: timelineScale(fit) } as CSSProperties

/** The phone turned on its side (and a tablet): the board is two columns (ride.module.css), with the profile in the second. */
const sideBySideQuery = '(orientation: landscape) and (min-width: 640px)'

/** How far a drag on the grabber has to go, in pixels, before the ride screen puts itself away. */
const minimiseDistance = 90

/**
 * The ride: a full-screen cover over the app with a grabber and a ⌄ that put it away as a strip above
 * the tab bar (the ride goes on). Everything it shows is read from the engine; every control sits in the
 * bottom reach zone at 44 pt or more. Ending asks first, with what has been ridden. It is a modal
 * `<dialog>`, so the page under it is inert, and Escape or Android's back put it away rather than end it.
 * On a computer the same ride is drawn for the width (`DesktopRide`): the same figures and controls, laid out flat.
 */
export function RideScreen({ host, ride }: { host: RideHost; ride: ActiveRide }) {
  const { engine, request } = ride
  const sensors = host.sensors
  const dialog = useRef<HTMLDialogElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const [confirmingEnd, setConfirmingEnd] = useState(false)
  const desktop = useDesktop()
  const phone = usePhone()
  const sideBySide = useMediaQuery(sideBySideQuery)
  // Only the phone pins the profile above the controls; an iPad keeps it in the board.
  const pinned = phone && !sideBySide
  const id = useModalDialog(dialog, panel, 'panel', () => host.minimise())
  useSheetHistory(id, () => host.minimise())

  const model = rideModelOf(engine, sensors, ride.figures, performance.now() / 1000)
  const state = model.state

  const run = (command: RideControlCommand): void => {
    if (state === null) return
    engine.perform((driver) => applyControl(command, driver, state))
  }
  const shift = (delta: number): void => engine.shiftGear(delta)
  const extend = (): void => engine.perform((driver) => driver.extend(60))
  const skip = (): void => {
    vibrateForHold()
    engine.perform((driver) => driver.skip())
  }
  /** A saved ride ends at once; otherwise the End sheet asks first. */
  const end = (): void => {
    if (engine.recorder?.isSaved === true) void host.end()
    else setConfirmingEnd(true)
  }

  const onKey = (event: KeyboardEvent<HTMLDialogElement>): void => {
    // A hardware keyboard: the same actions as the buttons. Space on a focused button is that button's.
    const target = event.target as HTMLElement
    if (event.key === ' ' && target.closest('button') === null && model.controls.pause.enabled) {
      event.preventDefault()
      run('pauseOrResume')
    } else if (model.gears !== null && gearKeyDelta(event.key) !== 0) {
      // A presentation remote sends Page Up and Page Down: back is easier, forward harder, as the arrows are.
      event.preventDefault()
      const delta = gearKeyDelta(event.key)
      if (delta < 0 ? model.gears.easier : model.gears.harder) shift(delta)
    } else if (model.gears === null && event.key === 'ArrowLeft' && model.controls.decrease) {
      event.preventDefault()
      run('decreaseIntensity')
    } else if (model.gears === null && event.key === 'ArrowRight' && model.controls.increase) {
      event.preventDefault()
      run('increaseIntensity')
    } else if (event.key === '.' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      end()
    }
  }

  return (
    <dialog ref={dialog} className={`${styles.root} ride-surface`} aria-modal="true" aria-labelledby={titleId} onKeyDown={onKey} data-desktop={desktop ? '' : undefined} data-phone={phone && !desktop ? '' : undefined} data-testid="ride-screen">
      {desktop ? (
        <DesktopRide panel={panel} titleId={titleId} name={request.workout.name} engine={engine} sensors={sensors} model={model} run={run} shift={shift} extend={extend} skip={skip} end={end} onMinimise={() => host.minimise()} />
      ) : (
      <div ref={panel} className={styles.panel} tabIndex={-1}>
        <Grabber onMinimise={() => host.minimise()} />
        <header className={styles.top}>
          <button type="button" className={styles.minimise} aria-label="Minimise the ride" onClick={() => host.minimise()} data-testid="ride-minimise">
            <RideIcon name="down" size={24} strokeWidth={2.2} />
          </button>
          <StatusChip status={model.status} />
          <p className={styles.clock} data-testid="ride-clock" aria-live="off">
            <b>{model.topClock?.time ?? '0:00'}</b> <span>{model.topClock?.word ?? 'left'}</span>
          </p>
          <button type="button" className={styles.endButton} onClick={end} data-testid="ride-end">
            End
          </button>
        </header>
        <h2 id={titleId} className={styles.srOnly}>
          {request.workout.name}
        </h2>

        <div className={styles.scroll} data-pinned={pinned ? '' : undefined}>
          <div className={styles.board} style={fitStyle} data-fit={fit}>
            <section className={styles.primary} aria-label="Now">
              <div className={styles.intervalRow}>
                <p className={styles.interval} data-testid="ride-interval">
                  {model.intervalTitle}
                </p>
                {model.targetZone !== null && (
                  <p className={styles.zone} aria-label={model.targetZone.accessibilityLabel}>
                    {model.targetZone.text}
                  </p>
                )}
              </div>
              <LivePower model={model} />
              {!model.freeRide && (
                <div className={styles.pair}>
                  <TargetTile model={model} />
                  <LeftInStepTile model={model} />
                </div>
              )}
            </section>
            <section className={styles.secondary} aria-label="Status">
              <StateCard status={model.status} />
              {phone ? (
                <SensorTiles model={model} />
              ) : (
                <div className={styles.sensors}>
                  <SensorTile label="Cadence" value={model.cadence.value} unit="rpm" note={model.cadence.note} />
                  <SensorTile label="Heart rate" value={model.heartRate.value} unit="bpm" note={model.heartRate.note} />
                  <SensorTile label="W/kg" value={model.wattsPerKilogram.value} note={model.wattsPerKilogram.note} />
                  <SensorTile label="Calories" value={model.calories.value} unit="kcal" note={model.calories.note} />
                </div>
              )}
              {model.messages.length > 0 && (
                <ul className={styles.messages} aria-label="Messages">
                  {model.messages.map((message) => (
                    <li key={message.text} style={toneStyle(message.tone)} data-testid={message.identifier ?? undefined}>
                      {message.text}
                    </li>
                  ))}
                </ul>
              )}
              {!pinned && (model.freeRide ? <PowerLine model={model} /> : <Timeline model={model} />)}
            </section>
          </div>
        </div>

        {/* On a phone held upright, the profile is pinned between the board and the controls, so it is on screen whatever the board's height. */}
        {pinned && (
          <div className={styles.pinned}>
            {model.freeRide ? <PowerLine model={model} /> : <Timeline model={model} />}
          </div>
        )}
        <Controls model={model} run={run} shift={shift} extend={extend} skip={skip} />
      </div>
      )}

      {confirmingEnd && <EndSheet host={host} engine={engine} model={model} onCancel={() => setConfirmingEnd(false)} />}
    </dialog>
  )
}

/**
 * The ride on a computer, as Hammy's iPad and Mac board draws it: a bar with the state, the workout, the clock and
 * End; the interval and the power large on the left over the state card; Target, Left in step and the sensors on the
 * right; the whole workout's profile across the width; and one row of controls. Everything shown and every control
 * is the same as on a phone; only the layout differs. The training stress is not drawn while riding: it is in the
 * End sheet and on Completion.
 */
function DesktopRide({
  panel,
  titleId,
  name,
  engine,
  sensors,
  model,
  run,
  shift,
  extend,
  skip,
  end,
  onMinimise,
}: {
  panel: RefObject<HTMLDivElement | null>
  titleId: string
  name: string
  engine: RideEngineView
  sensors: RideSensorsView
  model: RideModel
  run: (command: RideControlCommand) => void
  shift: (delta: number) => void
  extend: () => void
  skip: () => void
  end: () => void
  onMinimise: () => void
}) {
  const { status, topClock } = model
  const elapsed = model.state?.elapsedSeconds ?? 0
  const strapConnected = sensors.isConnected('heartRate')
  return (
    <div ref={panel} className={styles.deskPanel} tabIndex={-1}>
      <header className={styles.deskTop}>
        <button type="button" className={styles.minimise} aria-label="Minimise the ride" onClick={onMinimise} data-testid="ride-minimise">
          <RideIcon name="down" size={22} strokeWidth={2.2} />
        </button>
        <StatusChip status={status} />
        <h2 id={titleId} className={styles.deskTitle}>
          {name}
        </h2>
        <span className={styles.deskSpacer} />
        {(engine.source === 'trainer' || strapConnected) && (
          <p className={styles.deskLinks} data-testid="ride-connections">
            {engine.source === 'trainer' && <span data-off={sensors.trainerConnected ? undefined : ''}>{sensors.trainerConnected ? 'Trainer connected' : 'Trainer not connected'}</span>}
            {strapConnected && <span>Strap connected</span>}
          </p>
        )}
        <p className={styles.deskClock}>
          {topClock?.word === 'left' && (
            <span data-testid="ride-elapsed">
              <b>{clock(elapsed)}</b> <span>elapsed</span>
            </span>
          )}
          <span data-testid="ride-clock">
            <b>{topClock?.time ?? '0:00'}</b> <span>{topClock?.word ?? 'left'}</span>
          </span>
        </p>
        <button type="button" className={styles.endButton} onClick={end} data-testid="ride-end">
          End
        </button>
      </header>

      <div className={styles.deskBody}>
        <div className={styles.deskNow}>
          <section className={styles.deskLeft} aria-label="Now">
            <div className={styles.intervalRow}>
              <p className={styles.interval} data-testid="ride-interval">
                {model.intervalTitle}
              </p>
              {model.targetZone !== null && (
                <p className={styles.zone} aria-label={model.targetZone.accessibilityLabel}>
                  {model.targetZone.text}
                </p>
              )}
            </div>
            <LivePower model={model} />
            <StateCard status={status} />
            {model.messages.length > 0 && (
              <ul className={styles.messages} aria-label="Messages">
                {model.messages.map((message) => (
                  <li key={message.text} style={toneStyle(message.tone)} data-testid={message.identifier ?? undefined}>
                    {message.text}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className={styles.deskRight} aria-label="Status">
            {!model.freeRide && (
              <div className={styles.pair}>
                <TargetTile model={model} />
                <LeftInStepTile model={model} />
              </div>
            )}
            <SensorTiles model={model} />
          </section>
        </div>

        <section className={styles.deskProfile} aria-labelledby={`${titleId}-profile`}>
          <h3 id={`${titleId}-profile`} className={styles.deskLabel}>
            {model.freeRide ? 'Power' : 'Workout profile'}
          </h3>
          {model.freeRide ? <PowerLine model={model} /> : <Timeline model={model} axis ftpWatts={engine.ftp?.watts ?? null} />}
        </section>

        <Controls model={model} run={run} shift={shift} extend={extend} skip={skip} />
      </div>
    </div>
  )
}

/** The gear a key shifts to: ← and Page Up are easier, → and Page Down harder; 0 for any other key. */
function gearKeyDelta(key: string): number {
  if (key === 'ArrowLeft' || key === 'PageUp') return -1
  if (key === 'ArrowRight' || key === 'PageDown') return 1
  return 0
}

/** The grabber above the top bar: a drag down on it puts the ride away, as a sheet closes. */
function Grabber({ onMinimise }: { onMinimise: () => void }) {
  const start = useRef<{ pointer: number; y: number } | null>(null)
  const down = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    start.current = { pointer: event.pointerId, y: event.clientY }
  }
  const up = (event: PointerEvent<HTMLDivElement>): void => {
    const drag = start.current
    start.current = null
    if (drag !== null && drag.pointer === event.pointerId && event.type === 'pointerup' && event.clientY - drag.y > minimiseDistance) onMinimise()
  }
  return (
    <div className={styles.grabberArea} onPointerDown={down} onPointerUp={up} onPointerCancel={up} data-testid="ride-grabber">
      <span className={styles.grabber} aria-hidden="true" />
    </div>
  )
}

function StatusChip({ status }: { status: RideStatus }) {
  const { chip } = status
  return (
    <p className={styles.chip} style={toneStyle(chip.tone)} data-activity={chip.isActivity ? '' : undefined} data-testid="ride-chip">
      <span className={styles.chipGlyph}>
        <RideIcon name={chip.glyph} size={18} />
      </span>
      {chip.word}
    </p>
  )
}

/** The big number: the 3-second power, with the band it should be in under it and one line saying how it is doing. */
function LivePower({ model }: { model: RideModel }) {
  const { status } = model
  return (
    <div className={styles.power} data-dimmed={status.dimsPower ? '' : undefined}>
      <p className={styles.powerRow}>
        <span className={styles.powerValue} aria-label={model.powerLabel} data-testid="ride-power">
          {model.powerText}
        </span>
        <span className={styles.powerUnit}>W</span>
      </p>
      <div className={styles.bandRow}>
        <PowerBand band={status.band} />
        <p className={styles.verdict} data-testid="ride-verdict">
          {status.verdict}
        </p>
      </div>
    </div>
  )
}

/** The tolerance band the power should sit in, with a marker where it is; hatched while ERG isn't holding. */
function PowerBand({ band }: { band: RideStatus['band'] }) {
  if (band.kind === 'none') return <span className={styles.band} aria-hidden="true" />
  if (band.kind === 'released') return <span className={`${styles.band} ${styles.released}`} aria-hidden="true" />
  // The track covers the band's width on each side, so a power at either edge of the band is a third of the way in.
  const width = band.upper - band.lower
  const low = band.lower - width
  const span = width * 3
  const at = (watts: number): number => Math.min(100, Math.max(0, ((watts - low) / span) * 100))
  return (
    <span className={styles.band} aria-hidden="true">
      <span className={styles.bandTarget} style={{ left: `${at(band.lower)}%`, width: `${at(band.upper) - at(band.lower)}%` }} />
      <span className={styles.bandMarker} style={{ left: `${at(band.power)}%` }} />
    </span>
  )
}

function TargetTile({ model }: { model: RideModel }) {
  return (
    <div className={styles.tile} data-testid="ride-target">
      <p className={styles.tileLabel}>{targetQualifierLabel(model.status.target)}</p>
      <p className={styles.tileValue}>
        <span>{model.targetText ?? '—'}</span>
        {model.targetText !== null && <span className={styles.tileUnit}>W</span>}
      </p>
    </div>
  )
}

function LeftInStepTile({ model }: { model: RideModel }) {
  return (
    <div className={styles.tile}>
      <p className={styles.tileLabel}>Left in step</p>
      <p className={styles.tileValue}>
        <span data-testid="ride-left-in-step">{model.state === null ? '0:00' : model.leftInStep}</span>
      </p>
      <span className={styles.stepProgress} role="progressbar" aria-label="Step progress" aria-valuetext={model.stepProgressValue} aria-valuemin={0} aria-valuemax={1} aria-valuenow={model.stepFraction}>
        <span style={{ width: `${model.stepFraction * 100}%` }} />
      </span>
    </div>
  )
}

/** The fixed-height card under the target: the state in a sentence, its kicker or the next step, and a strip for a timed state. */
function StateCard({ status }: { status: RideStatus }) {
  const { card } = status
  return (
    <div className={styles.card} style={toneStyle(card.tone)} data-outlined={card.outlined ? '' : undefined} data-testid="ride-state">
      <span className={styles.cardGlyph}>
        <RideIcon name={card.glyph} size={30} strokeWidth={1.7} />
      </span>
      <div className={styles.cardText}>
        <h3 className={styles.cardTitle}>{card.title}</h3>
        <p className={styles.cardBody}>{card.body}</p>
      </div>
      {(card.kicker !== null || card.next !== null) && (
        <div className={styles.cardAside}>
          {card.next !== null ? (
            <>
              <span className={styles.kickerLabel}>Next</span>
              <NextStep next={card.next} />
            </>
          ) : (
            <span className={styles.kicker}>{card.kicker}</span>
          )}
        </div>
      )}
      {card.progress !== null && (
        <span className={styles.cardProgress} aria-hidden="true">
          <span style={{ width: `${Math.min(1, Math.max(0, card.progress)) * 100}%` }} />
        </span>
      )}
    </div>
  )
}

/**
 * On a phone, what comes next as the step's name over its length and target; elsewhere the line as it always was ("Endurance" over "0:30 · 175 W"). The words are
 * in the DOM as one line, with the separators hidden by the phone's layout, so a figure and its unit never wrap apart.
 */
function NextStep({ next }: { next: string }) {
  const phone = usePhone()
  if (!phone) return <span className={styles.nextText}>{next}</span>
  const { name, detail } = splitNext(next)
  return (
    <span className={styles.nextText} data-testid="ride-next">
      <span className={styles.nextName}>{name}</span>
      {detail !== null && (
        <>
          <span className={styles.nextSeparator}> · </span>
          <span className={styles.nextDetail}>{detail}</span>
        </>
      )}
    </span>
  )
}

/**
 * The phone's sensor rows: cadence and heart rate over W/kg and calories, two to a row, each one a label and its
 * figure on one line, as on Hammy's board. A row with no source and no figure is not drawn (`visibleSensorTiles`).
 */
function SensorTiles({ model }: { model: RideModel }) {
  const shown = visibleSensorTiles(model)
  if (shown.length === 0) return null
  return (
    <div className={styles.sensors} data-count={shown.length}>
      {shown.includes('cadence') && <SensorRow label="Cadence" value={model.cadence.value} unit="rpm" note={model.cadence.note} />}
      {shown.includes('heartRate') && <SensorRow label="Heart rate" short="HR" value={model.heartRate.value} unit="bpm" note={model.heartRate.note} />}
      {shown.includes('wattsPerKilogram') && <SensorRow label="W/kg" value={model.wattsPerKilogram.value} note={model.wattsPerKilogram.note} />}
      {shown.includes('calories') && <SensorRow label="Calories" value={model.calories.value} unit="kcal" note={model.calories.note} />}
    </div>
  )
}

/** A sensor on the board of an iPad or a computer's phone-sized window: its label, its figure or why there is none, and where the reading comes from under it. */
function SensorTile({ label, value, unit, note }: { label: string; value: string | null; unit?: string; note: string }) {
  return (
    <div className={styles.sensor}>
      <p className={styles.sensorLabel}>{label}</p>
      <p className={styles.sensorValue}>
        {value === null ? (
          <span className={styles.sensorNone}>{note}</span>
        ) : (
          <>
            <span>{value}</span>
            {unit !== undefined && <span className={styles.sensorUnit}>{unit}</span>}
          </>
        )}
      </p>
      {value !== null && <p className={styles.sensorNote}>{note}</p>}
    </div>
  )
}

/**
 * A sensor's live figure on one row: the label at the leading edge, the figure at the trailing edge, or the note's
 * words where there is none. Where the reading comes from is under a tap for a moment, as on Hammy's board, and
 * is always there for a screen reader.
 */
function SensorRow({ label, short, value, unit, note }: { label: string; short?: string; value: string | null; unit?: string; note: string }) {
  const [peek, setPeek] = useState(false)
  useEffect(() => {
    if (!peek) return
    const handle = window.setTimeout(() => setPeek(false), 3000)
    return () => window.clearTimeout(handle)
  }, [peek])
  return (
    <div className={styles.sensor} onClick={() => setPeek((showing) => !showing)}>
      <p className={styles.sensorLabel}>
        <span className={short === undefined ? undefined : styles.longLabel}>{label}</span>
        {short !== undefined && (
          <span className={styles.shortLabel} aria-hidden="true">
            {short}
          </span>
        )}
      </p>
      <p className={styles.sensorValue}>
        {peek ? (
          <span className={styles.sensorNone}>{note}</span>
        ) : value === null ? (
          <span className={styles.sensorNone}>{note}</span>
        ) : (
          <>
            <span>{value}</span>
            {unit !== undefined && <span className={styles.sensorUnit}>{unit}</span>}
          </>
        )}
        {!peek && value !== null && <span className={styles.srOnly}>, {note}</span>}
      </p>
    </div>
  )
}

/** A free ride has no profile: the power read so far is drawn in its place, the highest reading just under the top. */
function PowerLine({ model }: { model: RideModel }) {
  const watts = model.powerTrace
  const step = Math.max(1, Math.ceil(watts.length / 400))
  const points = watts.filter((_, index) => index % step === 0)
  const top = Math.max(100, ...points) * 1.1
  const path = points.map((value, index) => `${index === 0 ? 'M' : 'L'}${points.length > 1 ? (index / (points.length - 1)) * 1000 : 0} ${100 - (value / top) * 100}`).join(' ')
  return (
    <div className={styles.timeline}>
      <div className={styles.timelinePlot} role="img" aria-label={points.length === 0 ? 'Power so far' : `Power so far, up to ${Math.round(top / 1.1)} watts`} data-testid="ride-power-line">
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          {points.length > 1 && <path d={path} fill="none" stroke="var(--accent)" strokeWidth={2} vectorEffect="non-scaling-stroke" />}
        </svg>
      </div>
    </div>
  )
}

/**
 * The whole workout to scale, a block per step in the colour of its zone, with a playhead. A tap on a step still to come names it.
 * With `axis` (a computer) it also has a time axis under it, the FTP as a dashed line and what is still ahead drawn lighter.
 */
function Timeline({ model, axis = false, ftpWatts = null }: { model: RideModel; axis?: boolean; ftpWatts?: number | null }) {
  const [peek, setPeek] = useState<string | null>(null)
  useEffect(() => {
    if (peek === null) return
    const handle = window.setTimeout(() => setPeek(null), 3000)
    return () => window.clearTimeout(handle)
  }, [peek])
  const { segments } = model
  const total = segments.reduce((end, segment) => Math.max(end, segment.start + segment.duration), 0)
  const ceiling = Math.max(1.25, ...segments.map((segment) => Math.max(segment.startIntensity, segment.endIntensity)))
  const state = model.state
  const heartRate = showsHeartRate(model.heartRateTrace, model.strapConnected)
  const legend = heartRate ? heartRateLegend(model.heartRateTrace) : null
  const label = model.timelineLabel === '' ? 'Workout profile' : model.timelineLabel
  const onTap = (event: PointerEvent<HTMLDivElement>): void => {
    if (state === null) return
    const box = event.currentTarget.getBoundingClientRect()
    const index = RideBoard.peek((event.clientX - box.left) / box.width, state, model.shown)
    if (index !== null) setPeek(model.board.peekText(index, state.intensityBias))
  }
  return (
    <div className={styles.timeline} data-heart-rate={heartRate ? '' : undefined}>
      <div
        className={styles.timelinePlot}
        role="img"
        aria-label={heartRate && state !== null ? `${label}; ${spokenHeartRate(model.heartRateTrace, state.elapsedSeconds)}` : label}
        onPointerUp={onTap}
        data-testid="ride-timeline"
      >
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          {segments.map((segment) => {
            const x = total > 0 ? (segment.start / total) * 1000 : 0
            const width = total > 0 ? (segment.duration / total) * 1000 : 0
            const from = 100 - (segment.startIntensity / ceiling) * 100
            const to = 100 - (segment.endIntensity / ceiling) * 100
            return <path key={segment.start} d={`M${x} 100 L${x} ${from} L${x + width} ${to} L${x + width} 100 Z`} fill={zoneFill(segment.zone)} opacity={0.9} />
          })}
        </svg>
        {heartRate && <HeartRateLine trace={model.heartRateTrace} shown={model.shown} total={total} elapsed={state?.elapsedSeconds ?? 0} />}
        {axis && <span className={styles.ahead} style={{ left: `${model.playhead * 100}%` }} aria-hidden="true" />}
        {axis && ftpWatts !== null && (
          <span className={styles.ftpLine} style={{ top: `${100 - 100 / ceiling}%` }} aria-hidden="true">
            <span>FTP {ftpWatts} W</span>
          </span>
        )}
        <span className={styles.playhead} style={{ left: `${model.playhead * 100}%` }} aria-hidden="true" />
      </div>
      {axis && total > 0 && (
        <p className={styles.axis} aria-hidden="true">
          {axisTicks(total).map((tick) => (
            <span key={tick} style={{ left: `${(tick / total) * 100}%` }}>
              {clock(tick)}
            </span>
          ))}
          <span data-end="">{clock(total)}</span>
        </p>
      )}
      <p className={styles.timelineCaption} data-testid="ride-timeline-caption">
        <span>{peek ?? model.board.workout.name}</span>
        {legend !== null && (
          <span className={styles.hrLegend} data-testid="ride-heart-rate-legend">
            <i aria-hidden="true" />
            {legend.title}
            {legend.figures !== null && <span>{legend.figures}</span>}
          </span>
        )}
        <span>{model.totalText}</span>
      </p>
    </div>
  )
}

/** The times marked under the profile: round steps from the start, leaving room for the total at the end. */
function axisTicks(total: number): number[] {
  const step = timeStep(total)
  const ticks: number[] = []
  for (let tick = 0; tick < total * 0.93; tick += step) ticks.push(tick)
  return ticks
}

/** The controls in the bottom reach zone: intensity − and + (gears in a free ride, none when they cannot shift), Pause, +1:00 and a hold to Skip. */
function Controls({ model, run, shift, extend, skip }: { model: RideModel; run: (command: RideControlCommand) => void; shift: (delta: number) => void; extend: () => void; skip: () => void }) {
  const { controls, gears } = model
  return (
    <div className={styles.controls}>
      {gears !== null ? (
        <div className={styles.intensityRow}>
          <button type="button" className={styles.control} aria-label="Shift to an easier gear" disabled={!gears.easier} onClick={() => shift(-1)} data-testid="ride-gear-down">
            <RideIcon name="minus" size={26} strokeWidth={2.4} />
          </button>
          <div className={styles.intensity} role="group" aria-label="Gear">
            <span className={styles.intensityValue} data-testid="ride-gear">
              {gears.text}
            </span>
          </div>
          <button type="button" className={styles.control} aria-label="Shift to a harder gear" disabled={!gears.harder} onClick={() => shift(1)} data-testid="ride-gear-up">
            <RideIcon name="plus" size={26} strokeWidth={2.4} />
          </button>
        </div>
      ) : model.freeRide ? null : (
      <div className={styles.intensityRow}>
        <button type="button" className={styles.control} aria-label="Decrease intensity" disabled={!controls.decrease} onClick={() => run('decreaseIntensity')} data-testid="ride-intensity-down">
          <RideIcon name="minus" size={26} strokeWidth={2.4} />
        </button>
        <div className={styles.intensity} role="group" aria-label="Intensity">
          <span className={styles.intensityLabel}>Intensity</span>
          <span className={styles.intensityValue} data-testid="ride-intensity">
            {model.intensityText}
          </span>
        </div>
        <button type="button" className={styles.control} aria-label="Increase intensity" disabled={!controls.increase} onClick={() => run('increaseIntensity')} data-testid="ride-intensity-up">
          <RideIcon name="plus" size={26} strokeWidth={2.4} />
        </button>
      </div>
      )}
      <div className={styles.actionRow}>
        <button type="button" className={styles.control} disabled={!controls.pause.enabled} onClick={() => run('pauseOrResume')} data-testid="ride-pause">
          <span className={styles.controlLabel}>
            <RideIcon name={controls.pause.paused ? 'play' : 'pause'} size={22} />
            <span>{controls.pause.paused ? 'Resume' : 'Pause'}</span>
          </span>
        </button>
        {!model.freeRide && (
          <button type="button" className={styles.control} disabled={!controls.extend} onClick={extend} aria-label="Add one minute to this step" data-testid="ride-extend">
            <span className={styles.controlLabel}>+1:00</span>
          </button>
        )}
        {!model.freeRide && <HoldButton title="Skip" subtitle="hold" hint="Hold to skip" icon={<RideIcon name="skip" size={22} />} disabled={!controls.skip} onHold={skip} />}
      </div>
    </div>
  )
}

/** "End the ride?": what has been ridden so far, and the one way to end it. Ending saves what was ridden. */
function EndSheet({ host, engine, model, onCancel }: { host: RideHost; engine: RideEngineView; model: RideModel; onCancel: () => void }) {
  // The training stress so far is read once, as the sheet opens.
  const stress = useMemo<Figure | null>(() => {
    const recorder = engine.recorder
    if (recorder?.isRecording !== true) return null
    const soFar = recorder.soFar() as StoredRide | undefined
    return soFar === undefined ? null : new RideSummaryMetrics(rideRecord(soFar)).trainingStressScore
  }, [engine])
  const summary = new RideEndSummary({
    recording: engine.recorder?.isRecording === true ? 'recording' : engine.recorder?.keepsUnfinishedRide === true ? 'keptUnfinished' : 'none',
    waitingForPedalling: engine.waitingForPedalling,
    elapsedSeconds: model.state?.elapsedSeconds ?? 0,
    stepIndex: model.state?.stepIndex ?? null,
    workout: engine.workout,
    stress,
    kilocalories: engine.energy.kilocalories ?? null,
    offersCoolDown: engine.coolDownStep !== undefined,
    deviceName: 'device',
  })
  const actions: SheetAction[] = []
  if (engine.coolDownStep !== undefined) {
    actions.push({
      label: 'Start cool-down',
      onSelect: () => {
        engine.startCoolDown()
        onCancel()
      },
    })
  }
  actions.push({ label: summary.endTitle, onSelect: () => void host.end() })
  return <ActionSheet title="End the ride?" message={summary.message} actions={actions} cancelLabel="Keep riding" onCancel={onCancel} />
}
