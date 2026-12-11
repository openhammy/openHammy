import type { ReactNode } from 'react'
import { AppContext } from '../app-context'
import { AccountStore } from '../auth/accountStore'
import { FakeBackend } from '../auth/fakeBackend'
import { FakeHistory } from '../history/fakeHistory'
import { type TestProfileServices, testProfileServices } from '../profile/testServices'
import { inMemoryRiderMemory } from '../riders/memory'
import { FakePlan } from './fakePlan'
import { PlanProvider } from './PlanProvider'
import { FakeIntervals } from '../intervals/fakeIntervals'
import { FakeStrava } from '../strava/fakeStrava'

/** Test support: what a screen that reads the plan needs around it (the app context with a fake History, and the plan's provider with a fake backend). */
export function PlanTestProviders({
  plan = new FakePlan(),
  history = new FakeHistory(),
  profile = testProfileServices(),
  intervals = new FakeIntervals(),
  children,
}: {
  plan?: FakePlan
  history?: FakeHistory
  /** Profile's services with an in-memory server. */
  profile?: TestProfileServices
  /** The intervals.icu port, for a test that looks at what the Plan asked of it. */
  intervals?: FakeIntervals
  children: ReactNode
}) {
  const store = new AccountStore({ backend: new FakeBackend(), memory: inMemoryRiderMemory() })
  return (
    <AppContext.Provider value={{ store, history, profile: profile.services, strava: new FakeStrava(), intervals }}>
      <PlanProvider services={{ backend: plan }}>{children}</PlanProvider>
    </AppContext.Provider>
  )
}
