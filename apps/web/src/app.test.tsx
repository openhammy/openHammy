// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { preloadScreens } from './ui/lazyScreen'
import { App } from './App'
import { AppContext } from './app-context'
import { AccountStore } from './auth/accountStore'
import { FakeBackend } from './auth/fakeBackend'
import type { Rider } from '@openhammy/domain'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { FakeLibrary } from './library/fakeLibrary'
import { LibraryProvider } from './library/LibraryProvider'
import { FakePlan } from './plan/fakePlan'
import { PlanProvider } from './plan/PlanProvider'
import { FakeHistory } from './history/fakeHistory'
import { testProfileServices } from './profile/testServices'
import { inMemoryRiderMemory } from './riders/memory'
import { FakeIntervals } from './intervals/fakeIntervals'
import { FakeStrava } from './strava/fakeStrava'

const anna: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }
const ben: Rider = { id: 'rider-b', slot: 2, name: 'Ben' }

let backend: FakeBackend
let store: AccountStore

async function mount(): Promise<void> {
  store = new AccountStore({
    backend,
    memory: inMemoryRiderMemory(),
    newId: () => 'created-rider',
    now: () => new Date('2026-10-30T10:00:00Z'),
  })
  render(
    <AppContext.Provider
      value={{
        store,
        history: new FakeHistory(),
        profile: testProfileServices().services,
        strava: new FakeStrava(),
        intervals: new FakeIntervals(),
      }}
    >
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
}

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })

async function submit(button: string | RegExp): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: button }))
  })
}

async function signIn(): Promise<void> {
  type('Password', 'correct horse')
  await submit('Sign in')
}

// The app fetches its screens on demand; a test draws them as the app does a moment after it starts.
beforeAll(() => preloadScreens())

beforeEach(() => {
  backend = new FakeBackend()
  backend.password = 'correct horse'
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  store.stop()
  cleanup()
})

describe('signed out', () => {
  it('shows the household password form, with no email and no third-party sign-in', async () => {
    await mount()
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy()
    expect(screen.getByLabelText('Password')).toBeTruthy()
    expect(screen.queryByLabelText('Email')).toBeNull()
    expect(screen.queryByText(/Apple/u)).toBeNull()
  })

  it('tells a rider who forgot the password which command resets it, and where to run it', async () => {
    await mount()
    const hint = screen.getByText(/Forgot it\?/u)
    expect(hint.textContent).toBe('Forgot it? On the computer that runs openHammy, run docker compose exec openhammy openhammy reset-password.')
    expect(within(hint).getByText('docker compose exec openhammy openhammy reset-password').tagName).toBe('CODE')
  })

  it('explains a wrong password without repeating it', async () => {
    await mount()
    type('Password', 'wrong password')
    await submit('Sign in')
    expect((await screen.findByRole('alert')).textContent).toBe("That isn't the household password.")
    expect(document.body.textContent).not.toContain('wrong password')
  })

  it('asks for a password before sending anything', async () => {
    await mount()
    await submit('Sign in')
    expect((await screen.findByRole('alert')).textContent).toBe('Enter the household password.')
    expect(backend.calls).not.toContain('signInWithPassword')
  })

  it('on a first run creates the household password, then asks for the first rider and lands on Today', async () => {
    backend.password = null
    await mount()
    expect(screen.getByRole('heading', { name: 'Create your household password' })).toBeTruthy()
    type('Household password', 'correct horse')
    type('Type it again', 'correct horse')
    await submit('Create password')

    expect(await screen.findByRole('heading', { name: "Who's riding?" })).toBeTruthy()
    type('Name', 'Cleo')
    await submit('Start riding')

    expect(await screen.findByRole('heading', { level: 1, name: /Good (morning|afternoon|evening), Cleo/u })).toBeTruthy()
    expect(screen.getByTestId('active-rider').textContent).toBe('Cleo')
    expect(backend.password).toBe('correct horse')
  })

  it('refuses two different passwords on a first run', async () => {
    backend.password = null
    await mount()
    type('Household password', 'correct horse')
    type('Type it again', 'correct hose')
    await submit('Create password')
    expect((await screen.findByRole('alert')).textContent).toBe("The two passwords aren't the same.")
    expect(backend.password).toBeNull()
  })
})

describe('riders', () => {
  it('asks "Who’s riding?" with two riders, then lets the rider switch from the shell', async () => {
    backend.ridersByHousehold.set('household-1', [anna, ben])
    await mount()
    await signIn()

    expect(await screen.findByRole('heading', { name: "Who's riding?" })).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Ben/u }))
    })
    expect(await screen.findByRole('heading', { level: 1, name: /Good .*, Ben/u })).toBeTruthy()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Switch rider' }))
    })
    const dialog = screen.getByRole('dialog', { name: "Who's riding?" })
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: /Anna/u }))
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await screen.findByRole('heading', { level: 1, name: /Good .*, Anna/u })).toBeTruthy()
  })

  it('offers no switcher with one rider', async () => {
    backend.ridersByHousehold.set('household-1', [anna])
    await mount()
    await signIn()
    await screen.findByRole('heading', { level: 1, name: /Good .*, Anna/u })
    expect(screen.queryByRole('button', { name: 'Switch rider' })).toBeNull()
  })

  it('refuses a blank name for the first rider', async () => {
    await mount()
    await signIn()
    await screen.findByRole('heading', { name: "Who's riding?" })
    type('Name', '   ')
    await submit('Start riding')
    expect((await screen.findByRole('alert')).textContent).toBe('A rider needs a name.')
  })

  it('offers to retry when riders cannot be loaded', async () => {
    backend.ridersByHousehold.set('household-1', [anna])
    backend.failNext.set('fetchRiders', new (await import('./auth/backend')).BackendError('riders_failed'))
    await mount()
    await signIn()
    expect(await screen.findByRole('heading', { name: "Couldn't load your riders" })).toBeTruthy()
    await submit('Try again')
    expect(await screen.findByRole('heading', { level: 1, name: /Good .*, Anna/u })).toBeTruthy()
  })
})

describe('the shell', () => {
  beforeEach(() => {
    backend.ridersByHousehold.set('household-1', [anna])
  })

  it('navigates between the five sections, with Today the default', async () => {
    await mount()
    await signIn()
    const nav = await screen.findByRole('navigation', { name: 'Sections' })
    expect(within(nav).getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Today',
      'Plan',
      'Library',
      'History',
      'Profile',
    ])
    expect(within(nav).getByRole('link', { name: 'Today' }).getAttribute('aria-current')).toBe('page')

    await act(async () => {
      fireEvent.click(within(nav).getByRole('link', { name: 'Library' }))
    })
    expect(window.location.pathname).toBe('/library')
    expect(screen.getByRole('heading', { level: 1, name: 'Library' })).toBeTruthy()
    expect(within(nav).getByRole('link', { name: 'Library' }).getAttribute('aria-current')).toBe('page')
  })

  it('opens on the page in the address', async () => {
    window.history.replaceState(null, '', '/history')
    await mount()
    await signIn()
    expect(await screen.findByRole('heading', { level: 1, name: 'History' })).toBeTruthy()
  })

  it('Today greets the rider and, with nothing planned, offers something to ride, this week and the last rides', async () => {
    await mount()
    await signIn()
    await screen.findByRole('heading', { level: 1, name: 'Good morning, Anna' }).catch(() => undefined)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/^Good (morning|afternoon|evening), Anna$/u)
    for (const section of ['Ride something?', 'Coming up', 'Recent rides', 'Weekly TSS', 'FTP']) {
      expect(await screen.findByRole('heading', { name: section })).toBeTruthy()
    }
    // Riding comes in a later phase: no card has a Ride button.
    expect(screen.queryByRole('button', { name: /^Ride/u })).toBeNull()
    expect(screen.queryByRole('link', { name: /^Ride$/u })).toBeNull()
  })

  it('Profile shows the household and its password', async () => {
    await mount()
    await signIn()
    const nav = await screen.findByRole('navigation', { name: 'Sections' })
    await act(async () => {
      fireEvent.click(within(nav).getByRole('link', { name: 'Profile' }))
    })
    expect(within(screen.getByRole('main')).getByText('Household password')).toBeTruthy()
    expect(screen.queryByText(/Hammy Pro/u)).toBeNull()
  })

  it('keeps a top bar for the compact layout that names the page without reading the title twice', async () => {
    await mount()
    await signIn()
    const nav = await screen.findByRole('navigation', { name: 'Sections' })
    const bar = document.querySelector('.top-bar')
    expect(bar?.getAttribute('aria-hidden')).toBe('true')
    expect(bar?.textContent).toBe('')
    expect(bar?.querySelector('.top-bar-title')?.getAttribute('data-title')).toBe('Today')
    await act(async () => {
      fireEvent.click(within(nav).getByRole('link', { name: 'Library' }))
    })
    expect(bar?.querySelector('.top-bar-title')?.getAttribute('data-title')).toBe('Library')
  })

  it('Today lists what to set up before the first ride: an FTP, entered on Profile', async () => {
    await mount()
    await signIn()
    const first = await screen.findByTestId('today-first-ride')
    expect(within(first).getByRole('heading', { name: 'Before your first ride' })).toBeTruthy()
    expect(within(first).getByText('Set your FTP')).toBeTruthy()
    expect(within(first).getByRole('link', { name: 'Enter your FTP' }).getAttribute('href')).toBe('/profile')
  })

  it('signs out', async () => {
    await mount()
    await signIn()
    await screen.findByRole('navigation', { name: 'Sections' })
    await submit('Sign out')
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy()
    expect(backend.session).toBeNull()
  })
})
