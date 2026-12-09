// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { App } from '../App'
import { AppContext } from '../app-context'
import { AccountStore } from '../auth/accountStore'
import { FakeBackend } from '../auth/fakeBackend'
import { HAMMY_LINK_SETTINGS, type Rider, emptyDetails, withGoals } from '@openhammy/domain'
import { FakeHistory } from '../history/fakeHistory'
import { FakePlan } from '../plan/fakePlan'
import { PlanProvider } from '../plan/PlanProvider'
import { inMemoryRiderMemory } from '../riders/memory'
import { type TestProfileServices, testProfileServices } from './testServices'
import { FakeIntervals } from '../intervals/fakeIntervals'
import { FakeStrava } from '../strava/fakeStrava'

// Profile on a phone (and an iPad in portrait): the compact layout, where each settings row pushes a screen.

const anna: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }
const ben: Rider = { id: 'rider-b', slot: 2, name: 'Ben' }
const matchMedia = window.matchMedia

let backend: FakeBackend
let server: TestProfileServices

async function mount(options: { riders?: Rider[]; path?: string } = {}): Promise<void> {
  window.matchMedia = ((query: string) => ({ matches: query.includes('max-width'), media: query })) as unknown as typeof window.matchMedia
  window.history.replaceState(null, '', options.path ?? '/profile')
  backend.session = { id: 'household-1' }
  backend.password = 'correct horse'
  backend.ridersByHousehold.set('household-1', options.riders ?? [anna, ben])
  const store = new AccountStore({ backend, memory: inMemoryRiderMemory({ 'household-1': 'rider-a' }), newId: () => 'created-rider' })
  render(
    <AppContext.Provider value={{ store, history: new FakeHistory(), profile: server.services, strava: new FakeStrava(), intervals: new FakeIntervals() }}>
      <PlanProvider services={{ backend: new FakePlan() }}>
        <App />
      </PlanProvider>
    </AppContext.Provider>,
  )
  await act(async () => {
    await store.start()
  })
}

const press = (element: HTMLElement) =>
  act(async () => {
    fireEvent.click(element)
  })

beforeEach(() => {
  backend = new FakeBackend()
  server = testProfileServices()
  server.backend.rows.set('rider-a', { revision: 1, details: withGoals(emptyDetails, ['raise_ftp']) })
})

afterEach(() => {
  cleanup()
  window.matchMedia = matchMedia
})

describe('Profile on a phone', () => {
  it('shows the rider card, the figures and grouped rows, with the household’s sections one tap away', async () => {
    await mount()
    await screen.findByRole('heading', { level: 1, name: 'Profile' })
    await screen.findByTestId('figure-ftp')

    const card = screen.getByRole('region', { name: 'Rider' })
    expect(within(card).getByText('Anna')).toBeTruthy()
    expect(within(card).getByText('Riding now')).toBeTruthy()
    expect(within(card).getByRole('button', { name: 'Switch rider' })).toBeTruthy()

    // The FTP history and the heart rate switch stay on the page; what is entered elsewhere is a row each, with its value.
    expect(screen.getByRole('region', { name: 'FTP history' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Heart rate' })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'FTP and zones' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Weight' })).toBeNull()
    expect(screen.queryByRole('table', { name: 'Power zones' })).toBeNull()
    for (const name of ['FTP and zones', 'Weight', 'Units', 'Goals', 'Strava', 'Riders', 'Household account', 'AI connection', 'Backups', 'Updates', 'About openHammy']) expect(screen.getByRole('link', { name: new RegExp(`^${name}`, 'u') })).toBeTruthy()
    expect(screen.getByTestId('ftp-row-value').textContent).toBe('Not entered')
    expect(screen.getByTestId('weight-row-value').textContent).toBe('Not entered')
    expect(screen.getByTestId('goals-summary').textContent).toBe('Raise my FTP')
    expect(screen.queryByRole('heading', { level: 2, name: 'Household' })).toBeNull()
    expect(screen.queryByRole('list', { name: 'Goals' })).toBeNull()
    expect(within(screen.getByRole('main')).getByRole('button', { name: 'Sign out' })).toBeTruthy()
  })

  it('pushes FTP and zones and Weight as screens of their own, with the zones as a table', async () => {
    await mount()
    await screen.findByTestId('figure-ftp')
    await press(screen.getByRole('link', { name: /^FTP and zones/u }))
    expect(window.location.pathname).toBe('/profile/ftp')
    const ftp = await screen.findByRole('region', { name: 'FTP and zones' })
    expect(within(ftp).getByLabelText('Enter measured FTP')).toBeTruthy()
    expect(within(ftp).getByRole('table', { name: 'Power zones' })).toBeTruthy()
    expect(within(ftp).getAllByRole('row')).toHaveLength(8)
    await press(within(screen.getByRole('main')).getByRole('link', { name: 'Profile' }))
    await press(await screen.findByRole('link', { name: /^Weight/u }))
    expect(window.location.pathname).toBe('/profile/weight')
    expect(await screen.findByLabelText('Enter weight')).toBeTruthy()
  })

  it('offers Add rider on the card when the household has one rider', async () => {
    await mount({ riders: [anna] })
    await screen.findByTestId('figure-ftp')
    const card = screen.getByRole('region', { name: 'Rider' })
    expect(within(card).queryByRole('button', { name: 'Switch rider' })).toBeNull()
    expect(within(card).getByRole('link', { name: 'Add rider' }).getAttribute('href')).toBe('/profile/riders')
  })

  it('pushes a screen for a row, with Back to Profile', async () => {
    await mount()
    await screen.findByTestId('figure-ftp')
    await press(screen.getByRole('link', { name: /^Units/u }))
    expect(window.location.pathname).toBe('/profile/units')
    expect(await screen.findByRole('region', { name: 'Units' })).toBeTruthy()
    expect(screen.queryByTestId('figure-ftp')).toBeNull()
    // The page keeps its own heading for the outline.
    expect(screen.getByRole('heading', { level: 1, name: 'Profile' })).toBeTruthy()

    await press(within(screen.getByRole('main')).getByRole('link', { name: 'Profile' }))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Units' })).toBeNull())
    expect(await screen.findByTestId('figure-ftp')).toBeTruthy()
  })

  it('opens the household account from the ⚙ and keeps the actions there', async () => {
    await mount()
    await screen.findByTestId('figure-ftp')
    await press(screen.getByRole('button', { name: 'Account' }))
    expect(window.location.pathname).toBe('/profile/account')
    const household = await screen.findByRole('region', { name: 'Household' })
    expect(within(household).getByRole('button', { name: 'Change password' })).toBeTruthy()
    expect(within(household).getByRole('button', { name: 'Sign out' })).toBeTruthy()
    expect(within(household).getByRole('button', { name: 'Sign out everywhere' })).toBeTruthy()
    // List rows, not text squeezed beside a button: what the password is for is under the list.
    expect(within(household).getAllByRole('listitem')).toHaveLength(3)
    expect(household.textContent).toContain('Everyone in the household signs in with the household password.')
    await press(within(household).getByRole('button', { name: 'Sign out everywhere' }))
    expect(screen.getByRole('alertdialog', { name: 'Sign out everywhere?' })).toBeTruthy()
  })

  it('shows on the rows whether the nightly copy is on and whether a newer version is out', async () => {
    server.system.nightly = true
    server.system.latestVersion = '1.3.0'
    await mount()
    await screen.findByTestId('figure-ftp')
    expect(await screen.findByTestId('updates-row-status')).toBeTruthy()
    expect(screen.getByTestId('updates-row-status').textContent).toBe('1.3.0 available')
    expect(screen.getByRole('link', { name: /^Backups/u }).textContent).toContain('Nightly')
  })

  it('opens the AI connection as a pushed screen', async () => {
    await mount()
    await screen.findByTestId('figure-ftp')
    await press(screen.getByRole('link', { name: /^AI connection/u }))
    expect(window.location.pathname).toBe('/profile/ai')
    const section = await screen.findByRole('region', { name: 'AI connection' })
    expect(within(section).getByRole('button', { name: 'Make a token' })).toBeTruthy()
    expect(await within(section).findByText('No tokens yet')).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Backups' })).toBeNull()
  })

  it('opens Backups and Updates as pushed screens, each with its own section', async () => {
    await mount()
    await screen.findByTestId('figure-ftp')
    await press(screen.getByRole('link', { name: /^Backups/u }))
    expect(window.location.pathname).toBe('/profile/backups')
    const backups = await screen.findByRole('region', { name: 'Backups' })
    expect(within(backups).getByRole('button', { name: 'Download' })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Updates' })).toBeNull()
    await press(within(screen.getByRole('main')).getByRole('link', { name: 'Profile' }))
    await press(await screen.findByRole('link', { name: /^Updates/u }))
    expect(window.location.pathname).toBe('/profile/updates')
    expect(await screen.findByRole('region', { name: 'Updates' })).toBeTruthy()
  })

  it('has This device with its Keep screen awake switch on the page, and About openHammy one tap away with the version', async () => {
    localStorage.clear()
    await mount()
    await screen.findByTestId('figure-ftp')
    const device = screen.getByRole('region', { name: 'This device' })
    expect(within(device).getByRole('switch', { name: 'Keep screen awake' }).getAttribute('aria-checked')).toBe('true')
    await waitFor(() => expect(screen.getByTestId('about-row-version').textContent).toBe('1.2.0'))
    await press(screen.getByRole('link', { name: /^About openHammy/u }))
    expect(window.location.pathname).toBe('/profile/about')
    expect(await screen.findByRole('region', { name: 'Legal and support' })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'This device' })).toBeNull()
  })

  it('pushes Licences from About as a screen of its own, with Back to About', async () => {
    await mount({ path: '/profile/about' })
    const legal = await screen.findByRole('region', { name: 'Legal and support' })
    expect(screen.queryByTestId('licences')).toBeNull()
    await press(within(legal).getByRole('link', { name: /^Licences/u }))
    expect(window.location.pathname).toBe('/profile/licences')
    const list = await screen.findByTestId('licences')
    expect(within(list).getByText('react')).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Legal and support' })).toBeNull()
    await press(within(screen.getByRole('main')).getByRole('link', { name: 'About' }))
    expect(await screen.findByRole('region', { name: 'Legal and support' })).toBeTruthy()
    expect(window.location.pathname).toBe('/profile/about')
    expect(screen.queryByTestId('licences')).toBeNull()
  })

  it('carries the paid-Hammy line at the foot of Profile', async () => {
    await mount()
    await screen.findByTestId('figure-ftp')
    expect(within(screen.getByRole('main')).getByRole('link', { name: 'Hammy does it all for you' }).getAttribute('href')).toBe(HAMMY_LINK_SETTINGS)
  })

  it('opens each pushed screen from its address, as after a reload', async () => {
    await mount({ path: '/profile/goals' })
    expect(await screen.findByRole('list', { name: 'Goals' })).toBeTruthy()
    cleanup()
    await mount({ path: '/profile/riders' })
    expect(await screen.findByRole('region', { name: 'Riders' })).toBeTruthy()
    cleanup()
    await mount({ path: '/profile/strava' })
    expect(await screen.findByTestId('strava-status')).toBeTruthy()
  })

  it('signs out from the row at the foot', async () => {
    await mount()
    await screen.findByTestId('figure-ftp')
    await press(within(screen.getByRole('main')).getByRole('button', { name: 'Sign out' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy()
  })

  it('switches rider from an action sheet that marks who is riding', async () => {
    await mount()
    await screen.findByTestId('figure-ftp')
    await press(within(screen.getByRole('region', { name: 'Rider' })).getByRole('button', { name: 'Switch rider' }))
    const sheet = screen.getByRole('dialog', { name: "Who's riding?" })
    expect(within(sheet).getByRole('button', { name: 'Anna' }).getAttribute('aria-current')).toBe('true')
    expect(within(sheet).getByRole('button', { name: 'Ben' }).getAttribute('aria-current')).toBeNull()
    await press(within(sheet).getByRole('button', { name: 'Ben' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Rider' })).getByText('Ben')).toBeTruthy())
  })
})
