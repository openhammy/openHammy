// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { App } from '../App'
import { AppContext } from '../app-context'
import { AccountStore } from '../auth/accountStore'
import { FakeBackend } from '../auth/fakeBackend'
import type { Rider } from '@openhammy/domain'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { FakeHistory } from '../history/fakeHistory'
import { FakeLibrary } from '../library/fakeLibrary'
import { LibraryProvider } from '../library/LibraryProvider'
import { FakePlan } from '../plan/fakePlan'
import { PlanProvider } from '../plan/PlanProvider'
import { testProfileServices } from '../profile/testServices'
import { inMemoryRiderMemory } from '../riders/memory'
import { FakeIntervals } from '../intervals/fakeIntervals'
import { FakeStrava } from '../strava/fakeStrava'

// The navigation stack in the real shell: each section's tab brings back the screen it was left on,
// the tab of the section on show goes back to its first screen, and a pushed screen's Back says where it goes.

const anna: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }
let store: AccountStore

async function mountSignedIn(): Promise<void> {
  const backend = new FakeBackend()
  backend.password = 'correct horse'
  backend.ridersByHousehold.set('household-1', [anna])
  store = new AccountStore({ backend, memory: inMemoryRiderMemory(), newId: () => 'created-rider', now: () => new Date('2026-10-30T10:00:00Z') })
  render(
    <AppContext.Provider value={{ store, history: new FakeHistory(), profile: testProfileServices().services, strava: new FakeStrava(), intervals: new FakeIntervals() }}>
      <LibraryProvider services={{ backend: new FakeLibrary(), loadCatalog: () => Promise.resolve(catalog) }}>
        <PlanProvider services={{ backend: new FakePlan() }}>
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
}

const tab = (name: string) => within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('link', { name })

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    fireEvent.click(element)
  })
}

beforeEach(() => {
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  store.stop()
  cleanup()
})

describe('the navigation stack', () => {
  it('brings a section back on the screen it was left on, and its tab again goes to the first screen', async () => {
    await mountSignedIn()
    await click(tab('Library'))
    await click(await screen.findByRole('link', { name: /3×12 Sweet Spot/u }))
    expect(window.location.pathname).toBe('/library/workout/ss')

    await click(tab('Plan'))
    expect(window.location.pathname).toBe('/plan')
    await click(tab('Library'))
    expect(window.location.pathname).toBe('/library/workout/ss')
    expect(tab('Library').getAttribute('aria-current')).toBe('page')

    await click(tab('Library'))
    expect(window.location.pathname).toBe('/library')
  })

  it('gives a pushed screen a Back named after the screen under it, which the shell knows about', async () => {
    await mountSignedIn()
    await click(tab('Library'))
    expect(document.querySelector('.app')?.hasAttribute('data-has-back')).toBe(false)
    await click(await screen.findByRole('link', { name: /3×12 Sweet Spot/u }))
    const back = within(screen.getByRole('main')).getByRole('link', { name: 'Library' })
    expect(back.getAttribute('href')).toBe('/library')
    expect(back.hasAttribute('data-nav-back')).toBe(true)
    expect(document.querySelector('.app')?.hasAttribute('data-has-back')).toBe(true)

    await click(back)
    await waitFor(() => expect(window.location.pathname).toBe('/library'))
    expect(document.querySelector('.app')?.hasAttribute('data-has-back')).toBe(false)
  })
})
