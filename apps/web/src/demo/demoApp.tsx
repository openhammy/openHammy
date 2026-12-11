import { type ReactNode, StrictMode } from 'react'
import { parseRideDetail } from '@openhammy/domain/rideRows'
import { MemoryJournalStorage } from '@openhammy/ride/journalStorage'
import { App } from '../App'
import { AppContext, type AppServices } from '../app-context'
import { AccountStore } from '../auth/accountStore'
import { loadBundledCatalog } from '../library/bundledCatalog'
import { LibraryProvider } from '../library/LibraryProvider'
import { PlanProvider } from '../plan/PlanProvider'
import { createProfileServices } from '../profile/services'
import { RideHostProvider } from '../ride/RideProvider'
import { RideOutbox } from '../ride/rideOutbox'
import { RideUploader, type RideUploadApi, type UploadAnswer } from '../ride/rideUploader'
import { inMemoryRiderMemory } from '../riders/memory'
import { syncPulse } from '../sync/pulse'
import { startUploading } from '../sync/startUploading'
import { DemoBar } from './DemoBar'
import { type DemoRoom, createDemoRideHost, createDemoRoom } from './demoRide'
import { type DemoWorld, demoRiders } from './demoWorld'

/** "Uploads" a finished ride to the demo's in-memory History, as the server would store it. */
export class DemoRideUpload implements RideUploadApi {
  private readonly samples = new Map<string, Uint8Array>()

  constructor(private readonly world: DemoWorld) {}

  putSamples(profileId: string, rideId: string, bytes: Uint8Array): Promise<UploadAnswer> {
    this.samples.set(`${profileId}/${rideId}`, bytes)
    return Promise.resolve('ok')
  }

  putRide(profileId: string, rideId: string, row: Record<string, unknown>): Promise<UploadAnswer> {
    const bytes = this.samples.get(`${profileId}/${rideId}`)
    const path = `demo/${profileId}/${rideId}`
    const ride = parseRideDetail({ ...row, id: rideId, profile_id: profileId, ...(bytes === undefined ? {} : { samples_path: path }) })
    this.world.history.rides.set(
      profileId,
      [...(this.world.history.rides.get(profileId) ?? []).filter((candidate) => candidate.id !== ride.id), ride],
    )
    if (bytes !== undefined) this.world.history.objects.set(path, bytes)
    return Promise.resolve('ok')
  }
}

export interface Demo {
  readonly services: AppServices
  readonly room: DemoRoom
  readonly element: ReactNode
  /** Stops the clocks the demo started. */
  stop(): void
}

/** Wires the app to a demo world: the same screens and stores as the real app, over the in-memory server and the made-up room. */
export function createDemo(world: DemoWorld, options: { room?: DemoRoom } = {}): Demo {
  const store = new AccountStore({ backend: world.backend, memory: inMemoryRiderMemory({ [world.backend.householdId]: demoRiders[0]!.id }) })
  const profile = createProfileServices(world.profile, world.system)
  const uploader: RideUploader = new RideUploader({
    outbox: new RideOutbox(new MemoryJournalStorage()),
    api: new DemoRideUpload(world),
    hold: () => host.busy,
  })
  const room = options.room ?? createDemoRoom()
  const host = createDemoRideHost(room, uploader)
  void store.start()
  startUploading(uploader, store)
  syncPulse.start()
  const services: AppServices = { store, history: world.history, profile, strava: world.strava, intervals: world.intervals }
  const element = (
    <StrictMode>
      <AppContext.Provider value={services}>
        <LibraryProvider services={{ backend: world.library, loadCatalog: loadBundledCatalog }}>
          <PlanProvider services={{ backend: world.plan }}>
            <RideHostProvider host={host}>
              <App />
            </RideHostProvider>
          </PlanProvider>
        </LibraryProvider>
      </AppContext.Provider>
      <DemoBar />
    </StrictMode>
  )
  return { services, room, element, stop: () => room.stop() }
}
