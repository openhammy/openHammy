import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { type Rider, type Slot, emptyDetails, newWeightEntry, withGoals, withWeight } from '@openhammy/domain'
import { parseRideDetail } from '@openhammy/domain/rideRows'
import { App } from '../App'
import { AppContext } from '../app-context'
import { AccountStore } from '../auth/accountStore'
import { FakeBackend } from '../auth/fakeBackend'
import { FakeHistory } from '../history/fakeHistory'
import { loadBundledCatalog } from '../library/bundledCatalog'
import { FakeLibrary } from '../library/fakeLibrary'
import { LibraryProvider } from '../library/LibraryProvider'
import { FakePlan } from '../plan/fakePlan'
import { PlanProvider } from '../plan/PlanProvider'
import { applyPlatform } from '../platform'
import { testProfileServices } from '../profile/testServices'
import { inMemoryRiderMemory } from '../riders/memory'
import '../styles/screenStyles'
import '../styles/app.css'
import endedEarlyRow from '../../../../packages/domain/src/fixtures/rides/ended-early.row.json'
import endedEarlySamples from '../../../../packages/domain/src/fixtures/rides/ended-early.samples.json.gz?inline'
import intervalsRow from '../../../../packages/domain/src/fixtures/rides/structured-intervals.row.json'
import intervalsSamples from '../../../../packages/domain/src/fixtures/rides/structured-intervals.samples.json.gz?inline'
import rampRow from '../../../../packages/domain/src/fixtures/rides/ramp-without-ftp.row.json'
import rampSamples from '../../../../packages/domain/src/fixtures/rides/ramp-without-ftp.samples.json.gz?inline'
import { FakeStrava } from '../strava/fakeStrava'

// The screens page (screens.html): development only, never built into the app. It runs the whole app on
// in-memory data so the screens the server can't show yet (rides) and the ones a person passes through once
// (sign-in, who's riding, a splash) can be put on the screen, in each look, by the screenshot pass. It
// reads `?state=` (starting, loadingRiders, ridersFailed, signedOut, createHousehold, createRider, chooseRider,
// app: the default), `?riders=` (how many riders the household has) and `?rides=` (0 for an empty History).

const params = new URLSearchParams(window.location.search)
const state = params.get('state') ?? 'app'
const riderCount = Math.min(8, Math.max(1, Number(params.get('riders') ?? '2')))
const withRides = params.get('rides') !== '0'

applyPlatform(document, navigator)

const names = ['Anna', 'Ben', 'Carla', 'Dev', 'Eli', 'Fay', 'Gus', 'Hana']
const riders: Rider[] = Array.from({ length: riderCount }, (_, index) => ({ id: `rider-${index + 1}`, slot: (index + 1) as Slot, name: names[index]! }))

const day = 24 * 60 * 60 * 1000
const now = Date.now()

async function bytes(url: string): Promise<Uint8Array> {
  return new Uint8Array(await (await fetch(url)).arrayBuffer())
}

async function seedRides(history: FakeHistory, profileId: string): Promise<void> {
  const fixtures = [
    { row: endedEarlyRow, samples: endedEarlySamples, id: 'ride-1', daysAgo: 1 },
    { row: intervalsRow, samples: intervalsSamples, id: 'ride-2', daysAgo: 3 },
    { row: rampRow, samples: rampSamples, id: 'ride-3', daysAgo: 10 },
    { row: intervalsRow, samples: intervalsSamples, id: 'ride-4', daysAgo: 12 },
  ]
  for (const fixture of fixtures) {
    const row: Record<string, unknown> = { ...fixture.row, id: fixture.id, profile_id: profileId, started_at: new Date(now - fixture.daysAgo * day).toISOString(), summary: fixture.row.summary }
    const ride = parseRideDetail(row)
    history.add(profileId, ride)
    if (ride.samplesPath !== null) history.objects.set(ride.samplesPath, await bytes(fixture.samples))
  }
}

const backend = new FakeBackend()
backend.ridersByHousehold.set(backend.householdId, state === 'createRider' ? [] : riders)
if (state !== 'createHousehold') backend.password = 'a household password'
if (state !== 'signedOut' && state !== 'createHousehold') backend.session = { id: backend.householdId }
if (state === 'loadingRiders') backend.holdRiders = new Promise(() => undefined)
if (state === 'ridersFailed') backend.failNext.set('fetchRiders', new (await import('../auth/backend')).BackendError('network'))

const memory = inMemoryRiderMemory(state === 'chooseRider' ? {} : { [backend.householdId]: 'rider-1' })
const store = new AccountStore({ backend, memory })
if (state !== 'starting') void store.start()

const history = new FakeHistory()
if (withRides) await Promise.all(riders.map((rider) => seedRides(history, rider.id)))

const profile = testProfileServices()
for (const rider of riders) {
  profile.backend.rows.set(rider.id, {
    revision: 3,
    details: withGoals(withWeight(emptyDetails, newWeightEntry(72, '2026-09-01T08:00:00.000000Z', 'w1')), ['raise_ftp', 'climb_better']),
  })
  profile.backend.ftp.set(rider.id, [
    { id: 'f1', date: '2026-03-01T08:00:00.000000Z', watts: 220 },
    { id: 'f2', date: '2026-09-01T08:00:00.000000Z', watts: 250 },
  ])
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppContext.Provider value={{ store, history, profile: profile.services, strava: new FakeStrava() }}>
      <LibraryProvider services={{ backend: new FakeLibrary(), loadCatalog: loadBundledCatalog }}>
        <PlanProvider services={{ backend: new FakePlan() }}>
          <App />
        </PlanProvider>
      </LibraryProvider>
    </AppContext.Provider>
  </StrictMode>,
)
