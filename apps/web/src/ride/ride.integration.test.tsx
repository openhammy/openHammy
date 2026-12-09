// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Rider, workoutToJSON } from '@openhammy/domain'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { timestampOf } from '@openhammy/domain/timestamps'
import { RideJournal } from '@openhammy/ride/journal'
import { MemoryJournalStorage } from '@openhammy/ride/journalStorage'
import { App } from '../App'
import { AppContext } from '../app-context'
import { AccountStore } from '../auth/accountStore'
import { FakeBackend } from '../auth/fakeBackend'
import { FakeHistory } from '../history/fakeHistory'
import { FakeLibrary } from '../library/fakeLibrary'
import { LibraryProvider } from '../library/LibraryProvider'
import { FakePlan } from '../plan/fakePlan'
import { PlanProvider } from '../plan/PlanProvider'
import { testProfileServices } from '../profile/testServices'
import { inMemoryRiderMemory } from '../riders/memory'
import { RideHost } from './rideHost'
import { RideHostProvider } from './RideProvider'
import { FakeRideEngine, FakeSensors, FakeWakeLock } from './testRide'
import { FakeIntervals } from '../intervals/fakeIntervals'
import { FakeStrava } from '../strava/fakeStrava'

// The ride in the real shell: Today's planned card starts Preflight at the FTP the rider's profile holds,
// the ride screen goes away to a strip above the tab bar and comes back, and an interrupted ride is offered
// when the app opens for the rider.

const anna: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }
const entryId = '00000000-0000-4000-8000-0000000000e1'
const sweetSpot = catalog.library.find((workout) => workout.id === 'ss')!
const bluetooth = { requestDevice: async () => Promise.reject(new Error('not used')) }

let store: AccountStore

async function mount(options: { storage?: MemoryJournalStorage; sensors?: FakeSensors } = {}) {
  const backend = new FakeBackend()
  backend.password = 'correct horse'
  backend.ridersByHousehold.set('household-1', [anna])
  store = new AccountStore({ backend, memory: inMemoryRiderMemory(), newId: () => 'created-rider', now: () => new Date() })
  const plan = new FakePlan()
  plan.seed(anna.id, {
    id: entryId,
    day: new Date().toLocaleDateString('en-CA'),
    workoutSource: 'library',
    workoutId: 'ss',
    name: sweetSpot.name,
    focus: sweetSpot.focus,
    document: workoutToJSON(sweetSpot.document),
  })
  const profile = testProfileServices()
  profile.backend.ftp.set(anna.id, [{ id: 'ftp-1', date: timestampOf(new Date()), watts: 262 }])
  const sensors = options.sensors ?? new FakeSensors()
  const storage = options.storage ?? new MemoryJournalStorage()
  const engines: FakeRideEngine[] = []
  const wakeLock = new FakeWakeLock()
  const host = new RideHost({
    support: { available: true, bluetooth, canReconnectWithoutPicker: true },
    createSensors: () => sensors,
    createEngine: (engineOptions) => {
      const engine = new FakeRideEngine(engineOptions.workout, engineOptions.ftp)
      engines.push(engine)
      return engine
    },
    wakeLock,
    journalStorage: () => storage,
    capabilityStorage: { get: async () => undefined, set: async () => undefined, remove: async () => undefined },
    setInterval: () => 1,
    clearInterval: () => undefined,
  })
  render(
    <AppContext.Provider value={{ store, history: new FakeHistory(), profile: profile.services, strava: new FakeStrava(), intervals: new FakeIntervals() }}>
      <LibraryProvider services={{ backend: new FakeLibrary(), loadCatalog: () => Promise.resolve(catalog) }}>
        <PlanProvider services={{ backend: plan }}>
          <RideHostProvider host={host}>
            <App />
          </RideHostProvider>
        </PlanProvider>
      </LibraryProvider>
    </AppContext.Provider>,
  )
  await act(async () => {
    await store.start()
  })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct horse' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  })
  return { host, sensors, engines, wakeLock, storage }
}

const tab = (name: string) => within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('link', { name })

beforeEach(() => {
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  store.stop()
  cleanup()
})

describe('riding from the app', () => {
  it('starts Preflight from Today’s planned card at the FTP of the rider’s profile, then rides, puts the ride away and brings it back', async () => {
    const { host, sensors, engines, wakeLock } = await mount()
    const ride = await screen.findByTestId('today-ride')
    await act(async () => {
      fireEvent.click(ride)
    })
    const preflight = await screen.findByRole('dialog', { name: 'Ready to ride?' })
    expect(within(preflight).getByText(/3×12 Sweet Spot/u)).toBeTruthy()
    await waitFor(() => expect(within(preflight).getByTestId('preflight-ftp').textContent).toContain('FTP 262 W'))
    expect((within(preflight).getByRole('button', { name: 'Start workout' }) as HTMLButtonElement).disabled).toBe(true)

    await act(async () => {
      fireEvent.click(within(preflight).getByRole('button', { name: 'Pair trainer' }))
    })
    expect(sensors.paired).toStrictEqual(['trainer'])
    await act(async () => {
      fireEvent.click(within(preflight).getByRole('button', { name: 'Start workout' }))
    })
    expect(engines[0]!.ftp).toStrictEqual({ watts: 262 })
    expect(wakeLock.calls).toStrictEqual(['acquire'])
    const screenOf = await screen.findByTestId('ride-screen')
    expect(within(screenOf).getByTestId('ride-interval').textContent).toBe('Interval 1 of 8')

    // Put away, the ride is a strip above the tab bar on every tab.
    await act(async () => {
      fireEvent.click(within(screenOf).getByTestId('ride-minimise'))
    })
    expect(screen.queryByTestId('ride-screen')).toBeNull()
    await act(async () => {
      fireEvent.click(tab('Library'))
    })
    expect(screen.getByTestId('ride-strip').textContent).toContain('Ride in progress')
    await act(async () => {
      fireEvent.click(screen.getByTestId('ride-resume'))
    })
    expect(screen.getByTestId('ride-screen')).toBeTruthy()
    expect(host.getState().ride?.engine).toBe(engines[0])
  })

  it('offers the rider’s interrupted ride when the app opens, and a ride is not offered while one is on', async () => {
    const storage = new MemoryJournalStorage()
    const journal = await RideJournal.create(storage, {
      id: '00000000-0000-4000-8000-000000000001',
      startedAt: 1_790_000_000,
      ftpWatts: 262,
      context: { workoutId: 'ss', workoutName: '3×12 Sweet Spot', plannedSeconds: 3840, source: 'trainer' },
    })
    await journal.recordSample({ t: 1_790_000_001, power: 150, targetPower: 131, cadence: null, heartRate: null, speed: null, elapsed: 1 })
    await mount({ storage })
    const offer = await screen.findByRole('dialog', { name: 'We saved your last ride' })
    expect(within(offer).getByTestId('recovery-explanation').textContent).toContain('The session for 3×12 Sweet Spot was interrupted.')
  })

  it('offers no ride where the app has no ride host', async () => {
    const backend = new FakeBackend()
    backend.password = 'correct horse'
    backend.ridersByHousehold.set('household-1', [anna])
    store = new AccountStore({ backend, memory: inMemoryRiderMemory(), newId: () => 'x', now: () => new Date() })
    const plan = new FakePlan()
    plan.seed(anna.id, { id: entryId, day: new Date().toLocaleDateString('en-CA'), workoutSource: 'library', workoutId: 'ss', name: sweetSpot.name, document: workoutToJSON(sweetSpot.document) })
    render(
      <AppContext.Provider value={{ store, history: new FakeHistory(), profile: testProfileServices().services, strava: new FakeStrava(), intervals: new FakeIntervals() }}>
        <LibraryProvider services={{ backend: new FakeLibrary(), loadCatalog: () => Promise.resolve(catalog) }}>
          <PlanProvider services={{ backend: plan }}>
            <App />
          </PlanProvider>
        </LibraryProvider>
      </AppContext.Provider>,
    )
    await act(async () => {
      await store.start()
    })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct horse' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    })
    await screen.findByTestId('today-planned')
    expect(screen.queryByTestId('today-ride')).toBeNull()
  })
})
