// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type PlanViewMode, type Rider, emptyDetails, planViewStorageKey, withGoals } from '@openhammy/domain'
import { plannedFromFixture } from '@openhammy/domain/planFixtures'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { App } from './App'
import { AppContext } from './app-context'
import { AccountStore } from './auth/accountStore'
import { FakeBackend } from './auth/fakeBackend'
import { FakeHistory } from './history/fakeHistory'
import { profileId } from './history/testRides'
import { FakeLibrary } from './library/fakeLibrary'
import { LibraryPage } from './library/LibraryPage'
import { LibraryProvider } from './library/LibraryProvider'
import { selectionIn, stepInList, withSelection } from './nav/selection'
import { FakePlan } from './plan/fakePlan'
import { PlanProvider } from './plan/PlanProvider'
import { NoticeBar } from './plan/NoticeBar'
import { seedEntry } from './plan/testPlan'
import { PlanTestProviders } from './plan/testProviders'
import { testProfileServices } from './profile/testServices'
import { inMemoryRiderMemory } from './riders/memory'
import { FakeIntervals } from './intervals/fakeIntervals'
import { FakeStrava } from './strava/fakeStrava'
import { asDesktop } from './ui/testDesktop'

// The inspector: the desktop look's detail pane, and the selection it shows. A row of the Library is
// picked with a click, named in the address so a reload and the browser's Back work, moved with the
// arrow keys and let go with Escape or the pane's close button. These check that, and what the
// Library's pane holds and does; what it looks like is the screenshot pass's (apps/e2e). The Plan and
// History have a pane of their own beside their column (planWide.test.tsx, historyWide.test.tsx).

const rider: Rider = { id: profileId, slot: 1, name: 'Anna' }
// Wednesday 14 October 2026, 10:00.
const now = new Date(2026, 9, 14, 10, 0)
const rec = plannedFromFixture('rec')

let restore: (() => void) | undefined
let plan: FakePlan
let history: FakeHistory
let library: FakeLibrary

function mount(ui: React.ReactNode, path: string, options: { desktop?: boolean; mode?: PlanViewMode } = {}) {
  if (options.desktop !== false) restore = asDesktop()
  window.history.replaceState(null, '', path)
  window.localStorage.clear()
  // The Plan opens on the view the rider last chose.
  if (options.mode !== undefined) window.localStorage.setItem(planViewStorageKey, options.mode)
  return render(
    <PlanTestProviders plan={plan} history={history}>
      <LibraryProvider services={{ backend: library, loadCatalog: () => Promise.resolve(catalog) }}>
        {ui}
        <NoticeBar />
      </LibraryProvider>
    </PlanTestProviders>,
  )
}

const click = async (element: Element) => {
  await act(async () => {
    fireEvent.click(element)
  })
}

/** A key pressed where the keyboard is: on what has focus, or on the page. */
const press = async (key: string, on: Element = document.activeElement ?? document.body) => {
  await act(async () => {
    fireEvent.keyDown(on, { key })
  })
}

/** Takes the screen off the page, so a test can put it there again at another address. */
const unmount = (): void => {
  cleanup()
  restore?.()
  restore = undefined
}

const address = (): string => window.location.pathname + window.location.search
/** Where the address on show sits in this session's list of entries: one more for each step Back can take. */
const historyIndex = (): number => (window.history.state as { openhammy?: { index?: number } } | null)?.openhammy?.index ?? 0
const pane = (name: string): HTMLElement => screen.getByRole('complementary', { name })
const noPane = (name: string): boolean => screen.queryByRole('complementary', { name }) === null
const figures = (within_: HTMLElement, label: string): string[] => [...within(within_).getByLabelText(label).querySelectorAll('div')].map((item) => item.textContent ?? '')

beforeEach(() => {
  plan = new FakePlan()
  history = new FakeHistory()
  library = new FakeLibrary()
  library.ftpWatts = 250
})

afterEach(() => {
  cleanup()
  restore?.()
  restore = undefined
})

describe('the selection in the address', () => {
  it('is read from a query, and written into one without touching the rest of it', () => {
    expect(selectionIn('?day=2026-10-12&entry=abc', 'entry')).toBe('abc')
    expect(selectionIn('?day=2026-10-12', 'entry')).toBeNull()
    expect(selectionIn('?entry=', 'entry')).toBeNull()
    expect(withSelection('/library', 'workout', 'ss')).toBe('/library?workout=ss')
    expect(withSelection('/plan?day=2026-10-12', 'entry', 'a b')).toBe('/plan?day=2026-10-12&entry=a+b')
    expect(selectionIn('?day=2026-10-12&entry=a+b', 'entry')).toBe('a b')
    expect(withSelection('/plan?day=2026-10-12&entry=abc', 'entry', null)).toBe('/plan?day=2026-10-12')
    expect(withSelection('/library?workout=ss', 'workout', null)).toBe('/library')
    expect(withSelection('/library?workout=ss', 'workout', 'th')).toBe('/library?workout=th')
  })

  it('steps down and up a list, and stops at its ends', () => {
    const order = ['a', 'b', 'c']
    expect(stepInList(order, 'a', 'ArrowDown')).toBe('b')
    expect(stepInList(order, 'c', 'ArrowDown')).toBeNull()
    expect(stepInList(order, 'b', 'ArrowUp')).toBe('a')
    expect(stepInList(order, 'a', 'ArrowUp')).toBeNull()
    expect(stepInList(order, 'b', 'ArrowLeft')).toBeNull()
    // What was picked is no longer listed (a search took it away): the first row is next.
    expect(stepInList(order, 'gone', 'ArrowDown')).toBe('a')
    expect(stepInList([], 'gone', 'ArrowDown')).toBeNull()
  })
})

describe('the Library’s inspector', () => {
  const showLibrary = (path = '/library', options?: { desktop?: boolean }) => mount(<LibraryPage rider={rider} now={now} />, path, options)
  const table = (name = 'Curated') => screen.findByRole('table', { name })
  const rowOf = (name: RegExp) => screen.getByRole('row', { name })
  const order = async (): Promise<string[]> => [...(await table()).querySelectorAll<HTMLElement>('tr[data-workout]')].map((row) => row.dataset['workout']!)

  it('shows the workout whose row is clicked: its profile, its planned load, its steps, and what can be done with it', async () => {
    showLibrary()
    await table()
    expect(noPane('Workout')).toBe(true)
    await click(within(rowOf(/2×20 Threshold/u)).getAllByRole('cell')[0]!)
    expect(address()).toBe('/library?workout=th')
    const workout = pane('Workout')
    expect(within(workout).getByRole('heading', { level: 2 }).textContent).toBe('Preview')
    expect(within(workout).getByRole('heading', { level: 3 }).textContent).toBe('2×20 Threshold')
    expect(within(workout).getByText('Threshold · Curated')).toBeTruthy()
    expect(within(workout).getByRole('img', { name: 'Workout profile. Duration 1:10:00' })).toBeTruthy()
    expect(figures(workout, 'Planned load')).toEqual(['Duration1:10:00', 'IF0.86', 'TSS87', 'Peak243 W'])
    const steps = within(within(workout).getByRole('region', { name: 'Structure' })).getAllByRole('listitem')
    expect(steps.length).toBeGreaterThanOrEqual(4)
    expect(within(workout).getByRole('link', { name: 'Details' }).getAttribute('href')).toBe('/library/workout/th')
    expect(within(workout).getByRole('button', { name: 'Edit a copy' })).toBeTruthy()
    expect(within(workout).getByRole('button', { name: 'Add to Plan' })).toBeTruthy()
    // The row is marked, for the eye and for a screen reader.
    expect(rowOf(/2×20 Threshold/u).hasAttribute('data-selected')).toBe(true)
    expect(within(rowOf(/2×20 Threshold/u)).getByRole('link').getAttribute('aria-current')).toBe('true')
    expect(document.querySelectorAll('tr[data-selected]')).toHaveLength(1)
  })

  it('shows the workout an address names, so a reload keeps it', async () => {
    showLibrary('/library?workout=ss')
    await table()
    expect(within(pane('Workout')).getByRole('heading', { level: 3 }).textContent).toBe('3×12 Sweet Spot')
    expect(rowOf(/3×12 Sweet Spot/u).hasAttribute('data-selected')).toBe(true)
  })

  it('shows nothing for an address that names no workout of the list', async () => {
    showLibrary('/library?workout=no-such-workout')
    await table()
    expect(noPane('Workout')).toBe(true)
    expect(document.querySelector('tr[data-selected]')).toBeNull()
  })

  it('closes with its button, with Escape, and with the browser’s Back', async () => {
    showLibrary()
    await table()
    const pick = () => click(within(rowOf(/Endurance 60/u)).getAllByRole('cell')[0]!)
    await pick()
    await click(within(pane('Workout')).getByRole('button', { name: 'Close workout' }))
    await waitFor(() => expect(noPane('Workout')).toBe(true))
    expect(address()).toBe('/library')

    await pick()
    expect(address()).toBe('/library?workout=end')
    await press('Escape')
    await waitFor(() => expect(noPane('Workout')).toBe(true))
    expect(address()).toBe('/library')

    await pick()
    await act(async () => {
      window.history.back()
    })
    await waitFor(() => expect(noPane('Workout')).toBe(true))
    expect(address()).toBe('/library')
  })

  it('adds one step to the browser’s history when it opens, and none as the selection moves', async () => {
    showLibrary()
    await table()
    const before = historyIndex()
    await click(within(rowOf(/Endurance 60/u)).getAllByRole('cell')[0]!)
    expect(historyIndex()).toBe(before + 1)
    await click(within(rowOf(/2×20 Threshold/u)).getAllByRole('cell')[0]!)
    await press('ArrowDown')
    expect(address()).not.toBe('/library?workout=th')
    expect(historyIndex()).toBe(before + 1)
  })

  it('moves the selection from row to row with Up and Down, and stops at the table’s ends', async () => {
    showLibrary()
    const ids = await order()
    await click(document.querySelector(`tr[data-workout="${ids[1]!}"] td`)!)
    expect(address()).toBe(`/library?workout=${ids[1]!}`)
    await press('ArrowDown')
    expect(address()).toBe(`/library?workout=${ids[2]!}`)
    // The keyboard's focus follows, so Tab goes on from the row that is picked.
    expect((document.activeElement as HTMLElement).dataset['selectId']).toBe(ids[2])
    await press('ArrowUp')
    await press('ArrowUp')
    expect(address()).toBe(`/library?workout=${ids[0]!}`)
    await press('ArrowUp')
    expect(address()).toBe(`/library?workout=${ids[0]!}`)
    // Left and Right are not a table's.
    await press('ArrowRight')
    expect(address()).toBe(`/library?workout=${ids[0]!}`)
    expect(within(pane('Workout')).getByRole('heading', { level: 3 }).textContent).toBe(within(document.querySelector(`tr[data-workout="${ids[0]!}"]`) as HTMLElement).getByRole('link').textContent)
  })

  it('moves only the keyboard’s focus while nothing is picked, and Enter then picks the row', async () => {
    showLibrary()
    const ids = await order()
    const link = (id: string) => document.querySelector<HTMLElement>(`tr[data-workout="${id}"] a`)!
    link(ids[0]!).focus()
    await press('ArrowDown')
    expect(document.activeElement).toBe(link(ids[1]!))
    expect(address()).toBe('/library')
    expect(noPane('Workout')).toBe(true)
    // Enter on a link is its click.
    await click(link(ids[1]!))
    expect(address()).toBe(`/library?workout=${ids[1]!}`)
    // With no row focused and none picked, the arrows are the page's (they scroll it).
    await press('Escape')
    await waitFor(() => expect(noPane('Workout')).toBe(true))
    ;(document.activeElement as HTMLElement).blur()
    await press('ArrowDown')
    expect(address()).toBe('/library')
  })

  it('leaves the arrow keys to the search field, a menu and the filters', async () => {
    showLibrary('/library?workout=th')
    await table()
    const search = screen.getByLabelText('Search workouts')
    search.focus()
    await press('ArrowDown', search)
    expect(address()).toBe('/library?workout=th')
    await click(within(rowOf(/2×20 Threshold/u)).getByRole('button', { name: 'Actions for 2×20 Threshold' }))
    const item = within(screen.getByRole('menu', { name: 'Actions for 2×20 Threshold' })).getAllByRole('menuitem')[0]!
    await press('ArrowDown', item)
    expect(address()).toBe('/library?workout=th')
    // Escape closes the menu first; the inspector stays.
    await press('Escape', item)
    expect(pane('Workout')).toBeTruthy()
    // A modified arrow is the browser's (Alt and Left is Back).
    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'ArrowDown', altKey: true })
    })
    expect(address()).toBe('/library?workout=th')
  })

  it('keeps what is picked through a search that hides its row, and goes to the first row from there', async () => {
    showLibrary('/library?workout=th')
    await table()
    fireEvent.change(screen.getByLabelText('Search workouts'), { target: { value: 'sweet' } })
    expect(within(pane('Workout')).getByRole('heading', { level: 3 }).textContent).toBe('2×20 Threshold')
    ;(document.activeElement as HTMLElement).blur()
    await press('ArrowDown', document.body)
    expect(address()).toBe('/library?workout=ss')
  })

  it('puts the workout on a day of the Plan: this week’s days and the weeks after, with Undo', async () => {
    seedEntry(plan, profileId, 1, '2026-10-16', rec)
    showLibrary('/library?workout=th')
    await table()
    const workout = pane('Workout')
    const add = within(workout).getByRole('button', { name: 'Add to Plan' })
    await waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false))
    expect(add.getAttribute('aria-expanded')).toBe('false')
    await click(add)
    expect(add.getAttribute('aria-expanded')).toBe('true')
    const chooser = within(workout).getByRole('region', { name: 'Add 2×20 Threshold to a day' })
    expect(within(chooser).getByTestId('add-week-range').textContent).toBe('12 – 18 Oct')
    const days = within(chooser).getAllByRole('button', { name: /^Add to / })
    expect(days.map((day) => day.textContent)).toEqual(['Mon 12Rest', 'Tue 13Rest', 'Wed 14RestTodayAdd', 'Thu 15RestAdd', 'Fri 16Recovery Spin 40Add', 'Sat 17RestAdd', 'Sun 18RestAdd'])
    // A day that has passed can't be planned (it has no Add), and neither can a week that has.
    expect(days.map((day) => (day as HTMLButtonElement).disabled)).toEqual([true, true, false, false, false, false, false])
    expect((within(chooser).getByRole('button', { name: 'Previous week' }) as HTMLButtonElement).disabled).toBe(true)
    await click(within(chooser).getByRole('button', { name: 'Next week' }))
    expect(within(chooser).getByTestId('add-week-range').textContent).toBe('19 – 25 Oct')
    await click(within(chooser).getByRole('button', { name: 'Add to Tuesday 20 October' }))
    await waitFor(() => expect(plan.live(profileId).map((row) => row.day).sort()).toEqual(['2026-10-16', '2026-10-20']))
    // The chooser closes, the inspector stays, and Undo takes the workout off again.
    await waitFor(() => expect(within(workout).queryByRole('region', { name: 'Add 2×20 Threshold to a day' })).toBeNull())
    const bar = await screen.findByTestId('undo-bar')
    expect(bar.textContent).toContain('2×20 Threshold added to Tuesday 20 October')
    await click(within(bar).getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(plan.live(profileId).map((row) => row.day)).toEqual(['2026-10-16']))
    expect(pane('Workout')).toBeTruthy()
  })

  it('opens the editor from the pane, and the workout’s page from Details', async () => {
    showLibrary('/library?workout=th')
    await table()
    await click(within(pane('Workout')).getByRole('button', { name: 'Edit a copy' }))
    // On a computer the editor is a page (desktopPages.test.tsx), in the Library's place.
    expect(await screen.findByRole('region', { name: 'Edit a copy' })).toBeTruthy()
    unmount()
    showLibrary('/library?workout=th')
    await table()
    await click(within(pane('Workout')).getByRole('link', { name: 'Details' }))
    expect(address()).toBe('/library/workout/th')
    expect(noPane('Workout')).toBe(true)
  })

  it('offers no edit for an FTP test, which can’t be copied', async () => {
    showLibrary('/library')
    const ramp = within(await table()).getByRole('row', { name: /^Ramp Test \(FTP-based\)/u })
    await click(within(ramp).getAllByRole('cell')[0]!)
    const workout = pane('Workout')
    expect(within(workout).queryByRole('button', { name: /^Edit/u })).toBeNull()
    // An open-ended test has no planned length or load to show.
    expect(figures(workout, 'Planned load')).toEqual(['DurationOpen-ended', 'IF–', 'TSS–', 'Peak–'])
  })

  it('shows the collection whose row is picked: what it is for, its size, and whether it is on the Plan', async () => {
    plan.goals = ['raise_ftp']
    showLibrary('/library/collections')
    const collections = await screen.findByRole('table', { name: 'Collections' })
    await click(collections.querySelector('tr[data-collection="ftp-builder-8"] td')!)
    expect(address()).toBe('/library/collections?collection=ftp-builder-8')
    const collection = pane('Collection')
    expect(within(collection).getByRole('heading', { level: 3 }).textContent).toBe('FTP Builder · 8 weeks')
    expect(within(collection).getByText('Raise my FTP · Get faster')).toBeTruthy()
    await waitFor(() => expect(within(collection).getByText('Suggested')).toBeTruthy())
    expect(within(collection).getByRole('img', { name: '8 weeks at a glance' })).toBeTruthy()
    expect(figures(collection, '4 rides a week · 4.5–6 h a week')).toEqual(['Weeks8', 'Rides a week4', 'Hours a week4.5–6'])
    await waitFor(() => expect(within(collection).getByTestId('collection-plan-status').textContent).toBe('Not on your Plan yet'))
    expect(within(collection).queryByRole('button', { name: 'Remove from Plan' })).toBeNull()
    expect(within(collection).getByRole('link', { name: 'Details' }).getAttribute('href')).toBe('/library/collection/ftp-builder-8')
    // Add to Plan is the sheet that chooses the start week and the days.
    await click(within(collection).getByRole('button', { name: 'Add to Plan' }))
    expect(await screen.findByRole('dialog', { name: /^Add .* to Plan$/u })).toBeTruthy()
  })

  it('moves through the collections with Up and Down, in the order they are listed', async () => {
    showLibrary('/library/collections')
    const collections = await screen.findByRole('table', { name: 'Collections' })
    const ids = [...collections.querySelectorAll<HTMLElement>('tr[data-collection]')].map((row) => row.dataset['collection']!)
    await click(collections.querySelector(`tr[data-collection="${ids[0]!}"] td`)!)
    await press('ArrowDown')
    expect(address()).toBe(`/library/collections?collection=${ids[1]!}`)
    await press('Escape')
    await waitFor(() => expect(noPane('Collection')).toBe(true))
  })

  it('lets a selection go when the tab changes', async () => {
    showLibrary('/library?workout=th')
    await table()
    await click(screen.getByRole('tab', { name: 'Collections' }))
    expect(address()).toBe('/library/collections')
    expect(noPane('Workout')).toBe(true)
  })

  it('has no inspector on an iPad or a phone: a row opens its page, whatever the address says', async () => {
    showLibrary('/library?workout=th', { desktop: false })
    const link = await screen.findByRole('link', { name: /2×20 Threshold/u })
    expect(noPane('Workout')).toBe(true)
    await click(link)
    expect(window.location.pathname).toBe('/library/workout/th')
  })
})

describe('the inspector in the shell', () => {
  const anna: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }

  async function mountApp(path: string, options: { desktop?: boolean } = {}): Promise<void> {
    if (options.desktop !== false) restore = asDesktop()
    window.history.replaceState(null, '', path)
    window.localStorage.clear()
    const backend = new FakeBackend()
    backend.session = { id: 'household-1' }
    backend.password = 'correct horse'
    backend.ridersByHousehold.set('household-1', [anna])
    const server = testProfileServices()
    server.backend.rows.set('rider-a', { revision: 3, details: withGoals(emptyDetails, ['raise_ftp']) })
    const store = new AccountStore({ backend, memory: inMemoryRiderMemory({ 'household-1': 'rider-a' }) })
    render(
      <AppContext.Provider value={{ store, history, profile: server.services, strava: new FakeStrava(), intervals: new FakeIntervals() }}>
        <LibraryProvider services={{ backend: library, loadCatalog: () => Promise.resolve(catalog) }}>
          <PlanProvider services={{ backend: plan }}>
            <App />
          </PlanProvider>
        </LibraryProvider>
      </AppContext.Provider>,
    )
    await act(async () => {
      await store.start()
    })
  }

  const slot = (): HTMLElement => document.querySelector('.inspector-slot') as HTMLElement
  const shell = (): HTMLElement => document.querySelector('.app') as HTMLElement

  it('is drawn in the shell’s slot, beside the page and not in it, and the page makes room while it is there', async () => {
    await mountApp('/library')
    await screen.findByRole('table', { name: 'Curated' })
    expect(slot().parentElement).toBe(shell())
    expect(slot().childElementCount).toBe(0)
    expect(shell().hasAttribute('data-inspector')).toBe(false)
    await click(within(screen.getByRole('row', { name: /2×20 Threshold/u })).getAllByRole('cell')[0]!)
    const workout = pane('Workout')
    expect(slot().contains(workout)).toBe(true)
    expect(screen.getByRole('main').contains(workout)).toBe(false)
    expect(shell().hasAttribute('data-inspector')).toBe(true)
    await press('Escape')
    await waitFor(() => expect(slot().childElementCount).toBe(0))
    expect(shell().hasAttribute('data-inspector')).toBe(false)
  })

  it('goes with the page that filled it, and comes back with the section', async () => {
    await mountApp('/library?workout=th')
    await screen.findByRole('table', { name: 'Curated' })
    expect(pane('Workout')).toBeTruthy()
    const sections = screen.getByRole('navigation', { name: 'Sections' })
    await click(within(sections).getByRole('link', { name: 'Today' }))
    await waitFor(() => expect(slot().childElementCount).toBe(0))
    expect(shell().hasAttribute('data-inspector')).toBe(false)
    // The section's tab brings its screen back as it was left: the same workout picked.
    await click(within(sections).getByRole('link', { name: 'Library' }))
    await screen.findByRole('table', { name: 'Curated' })
    expect(address()).toBe('/library?workout=th')
    expect(pane('Workout')).toBeTruthy()
  })

  it('holds nothing for Profile: its goals are a section of the page, on Training and in Settings alike', async () => {
    await mountApp('/profile')
    const goals = await screen.findByRole('region', { name: 'What are you training for?' })
    expect(slot().contains(goals)).toBe(false)
    expect(slot().childElementCount).toBe(0)
    expect(screen.queryByRole('complementary', { name: 'Goals' })).toBeNull()
    expect(shell().hasAttribute('data-inspector')).toBe(false)
    await click(within(screen.getByRole('navigation', { name: 'Profile' })).getByRole('link', { name: 'Settings' }))
    expect(slot().childElementCount).toBe(0)
    expect(shell().hasAttribute('data-inspector')).toBe(false)
  })

  it('has nothing in it on an iPad: the slot stays empty', async () => {
    await mountApp('/library?workout=th', { desktop: false })
    await screen.findByRole('link', { name: /2×20 Threshold/u })
    expect(slot().childElementCount).toBe(0)
    expect(shell().hasAttribute('data-inspector')).toBe(false)
  })
})
