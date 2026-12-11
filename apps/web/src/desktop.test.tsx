// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Rider, emptyDetails, newWeightEntry, withGoals, withWeight } from '@openhammy/domain'
import { plannedFromFixture } from '@openhammy/domain/planFixtures'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { App } from './App'
import { AppContext } from './app-context'
import { AccountStore } from './auth/accountStore'
import { FakeBackend } from './auth/fakeBackend'
import { FakeHistory } from './history/fakeHistory'
import { profileId } from './history/testRides'
import { FakeLibrary } from './library/fakeLibrary'
import { LibraryProvider } from './library/LibraryProvider'
import { FakePlan } from './plan/fakePlan'
import { PlanProvider } from './plan/PlanProvider'
import { seedEntry } from './plan/testPlan'
import { PlanTestProviders } from './plan/testProviders'
import { type TestProfileServices, testProfileServices } from './profile/testServices'
import { inMemoryRiderMemory } from './riders/memory'
import { TodayPage } from './shell/TodayPage'
import { FakeIntervals } from './intervals/fakeIntervals'
import { FakeStrava } from './strava/fakeStrava'
import { asDesktop } from './ui/testDesktop'
import { useDesktop } from './ui/useMediaQuery'

// The desktop look's own markup: a computer's browser at regular width. What it looks like is the
// screenshot pass's to check (apps/e2e); these check what is on the page and where its links go.

const anna: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }
const ben: Rider = { id: 'rider-b', slot: 2, name: 'Ben' }

let restore: () => void

afterEach(() => {
  cleanup()
  restore?.()
})

describe('the desktop look', () => {
  it('is a computer’s browser at regular width, and nothing else', () => {
    // jsdom can't tell how wide it is: the regular layout, as on an iPad in landscape.
    expect(renderHook(() => useDesktop()).result.current).toBe(false)
    restore = asDesktop()
    expect(renderHook(() => useDesktop()).result.current).toBe(true)
    // An iPad in landscape is as wide, and keeps the iOS look.
    document.documentElement.dataset['platform'] = 'ios'
    expect(renderHook(() => useDesktop()).result.current).toBe(false)
    document.documentElement.dataset['platform'] = 'android'
    expect(renderHook(() => useDesktop()).result.current).toBe(false)
    // A computer's narrow window keeps the compact layout.
    document.documentElement.dataset['platform'] = 'web'
    window.matchMedia = ((query: string) => ({ matches: query.includes('max-width'), media: query })) as unknown as typeof window.matchMedia
    expect(renderHook(() => useDesktop()).result.current).toBe(false)
  })
})

describe('Profile on a computer', () => {
  let backend: FakeBackend
  let server: TestProfileServices

  async function mount(path: string, options: { desktop?: boolean } = {}): Promise<void> {
    if (options.desktop !== false) restore = asDesktop()
    window.history.replaceState(null, '', path)
    backend.session = { id: 'household-1' }
    backend.password = 'correct horse'
    backend.ridersByHousehold.set('household-1', [anna, ben])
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
    await screen.findByRole('heading', { level: 1, name: 'Profile' })
  }

  const tabs = (): HTMLElement => screen.getByRole('navigation', { name: 'Profile' })
  const sections = (): HTMLElement => screen.getByRole('navigation', { name: 'Settings sections' })
  const press = (element: HTMLElement) =>
    act(async () => {
      fireEvent.click(element)
    })

  beforeEach(() => {
    backend = new FakeBackend()
    server = testProfileServices()
    server.backend.rows.set('rider-a', {
      revision: 3,
      details: withGoals(withWeight(emptyDetails, newWeightEntry(72, '2026-09-01T08:00:00.000000Z', 'w1')), ['raise_ftp']),
    })
    server.backend.ftp.set('rider-a', [{ id: 'f1', date: '2026-09-01T08:00:00.000000Z', watts: 250 }])
  })

  it('opens on Training: its list of sections beside the figures, FTP and zones, weight and the goals, and none of the settings', async () => {
    await mount('/profile')
    expect(within(tabs()).getByRole('link', { name: 'Training' }).getAttribute('aria-current')).toBe('page')
    expect(within(tabs()).getByRole('link', { name: 'Settings' }).getAttribute('aria-current')).toBeNull()
    await screen.findByRole('region', { name: 'FTP and zones' })
    expect(screen.getByTestId('figure-ftp').textContent).toBe('FTP250 W')
    expect(screen.getByRole('region', { name: 'Weight' })).toBeTruthy()
    // The goals follow weight in the same column, as a section of their own.
    const goals = screen.getByRole('region', { name: 'What are you training for?' })
    expect(within(goals).getByRole('button', { name: 'Raise my FTP' }).getAttribute('aria-pressed')).toBe('true')
    expect(within(goals).getByTestId('goals-summary').textContent).toBe('Raise my FTP')
    expect(screen.queryByRole('complementary', { name: 'Goals' })).toBeNull()
    for (const name of ['Riders', 'Units', 'Heart rate', 'Strava', 'Household']) expect(screen.queryByRole('region', { name })).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Settings sections' })).toBeNull()
    // It is laid out as Settings is: the list of its sections with each one's tile, and the sections one under another in one column.
    const list = screen.getByRole('navigation', { name: 'Training sections' })
    expect(within(list).getAllByRole('link').map((link) => link.textContent)).toEqual(['FTP and zones', 'Weight', 'Goals'])
    for (const link of within(list).getAllByRole('link')) expect(link.querySelector('.tile-icon')).toBeTruthy()
    expect(within(list).getByRole('link', { name: 'FTP and zones' }).getAttribute('aria-current')).toBe('true')
    const column = screen.getByRole('region', { name: 'FTP and zones' }).closest('.settings-column')!
    expect(column.parentElement?.className).toBe('settings-layout')
    for (const name of ['Weight', 'What are you training for?']) expect(column.contains(screen.getByRole('region', { name }))).toBe(true)
    expect(column.contains(screen.getByTestId('figure-ftp'))).toBe(true)
    for (const region of ['FTP and zones', 'Weight', 'What are you training for?']) expect(screen.getByRole('region', { name: region }).querySelector('.card-title .tile-icon')).toBeTruthy()
    // The rider the page belongs to is named in its bar.
    expect(screen.getByTestId('profile-rider').textContent).toBe('AAnna')
  })

  it('moves to Settings by its tab, with every section and their list, and back', async () => {
    await mount('/profile')
    await press(within(tabs()).getByRole('link', { name: 'Settings' }))
    expect(window.location.pathname).toBe('/profile/settings')
    expect(within(tabs()).getByRole('link', { name: 'Settings' }).getAttribute('aria-current')).toBe('page')
    for (const name of ['Riders', 'Units', 'Heart rate', 'Strava', 'AI connection', 'Backups', 'Updates', 'This device', 'About openHammy', 'Household']) {
      expect(await screen.findByRole('region', { name })).toBeTruthy()
      expect(within(sections()).getByRole('link', { name })).toBeTruthy()
    }
    expect(screen.queryByRole('region', { name: 'FTP and zones' })).toBeNull()
    expect(screen.queryByRole('complementary', { name: 'Goals' })).toBeNull()
    // The list beside the sections has each one's tile, as its card and a phone's row do, and the sections follow one another in it.
    for (const link of within(sections()).getAllByRole('link')) expect(link.querySelector('.tile-icon')).toBeTruthy()
    const column = screen.getByRole('region', { name: 'Riders' }).closest('.settings-column')!
    for (const name of ['Units', 'Heart rate', 'Strava', 'AI connection', 'Backups', 'Updates', 'This device', 'About openHammy', 'Household']) expect(column.contains(screen.getByRole('region', { name }))).toBe(true)
    // Units is a row there: what it sets, and the control.
    const units = screen.getByRole('region', { name: 'Units' })
    expect(within(units).getByText('Weight and watts per kilo')).toBeTruthy()
    expect(within(units).getByRole('radio', { name: 'Metric' })).toBeTruthy()
    expect(within(units).getByText(/^Kept with Anna’s profile/u)).toBeTruthy()

    await press(within(tabs()).getByRole('link', { name: 'Training' }))
    expect(window.location.pathname).toBe('/profile')
    expect(await screen.findByRole('region', { name: 'FTP and zones' })).toBeTruthy()
  })

  it('keeps the section of Settings in the address, the first one marked until another is chosen', async () => {
    await mount('/profile/settings')
    const link = (name: string): HTMLElement => within(sections()).getByRole('link', { name })
    expect(link('Riders').getAttribute('aria-current')).toBe('true')
    expect(link('Backups').getAttribute('aria-current')).toBeNull()
    const entries = window.history.length
    await press(link('Backups'))
    expect(window.location.pathname).toBe('/profile/settings/backups')
    expect(link('Backups').getAttribute('aria-current')).toBe('true')
    expect(link('Riders').getAttribute('aria-current')).toBeNull()
    // Choosing a section is not a step Back has to undo.
    expect(window.history.length).toBe(entries)
    expect(document.getElementById('settings-backups')?.contains(screen.getByRole('region', { name: 'Backups' }))).toBe(true)
  })

  it('opens the Licences under About from its row, at an address of their own, and a phone’s Licences path there too', async () => {
    await mount('/profile/settings/about')
    const about = document.getElementById('settings-about')!
    expect(screen.queryByTestId('licences')).toBeNull()
    await press(within(screen.getByRole('region', { name: 'Legal and support' })).getByRole('link', { name: /^Licences/u }))
    expect(window.location.pathname).toBe('/profile/settings/about/licences')
    expect(within(sections()).getByRole('link', { name: 'About openHammy' }).getAttribute('aria-current')).toBe('true')
    expect(about.contains(await screen.findByTestId('licences'))).toBe(true)
    await press(within(screen.getByRole('region', { name: 'Legal and support' })).getByRole('link', { name: /^Licences/u }))
    expect(window.location.pathname).toBe('/profile/settings/about')
    expect(screen.queryByTestId('licences')).toBeNull()
    cleanup()
    restore()
    await mount('/profile/licences')
    expect(within(tabs()).getByRole('link', { name: 'Settings' }).getAttribute('aria-current')).toBe('page')
    expect(document.getElementById('settings-about')!.contains(await screen.findByTestId('licences'))).toBe(true)
  })

  it('opens the section a path names, a phone’s path for it included', async () => {
    await mount('/profile/settings/heart-rate')
    expect(within(sections()).getByRole('link', { name: 'Heart rate' }).getAttribute('aria-current')).toBe('true')
    cleanup()
    restore()
    // /profile/account is the screen a phone pushes for the household's account.
    await mount('/profile/account')
    expect(within(tabs()).getByRole('link', { name: 'Settings' }).getAttribute('aria-current')).toBe('page')
    expect(within(sections()).getByRole('link', { name: 'Household' }).getAttribute('aria-current')).toBe('true')
    cleanup()
    restore()
    // A phone's Goals screen is on Training, with Goals marked in its list.
    await mount('/profile/goals')
    expect(within(tabs()).getByRole('link', { name: 'Training' }).getAttribute('aria-current')).toBe('page')
    expect(await screen.findByRole('region', { name: 'What are you training for?' })).toBeTruthy()
    expect(within(screen.getByRole('navigation', { name: 'Training sections' })).getByRole('link', { name: 'Goals' }).getAttribute('aria-current')).toBe('true')
  })

  it('marks the section of Training last chosen in its list and brings it into view, without leaving the page', async () => {
    const scrolled: string[] = []
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id)
    }
    try {
      await mount('/profile')
      await screen.findByRole('region', { name: 'Weight' })
      const list = screen.getByRole('navigation', { name: 'Training sections' })
      await press(within(list).getByRole('link', { name: 'Weight' }))
      expect(window.location.pathname).toBe('/profile')
      expect(within(list).getByRole('link', { name: 'Weight' }).getAttribute('aria-current')).toBe('true')
      expect(within(list).getByRole('link', { name: 'FTP and zones' }).getAttribute('aria-current')).toBeNull()
      expect(scrolled).toContain('settings-weight')
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  it('brings the section an address names into view once it is on the page, and again when its link is chosen again', async () => {
    const scrolled: string[] = []
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id)
    }
    try {
      await mount('/profile/settings/heart-rate')
      await screen.findByRole('region', { name: 'Heart rate' })
      await waitFor(() => expect(scrolled).toContain('settings-heart-rate'))
      scrolled.length = 0
      await press(within(sections()).getByRole('link', { name: 'Heart rate' }))
      expect(window.location.pathname).toBe('/profile/settings/heart-rate')
      expect(scrolled).toContain('settings-heart-rate')
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  it('still offers the household’s settings when the rider’s details can’t be loaded', async () => {
    server.backend.failNext.set('fetchDetails', new (await import('./profile/backend')).ProfileBackendError('network'))
    await mount('/profile/settings')
    expect(await screen.findByText('Couldn’t load Anna’s details')).toBeTruthy()
    for (const name of ['Riders', 'Backups', 'Updates', 'Household']) expect(screen.getByRole('region', { name })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Units' })).toBeNull()
  })

  it('stays one page of every section, with no tabs, on an iPad in landscape', async () => {
    await mount('/profile', { desktop: false })
    await screen.findByRole('region', { name: 'FTP and zones' })
    expect(screen.queryByRole('navigation', { name: 'Profile' })).toBeNull()
    for (const name of ['Weight', 'What are you training for?', 'Units', 'Heart rate', 'Riders', 'Household']) expect(screen.getByRole('region', { name })).toBeTruthy()
    const units = screen.getByRole('region', { name: 'Units' })
    expect(within(units).queryByText('Weight and watts per kilo')).toBeNull()
    expect(within(units).getByText(/^Used for weight and watts per kilo\. Kept with Anna’s profile/u)).toBeTruthy()
  })

  it('lists every section in one column on an iPad in landscape, the settings in the order the desktop lists them', async () => {
    await mount('/profile', { desktop: false })
    await screen.findByRole('region', { name: 'FTP and zones' })
    const names = ['FTP and zones', 'Weight', 'What are you training for?', 'Riders', 'Units', 'Heart rate', 'Strava', 'AI connection', 'Backups', 'Updates', 'This device', 'About openHammy', 'Household']
    const regions = names.map((name) => screen.getByRole('region', { name }))
    // One list: the sections are siblings in one column (the AI, Backups and Updates lists sit in the same one), in this order.
    const column = regions[0]!.parentElement!
    expect(column.className).toBe('profile-grid')
    expect(regions.every((region) => region.parentElement === column)).toBe(true)
    const order = regions.map((region) => Array.from(column.children).indexOf(region))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    // Each section that is a card has its coloured tile, as on a phone's rows.
    for (const region of regions.filter((item) => item.classList.contains('card'))) expect(region.querySelector('.tile-icon')).toBeTruthy()
  })
})

describe('Today on a computer', () => {
  const now = new Date(2026, 9, 14, 10, 0)
  const rider: Rider = { id: profileId, slot: 1, name: 'Anna' }
  let plan: FakePlan
  let library: FakeLibrary

  function show() {
    window.history.replaceState(null, '', '/')
    window.localStorage.clear()
    return render(
      <PlanTestProviders plan={plan}>
        <LibraryProvider services={{ backend: library, loadCatalog: () => Promise.resolve(catalog) }}>
          <TodayPage rider={rider} now={now} />
        </LibraryProvider>
      </PlanTestProviders>,
    )
  }

  beforeEach(() => {
    plan = new FakePlan()
    library = new FakeLibrary()
    library.ftpWatts = null
    seedEntry(plan, profileId, 1, '2026-10-14', plannedFromFixture('th'))
  })

  it('arranges Today as the hero over the cards in two columns, the same on an iPad in landscape, with what to set up first over both', async () => {
    for (const desktop of [true, false]) {
      if (desktop) restore = asDesktop()
      show()
      const hero = await screen.findByTestId('today-planned')
      const today = hero.parentElement!
      expect(today.className).toBe('tw-today')
      expect(within(hero).getByRole('heading', { level: 2, name: '2×20 Threshold' })).toBeTruthy()
      expect(within(hero).getByTestId('today-profile')).toBeTruthy()
      // The cards: Coming up and Recent rides in the left column, the week's TSS and FTP in the right one, as the grid areas the styles line up.
      const body = today.querySelector('.tw-body')!
      expect(Array.from(body.children).map((card) => card.className.split(' ').find((name) => /^tw-(coming|week|recent|ftp)$/u.test(name)))).toEqual(['tw-coming', 'tw-week', 'tw-recent', 'tw-ftp'])
      expect(Array.from(body.children).map((card) => card.querySelector('h2')?.textContent)).toEqual(['Coming up', 'Weekly TSS', 'Recent rides', 'FTP'])
      // Before the first ride: one line across the page over the cards, under the hero.
      const first = screen.getByTestId('today-first-ride')
      expect(within(first).getByRole('link', { name: 'Enter your FTP' }).getAttribute('href')).toBe('/profile')
      expect(hero.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(first.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(first.parentElement).toBe(body.parentElement)
      cleanup()
      if (desktop) restore()
    }
  })

  it('has no structure table under the hero’s profile: the cards below carry the rest', async () => {
    restore = asDesktop()
    show()
    const hero = await screen.findByTestId('today-planned')
    expect(within(hero).queryByRole('list')).toBeNull()
    expect(hero.querySelector('.structure-head')).toBeNull()
  })
})

describe('the account screens on a computer', () => {
  async function signIn(): Promise<void> {
    const backend = new FakeBackend()
    backend.password = 'correct horse'
    const store = new AccountStore({ backend, memory: inMemoryRiderMemory() })
    render(
      <AppContext.Provider value={{ store, history: new FakeHistory(), profile: testProfileServices().services, strava: new FakeStrava(), intervals: new FakeIntervals() }}>
        <App />
      </AppContext.Provider>,
    )
    await act(async () => {
      await store.start()
    })
    await screen.findByRole('heading', { level: 1, name: 'Sign in' })
  }

  it('draw a workout’s profile along the foot of the page, as a picture', async () => {
    restore = asDesktop()
    await signIn()
    const art = document.querySelector('.auth-art')
    expect(art?.getAttribute('aria-hidden')).toBe('true')
    expect(art?.querySelectorAll('path').length).toBeGreaterThan(3)
  })

  it('draw none on a phone or an iPad', async () => {
    await signIn()
    expect(document.querySelector('.auth-art')).toBeNull()
  })
})
