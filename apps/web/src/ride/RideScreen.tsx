import { type CSSProperties, type KeyboardEvent, type PointerEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import { rideRecord, type StoredRide } from '@openhammy/ride/journal'
import { RideSummaryMetrics, type Figure } from '@openhammy/ride/summary'
import { zoneFill } from '../library/ProfileChart'
import { ActionSheet, type SheetAction } from '../ui/sheet/ActionSheet'
import { useModalDialog, useSheetHistory } from '../ui/sheet/overlay'
import { RideIcon } from './glyphs'
import { HoldButton } from './HoldButton'
import { RideBoard, RideEndSummary, targetQualifierLabel } from './rideBoard'
import { type RideBoardFit, powerScale, timelineScale } from './rideBoardFit'
import { applyControl, type RideControlCommand } from './rideControls'
import { type RideModel, rideModelOf } from './rideModel'
import type { ActiveRide, RideHost } from './rideHost'
import type { RideEngineView } from './rideEngineView'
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

/** How far a drag on the grabber has to go, in pixels, before the ride screen puts itself away. */
const minimiseDistance = 90

/**
 * The ride: a full-screen cover over the app with a grabber and a ⌄ that put it away as a strip above
 * the tab bar (the ride goes on). Everything it shows is read from the engine; every control sits in the
 * bottom reach zone at 44 pt or more. Ending asks first, with what has been ridden. It is a modal
 * `<dialog>`, so the page under it is inert, and Escape or Android's back put it away rather than end it.
 */
export function RideScreen({ host, ride }: { host: RideHost; ride: ActiveRide }) {
  const { engine, request } = ride
  const sensors = host.sensors
  const dialog = useRef<HTMLDialogElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const [confirmingEnd, setConfirmingEnd] = useState(false)
  const id = useModalDialog(dialog, panel, 'panel', () => host.minimise())
  useSheetHistory(id, () => host.minimise())

  const model = rideModelOf(engine, sensors, ride.figures, performance.now() / 1000)
  const state = model.state

  const run = (command: RideControlCommand): void => {
    if (state === null) return
    engine.perform((driver) => applyControl(command, driver, state))
  }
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
    } else if (event.key === 'ArrowLeft' && model.controls.decrease) {
      event.preventDefault()
      run('decreaseIntensity')
    } else if (event.key === 'ArrowRight' && model.controls.increase) {
      event.preventDefault()
      run('increaseIntensity')
    } else if (event.key === '.' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      end()
    }
  }

  return (
    <dialog ref={dialog} className={styles.root} aria-modal="true" aria-labelledby={titleId} onKeyDown={onKey} data-testid="ride-screen">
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

        <div className={styles.scroll}>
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
              <div className={styles.pair}>
                <TargetTile model={model} />
                <LeftInStepTile model={model} />
              </div>
            </section>
            <section className={styles.secondary} aria-label="Status">
              <StateCard status={model.status} />
              <div className={styles.sensors}>
                <SensorTile label="Cadence" value={model.cadence.value} unit="rpm" note={model.cadence.note} />
                <SensorTile label="Heart rate" value={model.heartRate.value} unit="bpm" note={model.heartRate.note} />
                <SensorTile label="W/kg" value={model.wattsPerKilogram.value} note={model.wattsPerKilogram.note} />
                <SensorTile label="Calories" value={model.calories.value} unit="kcal" note={model.calories.note} />
              </div>
              {model.messages.length > 0 && (
                <ul className={styles.messages} aria-label="Messages">
                  {model.messages.map((message) => (
                    <li key={message.text} style={toneStyle(message.tone)} data-testid={message.identifier ?? undefined}>
                      {message.text}
                    </li>
                  ))}
                </ul>
              )}
              <Timeline model={model} />
            </section>
          </div>
        </div>

        <Controls model={model} run={run} extend={extend} skip={skip} />
      </div>

      {confirmingEnd && <EndSheet host={host} engine={engine} model={model} onCancel={() => setConfirmingEnd(false)} />}
    </dialog>
  )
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
              <span className={styles.nextText}>{card.next}</span>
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

/** The whole workout to scale, a block per step in the colour of its zone, with a playhead. A tap on a step still to come names it. */
function Timeline({ model }: { model: RideModel }) {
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
  const onTap = (event: PointerEvent<HTMLDivElement>): void => {
    if (state === null) return
    const box = event.currentTarget.getBoundingClientRect()
    const index = RideBoard.peek((event.clientX - box.left) / box.width, state, model.shown)
    if (index !== null) setPeek(model.board.peekText(index, state.intensityBias))
  }
  return (
    <div className={styles.timeline}>
      <div
        className={styles.timelinePlot}
        role="img"
        aria-label={model.timelineLabel === '' ? 'Workout profile' : model.timelineLabel}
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
        <span className={styles.playhead} style={{ left: `${model.playhead * 100}%` }} aria-hidden="true" />
      </div>
      <p className={styles.timelineCaption} data-testid="ride-timeline-caption">
        <span>{peek ?? model.board.workout.name}</span>
        <span>{model.totalText}</span>
      </p>
    </div>
  )
}

/** The controls in the bottom reach zone: intensity − and +, Pause, +1:00 and a hold to Skip. */
function Controls({ model, run, extend, skip }: { model: RideModel; run: (command: RideControlCommand) => void; extend: () => void; skip: () => void }) {
  const { controls } = model
  return (
    <div className={styles.controls}>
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
      <div className={styles.actionRow}>
        <button type="button" className={styles.control} disabled={!controls.pause.enabled} onClick={() => run('pauseOrResume')} data-testid="ride-pause">
          <span className={styles.controlLabel}>
            <RideIcon name={controls.pause.paused ? 'play' : 'pause'} size={22} />
            <span>{controls.pause.paused ? 'Resume' : 'Pause'}</span>
          </span>
        </button>
        <button type="button" className={styles.control} disabled={!controls.extend} onClick={extend} aria-label="Add one minute to this step" data-testid="ride-extend">
          <span className={styles.controlLabel}>+1:00</span>
        </button>
        <HoldButton title="Skip" subtitle="hold" hint="Hold to skip" icon={<RideIcon name="skip" size={22} />} disabled={!controls.skip} onHold={skip} />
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
