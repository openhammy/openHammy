// The ride in the demo: the app's real ride host over the ride package's fake `navigator.bluetooth`, with a
// trainer that holds the watts the workout asks for, a heart rate strap and a cadence sensor. The host,
// the engine, ERG control and the recorder are the real ones; only the radio is made up.
import { FakeBluetooth, type FakeCadenceSensor, type FakeHeartRateStrap, type FakeTrainer } from '@openhammy/ride/fakeBluetooth'
import type { CapabilityStorage } from '@openhammy/ride/ftms'
import { type JournalStorage, MemoryJournalStorage } from '@openhammy/ride/journalStorage'
import { RideHost } from '../ride/rideHost'
import type { FinishedRides } from '../ride/finishedRides'

/** The sensors and trainer's keeping, in this page only: nothing about a paired device is stored in the browser. */
export class MemoryCapabilities implements CapabilityStorage {
  private readonly values = new Map<string, string>()
  get(key: string): Promise<string | undefined> {
    return Promise.resolve(this.values.get(key))
  }
  set(key: string, value: string): Promise<void> {
    this.values.set(key, value)
    return Promise.resolve()
  }
  remove(key: string): Promise<void> {
    this.values.delete(key)
    return Promise.resolve()
  }
}

export interface DemoRoom {
  readonly bluetooth: FakeBluetooth
  readonly trainer: FakeTrainer
  readonly strap: FakeHeartRateStrap
  readonly cadence: FakeCadenceSensor
  /** Stops the sensors moving. */
  stop(): void
}

/**
 * A room with a trainer, a heart rate strap and a cadence sensor in it. The trainer's power follows the ERG
 * target it was last told (a little of the legs' noise on top), heart rate follows the effort with a lag,
 * and cadence wanders around 88 rpm. `random` and `everyMs` are for the tests.
 */
export function createDemoRoom(options: { random?: () => number; setInterval?: (handler: () => void, ms: number) => unknown; clearInterval?: (handle: unknown) => void } = {}): DemoRoom {
  const random = options.random ?? Math.random
  const bluetooth = new FakeBluetooth()
  const trainer = bluetooth.addTrainer({ name: 'Demo trainer', id: 'demo-trainer' })
  const strap = bluetooth.addHeartRateStrap({ name: 'Demo heart rate strap', id: 'demo-strap', bpm: 96 })
  const cadence = bluetooth.addCadenceSensor({ name: 'Demo cadence sensor', id: 'demo-cadence', rpm: 88 })

  let watts = 0
  trainer.simulated.powerPacket = () => {
    // Without a target (free ride, or before ERG is granted) the rider spins easily at about 110 W.
    const target = trainer.simulated.heldWatts ?? 110
    watts += (target - watts) * 0.55
    const reading = Math.max(0, Math.round(watts * (1 + (random() - 0.5) * 0.05)))
    return [0x41, 0, reading & 0xff, reading >> 8]
  }
  const every = options.setInterval ?? ((handler, ms) => globalThis.setInterval(handler, ms))
  const clear = options.clearInterval ?? ((handle) => globalThis.clearInterval(handle as number))
  const handle = every(() => {
    const target = trainer.simulated.heldWatts ?? 110
    strap.bpm = Math.round(strap.bpm + (92 + Math.min(1.15, target / 250) * 85 - strap.bpm) * 0.04)
    cadence.rpm = Math.round(84 + random() * 9)
  }, 1000)
  trainer.startStreaming(0.5)
  strap.startStreaming(1)
  cadence.startStreaming(1)
  return { bluetooth, trainer, strap, cadence, stop: () => clear(handle) }
}

/** The app's ride host with the demo room as its Bluetooth. Rides are kept in memory for this page only. */
export function createDemoRideHost(room: DemoRoom, finishedRides: FinishedRides): RideHost {
  const journals = new Map<string, JournalStorage>()
  return new RideHost({
    document,
    finishedRides,
    capabilityStorage: new MemoryCapabilities(),
    support: { available: true, bluetooth: room.bluetooth, canReconnectWithoutPicker: false },
    journalStorage: (riderId) => {
      let storage = journals.get(riderId)
      if (storage === undefined) {
        storage = new MemoryJournalStorage()
        journals.set(riderId, storage)
      }
      return storage
    },
  })
}
