import { durationLabel } from '@openhammy/domain'
import { controllable, supportsFreeEffort } from '@openhammy/ride/ftms'
import type { SensorRole } from '@openhammy/ride/sensors'
import { ProfileChart } from '../library/ProfileChart'
import { safeSegments } from '../library/WorkoutCard'
import { navigate } from '../router'
import { Button } from '../ui/controls/Button'
import { Sheet } from '../ui/sheet/Sheet'
import { usePhone } from '../ui/useMediaQuery'
import { RideIcon, type RideIconName } from './glyphs'
import { type Check, type CheckAction, type Conditions, type Device, type FtpCondition, preflightChecks } from './preflightChecks'
import { type Row, rowOf, verdictLine } from './preflightPresentation'
import styles from './preflight.module.css'
import type { RideHost, RideHostState, RideRequest, RideSensors } from './rideHost'
import type { RiderFigures } from './rideModel'

/** The paired device of a role as the checks know it. */
function deviceOf(sensors: RideSensors, role: SensorRole): Device {
  const name = sensors.pairedName(role)
  if (name === undefined) return { kind: 'notPaired' }
  return sensors.isConnected(role) ? { kind: 'connected', name } : { kind: 'paired', name }
}

/** What the app knows about the devices and the rider right now, read from the sensors and the profile. */
export function conditionsOf(sensors: RideSensors | null, ftp: Conditions['ftp']): Conditions {
  if (sensors === null) {
    return {
      trainer: { kind: 'notPaired' },
      trainerControllable: false,
      trainerReleasesFreeEffort: true,
      trainerMaximumWatts: null,
      cadenceReported: false,
      canPairCadenceSensor: false,
      heartRate: { kind: 'notPaired' },
      heartRateBpm: null,
      shifter: { kind: 'notPaired' },
      shifterNote: null,
      ftp,
    }
  }
  const { capabilities } = sensors
  const connected = sensors.trainerConnected
  return {
    trainer: deviceOf(sensors, 'trainer'),
    trainerControllable: connected && controllable(capabilities),
    trainerReleasesFreeEffort: supportsFreeEffort(capabilities),
    trainerMaximumWatts: capabilities.range?.maximum ?? null,
    cadenceReported: sensors.reportsCadence,
    canPairCadenceSensor: sensors.supported,
    heartRate: deviceOf(sensors, 'heartRate'),
    heartRateBpm: sensors.readings.heartRate ?? null,
    shifter: deviceOf(sensors, 'shifter'),
    shifterNote: sensors.shifterNote ?? null,
    ftp,
  }
}

/** The role of the device a check's action pairs or connects. */
function roleOf(check: Check): SensorRole | null {
  switch (check.kind) {
    case 'trainer':
      return 'trainer'
    case 'heartRate':
      return 'heartRate'
    case 'noCadenceSource':
      return 'cadence'
    case 'shifter':
      return 'shifter'
    default:
      return null
  }
}

const rowGlyphs: Record<string, { glyph: RideIconName; tint: string }> = {
  'preflight-trainer': { glyph: 'bike', tint: 'var(--tint-red)' },
  'free-effort-unsupported': { glyph: 'warning', tint: 'var(--tint-orange)' },
  'preflight-ftp': { glyph: 'bolt', tint: 'var(--tint-red)' },
  'ramp-test-without-ftp': { glyph: 'bolt', tint: 'var(--tint-gray)' },
  'preflight-heart-rate': { glyph: 'heart', tint: 'var(--tint-pink)' },
  'preflight-above-max': { glyph: 'warning', tint: 'var(--tint-orange)' },
  'preflight-cadence': { glyph: 'cadence', tint: 'var(--tint-teal)' },
  'preflight-shifter': { glyph: 'cadence', tint: 'var(--tint-teal)' },
}

/**
 * "Ready to ride?": a sheet over the screen the ride was started from, with what the ride depends on
 * (a trainer, an FTP, optionally a heart rate strap and a cadence sensor), each with the one thing to
 * do about it, and Start workout once nothing blocks. Pairing opens the browser's chooser, which only a
 * tap can do; a paired device comes back without it where the browser allows.
 */
export function PreflightSheet({
  host,
  state,
  request,
  ftp,
  figures,
  ftpLoading,
  riderName,
}: {
  host: RideHost
  state: RideHostState
  request: RideRequest
  /** The rider's current FTP and the day it was set; null when none was entered. */
  ftp: FtpCondition | null
  /** The rider's weight and unit, for the board's W/kg. */
  figures: RiderFigures
  /** The rider's profile is still loading, so an FTP that isn't there yet isn't missing. */
  ftpLoading: boolean
  /** Named when two riders share the device. */
  riderName: string | null
}) {
  const phone = usePhone()
  const { support } = state
  const sensors = support.available ? host.sensors : null
  const { workout } = request

  // Read on every render: the host re-renders this when a device or a reading changes.
  const conditions = conditionsOf(sensors, ftp)
  const preflight = preflightChecks(workout.document, workout.id, conditions)
  const verdict = verdictLine(preflight.checks)
  const devices = {
    trainerState: sensors?.stateOf('trainer') ?? null,
    cadenceSensor: sensors?.pairedName('cadence') ?? null,
    cadenceSensorConnected: sensors?.isConnected('cadence') ?? false,
  }
  const rows = preflight.checks.map((check) => ({ check, row: rowOf(check, devices) }))
  const canStart = support.available && preflight.canStart && !ftpLoading
  const problem = sensors?.bluetoothProblem

  const act = (check: Check, action: CheckAction): void => {
    if (action === 'enter') {
      // The FTP is entered on Profile; the ride starts over from its button afterwards.
      host.closePreflight()
      navigate('/profile')
      return
    }
    const role = roleOf(check)
    if (role === null) return
    if (action === 'connect') void host.connect(role)
    else void host.pair(role)
  }

  return (
    <Sheet title="Ready to ride?" subtitle={phone ? undefined : `${workout.name} · ${durationLabel(workout)}`} onClose={() => host.closePreflight()} wide bodyClassName={styles.body ?? ''}>
      {phone ? (
        // Hammy's header: the workout's profile as a thumbnail beside its name and length.
        <div className={styles.workout}>
          <span className="ph-thumb" aria-hidden="true">
            <ProfileChart segments={safeSegments(workout, ftp?.watts ?? null)} label="Workout profile" decorative height={30} />
          </span>
          <span className={styles.workoutName}>{workout.name}</span>
          <span className={styles.workoutLength}>{durationLabel(workout)}</span>
        </div>
      ) : (
        <ProfileChart segments={safeSegments(workout, ftp?.watts ?? null)} label="Workout profile" decorative height={44} />
      )}

      {!support.available ? (
        <div className={`${styles.verdict} ${styles.blocks}`} role="alert" data-testid="preflight-unsupported">
          <span className={styles.verdictGlyph}>
            <RideIcon name="stop" size={26} />
          </span>
          <div>
            <p className={styles.verdictTitle}>Riding isn’t available in this browser</p>
            <p className={styles.verdictDetail}>{support.message}</p>
          </div>
        </div>
      ) : (
        <div className={`${styles.verdict} ${verdict.blocks ? styles.blocks : styles.ok}`} data-testid="preflight-verdict">
          <span className={styles.verdictGlyph}>
            <RideIcon name={verdict.blocks ? 'stop' : 'check-seal'} size={26} />
          </span>
          <div>
            <p className={styles.verdictTitle}>{verdict.title}</p>
            <p className={styles.verdictDetail}>{verdict.detail}</p>
          </div>
        </div>
      )}

      {problem !== undefined && (
        <p className={styles.problem} role="status">
          {problem}
        </p>
      )}
      {state.pairingMessage !== null && (
        <p className={styles.problem} role="alert">
          {state.pairingMessage}
        </p>
      )}

      <ul className={styles.rows} aria-label="Checks">
        {rows.map(({ check, row }) => (
          <CheckRow
            key={row.identifier}
            row={row}
            busy={state.pairing !== null && state.pairing === roleOf(check)}
            disabled={!support.available || (state.pairing !== null && check.kind !== 'ftp')}
            onAct={(action) => act(check, action)}
          />
        ))}
      </ul>

      {riderName !== null && <p className={styles.footnote}>Riding as {riderName}. This ride is saved on this device.</p>}
      <p className={styles.footnote}>The screen stays on while you ride, and the ride keeps recording if you switch to another tab.</p>

      <div className={`${styles.actions}${phone ? ` ${styles.pinned}` : ''}`}>
        <Button
          className={styles.start}
          disabled={!canStart}
          onClick={() => host.start(ftp, figures)}
          data-testid="preflight-start"
        >
          Start workout
        </Button>
      </div>
    </Sheet>
  )
}

function CheckRow({ row, busy, disabled, onAct }: { row: Row; busy: boolean; disabled: boolean; onAct: (action: CheckAction) => void }) {
  const look = rowGlyphs[row.identifier] ?? { glyph: 'check-circle' as const, tint: 'var(--tint-gray)' }
  return (
    <li className={styles.row} data-testid={row.identifier}>
      <span className={styles.tile} style={{ background: look.tint }} aria-hidden="true">
        <RideIcon name={look.glyph} size={20} />
      </span>
      <span className={styles.text}>
        <span className={styles.title}>{row.title}</span>
        <span className={styles.detail}>{row.detail}</span>
      </span>
      {row.action !== null && (
        <button type="button" className={styles.rowAction} aria-label={row.action.accessibilityLabel} disabled={disabled || busy} onClick={() => onAct(row.action!.action)}>
          {busy ? 'Pairing…' : row.action.title}
        </button>
      )}
    </li>
  )
}
