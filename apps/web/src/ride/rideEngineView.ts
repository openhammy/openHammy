// What the ride screens read from the engine, and the few things they ask of it. `RideEngine` is one;
// the screens' tests use a fake that implements the same interface, so no test needs a clock, a
// Bluetooth adapter or a journal to show a state.

import type { LibraryWorkout } from '@openhammy/domain/libraryWorkout'
import type { RideEnergy } from '@openhammy/ride/energy'
import type { FreeEffortRelease, ErgRideControl } from '@openhammy/ride/erg'
import type { HeartRateTrace } from '@openhammy/ride/heartRateTrace'
import type { GearState, Signal, RideFtp } from '@openhammy/ride/engine'
import type { Capabilities } from '@openhammy/ride/ftms'
import type { RideRecorder, RideSource } from '@openhammy/ride/recorder'
import type { ReadOnlyRideDriver, RideSnapshot } from '@openhammy/ride/runtime'
import type { CadenceSource, SensorReadings, SensorRole } from '@openhammy/ride/sensors'

/** The trainer and sensors as the screens read them: a subset of `WebBluetoothSensors`. */
export interface RideSensorsView {
  readonly trainerConnected: boolean
  readonly readings: SensorReadings
  readonly cadenceSource: CadenceSource | undefined
  readonly trainerReportsCadence: boolean
  readonly capabilities: Capabilities
  /** Why trainer control is failing right now, or undefined. */
  readonly controlFailure: string | undefined
  readonly changes: Signal<void>
  isConnected(role: SensorRole): boolean
  pairedName(role: SensorRole): string | undefined
  stateOf(role: SensorRole): string
}

export interface RideEngineView {
  readonly workout: LibraryWorkout
  readonly ftp: RideFtp | null
  readonly source: RideSource
  /** Fires after every turn that may have changed what is below. */
  readonly changes: Signal<void>
  readonly snapshot: RideSnapshot | null
  readonly error: string | null
  readonly recorder: Pick<RideRecorder, 'rideID' | 'isRecording' | 'isSaved' | 'keepsUnfinishedRide' | 'failure' | 'soFar'> | null
  readonly erg: ErgRideControl | null
  readonly freeEffortRelease: FreeEffortRelease
  readonly energy: Pick<RideEnergy, 'kilocalories'>
  /** The heart rate read so far, for the line over the profile. */
  readonly heartRateTrace: HeartRateTrace
  /** The power read each second so far, for a free ride's line. */
  readonly powerTrace: readonly number[]
  readonly controlsResistance: boolean
  readonly waitingForPedalling: boolean
  readonly inFreeEffort: boolean
  readonly coolDownStep: number | undefined
  /** The virtual gear, while the rider sets the resistance and can shift; undefined otherwise. */
  readonly gearState: GearState | undefined
  readonly enteredSteps: number[]
  /** Runs one of the rider's actions on the workout (pause, skip, extend, intensity…). */
  perform(action: (driver: ReadOnlyRideDriver) => RideSnapshot): void
  /** Shifts virtual gears: negative is easier, positive harder. */
  shiftGear(delta: number): void
  startCoolDown(): void
  /** Saves the ride so far and releases the trainer. */
  savePartialRide(): void
  /** Ends the ride for good: stops everything and releases the trainer. */
  end(): void
  /** Brings the clock and the readings up to date, as on return to the foreground. */
  refresh(): void
}
