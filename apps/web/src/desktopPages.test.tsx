// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Rider, emptyDetails, makeWorkout, workoutToJSON } from '@openhammy/domain'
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
import { askToLeave, holdScreen, isHeld } from './nav/leaveGuard'
import { FakePlan } from './plan/fakePlan'
import { NoticeBar } from './plan/NoticeBar'
import { PlanPage } from './plan/PlanPage'
import { PlanProvider } from './plan/PlanProvider'
import { seedEntry } from './plan/testPlan'
import { PlanTestProviders } from './plan/testProviders'
import { testProfileServices } from './profile/testServices'
import { inMemoryRiderMemory } from './riders/memory'
import { navigate } from './router'
import { FakeIntervals } from './intervals/fakeIntervals'
import { FakeStrava } from './strava/fakeStrava'
import { asDesktop } from './ui/testDesktop'

// The desktop look's pages and dialog that take the place of a phone's sheets: a workout's page with
// its add-to-day inspector, the workout editor as a page that holds the screen while it has unsaved
// changes, and Add a workout as a dialog of two panes. What they look like is the screenshot pass's
// (apps/e2e); the phone's and the iPad's sheets are checked where they always were (library.test.tsx,
// plan.test.tsx), and here only that they are still what those devices get.

const rider: Rider = { id: profileId, slot: 1, name: 'Anna' }
// Wednesday 14 October 2026, 10:00.
const now = new Date(2026, 9, 14, 10, 0)
const th = plannedFromFixture('th')

let restore: (() => void) | undefined
let plan: FakePlan
let history: FakeHistory
let library: FakeLibrary

function mount(ui: React.ReactNode, path: string, options: { desktop?: boolean } = {}) {
  if (options.desktop !== false) restore = asDesktop()
  window.history.replaceState(null, '', path)
  window.localStorage.clear()
  return render(
    <PlanTestProviders plan={plan} history={history}>
      <LibraryProvider services={{ backend: library, loadCatalog: () => Promise.resolve(catalog) }}>
        {ui}
        <NoticeBar />
      </LibraryProvider>
    </PlanTestProviders>,
  )
}

/** Add step (or Add repeat) opens its card on the button; Add puts what it holds in the list. */
const addFromCard = async (editor: HTMLElement, button: 'Add step' | 'Add repeat' = 'Add step') => {
  await click(within(editor).getByRole('button', { name: button }))
  await click(screen.getByTestId(button === 'Add step' ? 'add-step-add' : 'add-repeat-add'))
}
const click = async (element: Element) => {
  await act(async () => {
    fireEvent.click(element)
  })
}
const press = async (key: string, on: Element | Window = window, init: KeyboardEventInit = {}) => {
  await act(async () => {
    fireEvent.keyDown(on, { key, ...init })
  })
}
/** Lets what the browser does a moment later (a step of its history) happen. */
const settle = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}
const address = (): string => window.location.pathname + window.location.search
const pane = (name: string): HTMLElement => screen.getByRole('complementary', { name })
const noPane = (name: string): boolean => screen.queryByRole('complementary', { name }) === null
const live = () => plan.live(profileId)
const discard = () => screen.queryByRole('alertdialog', { name: 'Discard your changes?' })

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

describe('a workout’s page on a computer', () => {
  const show = (path = '/library/workout/th', options?: { desktop?: boolean }) => mount(<LibraryPage rider={rider} now={now} />, path, options)
  const title = () => screen.findByRole('heading', { level: 2, name: '2×20 Threshold' })

  it('has a bar with the way back, the workout’s name and what can be done with it', async () => {
    show()
    await title()
    const bar = document.querySelector('.page-head') as HTMLElement
    const back = within(bar).getByRole('link', { name: 'Library' })
    expect(back.getAttribute('href')).toBe('/library')
    expect(bar.querySelector('.bar-title')?.textContent).toBe('2×20 Threshold')
    const actions = within(within(bar).getByTestId('pinned-actions'))
    expect(actions.getAllByRole('button').map((button) => button.textContent?.trim())).toEqual(['Edit a copy', 'Add to Plan'])
    expect(within(bar).getByRole('button', { name: 'More for 2×20 Threshold' })).toBeTruthy()
    // The name is the page's heading once, not twice.
    expect(screen.getAllByRole('heading', { name: '2×20 Threshold' })).toHaveLength(1)
  })

  it('lists the steps as a table, the watts at the rider’s FTP in a column of their own', async () => {
    show()
    await title()
    const table = screen.getByRole('table', { name: 'Structure' })
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Block', 'Target', 'Power at FTP 250 W', 'Time'])
    const cells = (name: RegExp) => within(within(table).getByRole('row', { name })).getAllByRole('cell').map((cell) => cell.textContent)
    expect(cells(/^Interval · Z4/u)).toEqual(['97%', '243 W', '20:00'])
    expect(cells(/^Repeat ×2/u)).toEqual(['20:00 Z4 + 5:00 Z1', '', '50:00'])
    expect(within(table).getByRole('row', { name: /^Interval · Z4/u }).getAttribute('data-depth')).toBe('1')
    expect(document.querySelector('.structure-list')).toBeNull()
  })

  it('leaves the watts out of the table until there is an FTP', async () => {
    library.ftpWatts = null
    show()
    await title()
    const table = screen.getByRole('table', { name: 'Structure' })
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Block', 'Target', 'Time'])
    expect(within(pane('Add to Plan')).queryByText(/Watts follow your FTP/u)).toBeNull()
  })

  it('puts the workout on a day from its inspector, with Undo, and says how its time splits between the zones', async () => {
    seedEntry(plan, profileId, 1, '2026-10-16', plannedFromFixture('rec'))
    show()
    await title()
    const inspector = pane('Add to Plan')
    const zones = within(within(inspector).getByRole('region', { name: 'Time in zone' })).getAllByRole('listitem')
    expect(zones.map((zone) => zone.textContent)).toEqual(['Z1 Active recovery19:00', 'Z2 Endurance11:00', 'Z4 Threshold40:00'])
    const chooser = within(inspector).getByRole('region', { name: 'Add 2×20 Threshold to a day' })
    const days = within(chooser).getAllByRole('button', { name: /^Add to / })
    expect(days).toHaveLength(7)
    // A day that has passed can't be planned; one that holds a workout says so and can still take another.
    expect((days[0] as HTMLButtonElement).disabled).toBe(true)
    expect(days[4]!.textContent).toContain('Recovery Spin 40')
    await click(within(chooser).getByRole('button', { name: 'Add to Thursday 15 October' }))
    await waitFor(() => expect(live().map((row) => row.day).sort()).toEqual(['2026-10-15', '2026-10-16']))
    const bar = await screen.findByTestId('undo-bar')
    expect(bar.textContent).toContain('2×20 Threshold added to Thursday 15 October')
    // It stays on the workout's page, and the day now says what it holds.
    expect(address()).toBe('/library/workout/th')
    await waitFor(() => expect(within(chooser).getByRole('button', { name: 'Add to Thursday 15 October' }).textContent).toContain('2×20 Threshold'))
    await click(within(bar).getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(live().map((row) => row.day)).toEqual(['2026-10-16']))
  })

  it('puts the inspector away and brings it back with Add to Plan in the bar, and away with Escape', async () => {
    show()
    await title()
    const toggle = within(screen.getByTestId('pinned-actions')).getByRole('button', { name: 'Add to Plan' })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    await click(toggle)
    expect(noPane('Add to Plan')).toBe(true)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    await click(toggle)
    expect(pane('Add to Plan')).toBeTruthy()
    await press('Escape')
    expect(noPane('Add to Plan')).toBe(true)
    await click(toggle)
    await click(within(pane('Add to Plan')).getByRole('button', { name: 'Close add to plan' }))
    expect(noPane('Add to Plan')).toBe(true)
  })

  it('shows a collection’s workout as a page too, without the add-to-day inspector', async () => {
    const collection = catalog.collections[0]!
    const slot = collection.weeks[0]!.workouts[0]!
    show(`/library/collection/${collection.id}/${slot.id}`)
    await screen.findByRole('heading', { level: 2, name: slot.name })
    const bar = document.querySelector('.page-head') as HTMLElement
    expect(within(bar).getByRole('link', { name: collection.name })).toBeTruthy()
    expect(screen.getByRole('table', { name: 'Structure' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Add to Plan' })).toBeNull()
    expect(noPane('Add to Plan')).toBe(true)
  })

  it('is the page it was on an iPad or a phone: the steps as a list, the actions under the title, no inspector', async () => {
    show('/library/workout/th', { desktop: false })
    await title()
    expect(screen.queryByRole('table')).toBeNull()
    expect(document.querySelector('.structure-list')).not.toBeNull()
    expect(document.querySelector('.page-head')).toBeNull()
    expect(within(screen.getByTestId('pinned-actions')).getAllByRole('button').map((button) => button.textContent)).toEqual(['Edit a copy'])
    expect(noPane('Add to Plan')).toBe(true)
  })
})

describe('the workout editor as a page', () => {
  const show = (path = '/library/workout/th') => mount(<LibraryPage rider={rider} now={now} />, path)
  const open = async (): Promise<HTMLElement> => {
    show()
    await screen.findByRole('heading', { level: 2, name: '2×20 Threshold' })
    await click(within(screen.getByTestId('pinned-actions')).getByRole('button', { name: 'Edit a copy' }))
    return screen.getByRole('region', { name: 'Edit a copy' })
  }
  const rows = () => [...document.querySelectorAll<HTMLElement>('.step-main')]
  const times = () => rows().map((row) => row.querySelector('.step-time')?.textContent)
  const closed = () => screen.queryByRole('region', { name: 'Edit a copy' }) === null

  it('takes the workout’s place as a page, not a dialog, with Undo, Redo, Cancel and Save in its bar', async () => {
    const editor = await open()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('heading', { level: 2, name: '2×20 Threshold' })).toBeNull()
    expect(noPane('Add to Plan')).toBe(true)
    const bar = editor.querySelector('.page-head') as HTMLElement
    expect(within(bar).getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent)).toEqual(['Undo', 'Redo', 'Cancel', 'Save workout'])
    expect((within(editor).getByLabelText('Workout name') as HTMLInputElement).value).toBe('2×20 Threshold Copy')
    expect(within(editor).getByRole('button', { name: 'Add step' })).toBeTruthy()
    expect(within(editor).getByRole('button', { name: 'Add repeat' })).toBeTruthy()
    // The address stays the workout's: the editor is something open over it.
    expect(address()).toBe('/library/workout/th')
  })

  it('shows the selected step in the inspector, where it is changed; Escape lets the step go before it closes the page', async () => {
    const editor = await open()
    expect(noPane('Step')).toBe(true)
    await click(rows()[3]!)
    const step = pane('Step')
    expect(within(step).getByRole('heading', { level: 2 }).textContent).toBe('Step · Interval · Z4')
    expect(within(step).getByText('Step 3 of 5 · in Repeat ×2')).toBeTruthy()
    const details = within(step).getByRole('region', { name: 'Step details' })
    expect(rows()[3]!.getAttribute('aria-current')).toBe('true')
    await click(within(details).getByRole('button', { name: 'Longer by 15 seconds' }))
    expect(times()[3]).toBe('20:15')
    await click(within(editor).getByRole('button', { name: 'Undo' }))
    expect(times()[3]).toBe('20:00')
    await click(within(editor).getByRole('button', { name: 'Redo' }))
    expect(times()[3]).toBe('20:15')
    await press('Escape')
    expect(noPane('Step')).toBe(true)
    expect(closed()).toBe(false)
    expect(discard()).toBeNull()
    // With nothing selected, Escape asks to close: there are changes, so it asks first.
    await press('Escape')
    expect(discard()).not.toBeNull()
  })

  it('keeps moving a step with Alt and the arrow keys, and undoing it', async () => {
    const editor = await open()
    const before = times()
    await press('ArrowDown', rows()[0]!, { altKey: true })
    expect(times()).toEqual([before[1], before[0], ...before.slice(2)])
    await click(within(editor).getByRole('button', { name: 'Undo' }))
    expect(times()).toEqual(before)
  })

  it('closes at once from Cancel when nothing changed, and asks first when something did', async () => {
    const editor = await open()
    await click(within(editor).getByRole('button', { name: 'Cancel' }))
    expect(closed()).toBe(true)
    await screen.findByRole('heading', { level: 2, name: '2×20 Threshold' })

    await click(within(screen.getByTestId('pinned-actions')).getByRole('button', { name: 'Edit a copy' }))
    const again = screen.getByRole('region', { name: 'Edit a copy' })
    await addFromCard(again)
    await click(within(again).getByRole('button', { name: 'Cancel' }))
    await click(within(discard()!).getByRole('button', { name: 'Keep editing' }))
    expect(closed()).toBe(false)
    // The six rows it opened with, and the step that was added.
    expect(rows()).toHaveLength(7)
    await click(within(again).getByRole('button', { name: 'Cancel' }))
    await click(within(discard()!).getByRole('button', { name: 'Discard' }))
    expect(closed()).toBe(true)
    expect(library.rows.size).toBe(0)
  })

  it('holds the screen: going elsewhere with unsaved changes asks first, and goes on after Discard', async () => {
    const editor = await open()
    await addFromCard(editor)
    await act(async () => navigate('/library/collections'))
    expect(address()).toBe('/library/workout/th')
    await click(within(discard()!).getByRole('button', { name: 'Keep editing' }))
    expect(closed()).toBe(false)
    expect(address()).toBe('/library/workout/th')

    await act(async () => navigate('/library/collections'))
    await click(within(discard()!).getByRole('button', { name: 'Discard' }))
    expect(address()).toBe('/library/collections')
    expect(closed()).toBe(true)
    await screen.findByRole('table', { name: 'Collections' })
    expect(isHeld()).toBe(false)
  })

  it('lets a move elsewhere through, and closes, when nothing has changed', async () => {
    await open()
    await act(async () => navigate('/library/collections'))
    expect(address()).toBe('/library/collections')
    expect(closed()).toBe(true)
    expect(discard()).toBeNull()
  })

  it('closes with the browser’s Back, which asks first when there are changes', async () => {
    const editor = await open()
    await act(async () => window.history.back())
    await settle()
    expect(closed()).toBe(true)
    expect(address()).toBe('/library/workout/th')
    await screen.findByRole('heading', { level: 2, name: '2×20 Threshold' })

    await click(within(screen.getByTestId('pinned-actions')).getByRole('button', { name: 'Edit a copy' }))
    const again = screen.getByRole('region', { name: 'Edit a copy' })
    expect(again).not.toBe(editor)
    await addFromCard(again)
    await act(async () => window.history.back())
    await settle()
    expect(closed()).toBe(false)
    await click(within(discard()!).getByRole('button', { name: 'Discard' }))
    await settle()
    expect(closed()).toBe(true)
    expect(address()).toBe('/library/workout/th')
  })

  it('saves the copy and opens its page, without asking about the changes it has just saved', async () => {
    const editor = await open()
    await addFromCard(editor)
    await click(within(editor).getByRole('button', { name: 'Save workout' }))
    await screen.findByRole('heading', { level: 2, name: '2×20 Threshold Copy' })
    expect(discard()).toBeNull()
    expect(closed()).toBe(true)
    const row = [...library.rows.values()][0]!
    expect(row.name).toBe('2×20 Threshold Copy')
    expect(address()).toBe(`/library/workout/${row.id}`)
    expect(isHeld()).toBe(false)
  })

  it('puts the screen under it back where it was when it closes onto it, and not when it opens another page', async () => {
    const scrolls = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const scrolled = (y: number) => Object.defineProperty(window, 'scrollY', { value: y, configurable: true })
    try {
      show()
      await screen.findByRole('heading', { level: 2, name: '2×20 Threshold' })
      scrolled(800)
      await click(within(screen.getByTestId('pinned-actions')).getByRole('button', { name: 'Edit a copy' }))
      scrolls.mockClear()
      await click(within(screen.getByRole('region', { name: 'Edit a copy' })).getByRole('button', { name: 'Cancel' }))
      expect(closed()).toBe(true)
      expect(scrolls).toHaveBeenCalledWith(0, 800)

      await click(within(screen.getByTestId('pinned-actions')).getByRole('button', { name: 'Edit a copy' }))
      const editor = screen.getByRole('region', { name: 'Edit a copy' })
      await addFromCard(editor)
      scrolls.mockClear()
      await click(within(editor).getByRole('button', { name: 'Save workout' }))
      await screen.findByRole('heading', { level: 2, name: '2×20 Threshold Copy' })
      expect(scrolls).not.toHaveBeenCalledWith(0, 800)
    } finally {
      scrolls.mockRestore()
      scrolled(0)
    }
  })

  it('puts back the scroll the screen was left at, not the one the browser cut it to under the shorter editor', async () => {
    const scrolls = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    // As in a browser: while the editor page (shorter than the workout page) is on screen, the scroll is cut to its maximum.
    Object.defineProperty(window, 'scrollY', { get: () => (document.querySelector('.editor-page') === null ? 494 : 245), configurable: true })
    try {
      show()
      await screen.findByRole('heading', { level: 2, name: '2×20 Threshold' })
      await click(within(screen.getByTestId('pinned-actions')).getByRole('button', { name: 'Edit a copy' }))
      scrolls.mockClear()
      await click(within(screen.getByRole('region', { name: 'Edit a copy' })).getByRole('button', { name: 'Cancel' }))
      expect(closed()).toBe(true)
      expect(scrolls).toHaveBeenCalledWith(0, 494)
      expect(scrolls).not.toHaveBeenCalledWith(0, 245)
    } finally {
      scrolls.mockRestore()
      Object.defineProperty(window, 'scrollY', { value: 0, configurable: true })
    }
  })

  it('opens at its top without the focus scrolling it down', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    try {
      const editor = await open()
      const calls = focus.mock.contexts.flatMap((element, at) => (element === editor ? [focus.mock.calls[at]] : []))
      expect(calls).toEqual([[{ preventScroll: true }]])
    } finally {
      focus.mockRestore()
    }
  })

  it('asks for a name on the page before it saves a new workout', async () => {
    mount(<LibraryPage rider={rider} now={now} />, '/library/mine')
    await click((await screen.findAllByRole('button', { name: 'New workout' }))[0]!)
    const editor = screen.getByRole('region', { name: 'New workout' })
    expect(document.activeElement).toBe(within(editor).getByLabelText('Workout name'))
    await click(within(editor).getByRole('button', { name: 'Save workout' }))
    expect(within(editor).getByRole('alert').textContent).toBe('A name is needed to save.')
    expect(library.rows.size).toBe(0)
  })
})

describe('the editor’s page in the shell', () => {
  const anna: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }

  async function mountApp(path: string): Promise<void> {
    restore = asDesktop()
    window.history.replaceState(null, '', path)
    window.localStorage.clear()
    const backend = new FakeBackend()
    backend.session = { id: 'household-1' }
    backend.password = 'correct horse'
    backend.ridersByHousehold.set('household-1', [anna])
    const server = testProfileServices()
    server.backend.rows.set('rider-a', { revision: 3, details: emptyDetails })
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

  const sections = () => within(screen.getByRole('navigation', { name: 'Sections' }))
  const openEditor = async (): Promise<HTMLElement> => {
    await mountApp('/library/workout/th')
    await screen.findByRole('heading', { level: 2, name: '2×20 Threshold' })
    await click(within(screen.getByTestId('pinned-actions')).getByRole('button', { name: 'Edit a copy' }))
    return screen.getByRole('region', { name: 'Edit a copy' })
  }

  it('keeps the sidebar live, and a section clicked with unsaved changes asks before it opens', async () => {
    const editor = await openEditor()
    expect(screen.getByRole('main').contains(editor)).toBe(true)
    await addFromCard(editor, 'Add repeat')
    await click(sections().getByRole('link', { name: 'Plan' }))
    expect(address()).toBe('/library/workout/th')
    await click(within(discard()!).getByRole('button', { name: 'Keep editing' }))
    expect(screen.getByRole('region', { name: 'Edit a copy' })).toBeTruthy()
    await click(sections().getByRole('link', { name: 'Plan' }))
    await click(within(discard()!).getByRole('button', { name: 'Discard' }))
    expect(window.location.pathname).toBe('/plan')
    await screen.findByRole('heading', { level: 1, name: 'Plan' })
  })

  it('closes when its own section is clicked, back to the screen it was opened from', async () => {
    await mountApp('/library')
    await screen.findByRole('table', { name: 'Curated' })
    await click(screen.getByRole('button', { name: 'Add workout' }))
    await click(screen.getByRole('menuitem', { name: 'New workout' }))
    expect(screen.getByRole('region', { name: 'New workout' })).toBeTruthy()
    expect(screen.queryByRole('table', { name: 'Curated' })).toBeNull()
    await click(sections().getByRole('link', { name: 'Library' }))
    expect(screen.queryByRole('region', { name: 'New workout' })).toBeNull()
    expect(await screen.findByRole('table', { name: 'Curated' })).toBeTruthy()
    expect(address()).toBe('/library')
  })
})

describe('holding the screen', () => {
  it('runs a move at once when nothing holds, and through the holder when something does', () => {
    const moves: string[] = []
    askToLeave(() => moves.push('free'))
    expect(moves).toEqual(['free'])
    let held: (() => void) | null = null
    const release = holdScreen((proceed) => {
      held = proceed
    })
    expect(isHeld()).toBe(true)
    askToLeave(() => {
      moves.push('held')
      // A move made as part of the one let through isn't asked about again.
      askToLeave(() => moves.push('inside'))
    })
    expect(moves).toEqual(['free'])
    held!()
    expect(moves).toEqual(['free', 'held', 'inside'])
    release()
    expect(isHeld()).toBe(false)
  })
})

describe('Add a workout on a computer', () => {
  const steady = (seconds: number, target: number) => ({ type: 'steady' as const, seconds, target })
  const show = (options?: { desktop?: boolean }) => mount(<PlanPage rider={rider} now={now} />, '/plan', options)
  const open = async (day = 'Thursday 15 October'): Promise<HTMLElement> => {
    await screen.findByTestId('week-range')
    // Beside the pane the day card offers a workout on a rest day: the day is chosen in the strip first.
    const strip = screen.queryByRole('list', { name: 'Days of the week' })
    if (strip !== null) await click(within(strip).getByRole('button', { name: new RegExp(`^${day.split(' ')[0]},`, 'u') }))
    await click(await screen.findByRole('button', { name: new RegExp(`^Add a workout on ${day}`, 'u') }))
    return screen.getByRole('dialog', { name: 'Add a workout' })
  }
  const picks = (dialog: HTMLElement) => [...dialog.querySelectorAll<HTMLElement>('.choice-pick')]
  const picked = (dialog: HTMLElement) => picks(dialog).filter((row) => row.getAttribute('aria-pressed') === 'true').map((row) => row.querySelector('b')?.textContent)
  const preview = (dialog: HTMLElement) => within(within(dialog).getByRole('region', { name: 'Preview' }))

  it('is a dialog of two panes: the list with its first row picked, and that workout’s profile, load and steps beside it', async () => {
    show()
    const dialog = await open()
    expect(picks(dialog)).toHaveLength(catalog.library.length)
    const first = catalog.library[0]!.name
    expect(picked(dialog)).toEqual([first])
    expect(preview(dialog).getByRole('heading', { level: 3 }).textContent).toBe(first)
    expect(within(dialog).getByRole('button', { name: `Add ${first}` })).toBeTruthy()
    // No row has a button of its own: the one at the foot adds what is picked.
    expect(within(dialog).getAllByRole('button', { name: /^Add / })).toHaveLength(1)
    expect(dialog.querySelector('.picker-target')?.textContent).toBe('Adds to Thu 15 Oct. Thu is empty.')
  })

  it('shows the row that is clicked, and adds it to the day from the foot', async () => {
    show()
    const dialog = await open()
    await click(within(dialog).getByRole('button', { name: /^2×20 Threshold/u }))
    expect(picked(dialog)).toEqual(['2×20 Threshold'])
    expect(preview(dialog).getByRole('heading', { level: 3 }).textContent).toBe('2×20 Threshold')
    expect(preview(dialog).getByText('Threshold · Curated')).toBeTruthy()
    expect([...preview(dialog).getByLabelText('Planned load').querySelectorAll('div')].map((item) => item.textContent)).toEqual(['Duration1:10:00', 'IF0.86', 'TSS87', 'Peak243 W'])
    expect(within(preview(dialog).getByRole('region', { name: 'Structure' })).getAllByRole('listitem').length).toBeGreaterThanOrEqual(4)
    await click(within(dialog).getByRole('button', { name: 'Add 2×20 Threshold' }))
    await waitFor(() => expect(live()).toHaveLength(1))
    expect(live()[0]).toMatchObject({ day: '2026-10-15', workoutId: 'th', workoutSource: 'library' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('says what the day holds already, and still adds a workout of the Library beside it', async () => {
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    show()
    await screen.findByTestId('week-range')
    // The heading's Add workout goes to the day chosen, today until another is.
    await click(screen.getByRole('button', { name: 'Add workout' }))
    const dialog = screen.getByRole('dialog', { name: 'Add a workout' })
    expect(dialog.querySelector('.picker-target')?.textContent).toBe('Adds to Wed 14 Oct. Wed already has 2×20 Threshold.')
    expect(within(dialog).queryByTestId('pick-day-taken')).toBeNull()
    await click(within(dialog).getByRole('button', { name: `Add ${catalog.library[0]!.name}` }))
    await waitFor(() => expect(live().map((row) => row.day)).toEqual(['2026-10-14', '2026-10-14']))
  })

  it('closes with Cancel, its close button and Escape, adding nothing', async () => {
    show()
    for (const close of [(dialog: HTMLElement) => click(within(dialog).getByRole('button', { name: 'Cancel' })), (dialog: HTMLElement) => click(within(dialog).getByRole('button', { name: 'Close' })), () => press('Escape')]) {
      await close(await open())
      expect(screen.queryByRole('dialog')).toBeNull()
    }
    expect(live()).toHaveLength(0)
  })

  it('moves the pick with Up and Down, and adds nothing until the button at the foot is pressed', async () => {
    show()
    const dialog = await open()
    const names = catalog.library.map((workout) => workout.name)
    await press('ArrowDown', picks(dialog)[0]!)
    expect(picked(dialog)).toEqual([names[1]])
    expect(document.activeElement).toBe(picks(dialog)[1])
    await press('ArrowUp', picks(dialog)[1]!)
    await press('ArrowUp', picks(dialog)[0]!)
    expect(picked(dialog)).toEqual([names[0]])
    await act(async () => {
      fireEvent.doubleClick(picks(dialog)[2]!)
    })
    await settle()
    expect(live()).toHaveLength(0)
    expect(screen.getByRole('dialog')).toBe(dialog)
  })

  it('narrows the list with the search, and has nothing to add when nothing matches', async () => {
    show()
    const dialog = await open()
    fireEvent.change(within(dialog).getByRole('searchbox', { name: 'Search workouts' }), { target: { value: 'tempo' } })
    expect(picks(dialog).map((row) => row.querySelector('b')?.textContent)).toEqual(['3×15 Tempo'])
    expect(picked(dialog)).toEqual(['3×15 Tempo'])
    expect(preview(dialog).getByRole('heading', { level: 3 }).textContent).toBe('3×15 Tempo')
    fireEvent.change(within(dialog).getByRole('searchbox', { name: 'Search workouts' }), { target: { value: 'no such workout' } })
    expect(within(dialog).getByTestId('pick-empty').textContent).toBe('No workouts match. Try a different search.')
    expect((within(dialog).getByRole('button', { name: 'Add' }) as HTMLButtonElement).disabled).toBe(true)
    expect(preview(dialog).queryByRole('heading')).toBeNull()
  })

  it('adds a collection’s workout from its week to a free day, with Undo, and not to a day that is taken', async () => {
    seedEntry(plan, profileId, 1, '2026-10-14', th)
    show()
    const dialog = await open()
    await click(within(dialog).getByRole('tab', { name: 'Collections' }))
    const collection = catalog.collections[0]!
    expect(within(dialog).getByTestId('pick-week').textContent).toBe('Week 1 · Base')
    const slot = collection.weeks[0]!.workouts[0]!
    expect(picked(dialog)).toEqual([slot.name])
    expect(preview(dialog).getByText(`${collection.name} · Week 1 · Base`)).toBeTruthy()
    await click(within(dialog).getByRole('button', { name: 'Next week' }))
    expect(within(dialog).getByTestId('pick-week').textContent).toMatch(/^Week 2/u)
    await click(within(dialog).getByRole('button', { name: 'Previous week' }))
    await click(within(dialog).getByRole('button', { name: `Add ${slot.name}` }))
    await waitFor(() => expect(live()).toHaveLength(2))
    expect(live().find((row) => row.day === '2026-10-15')?.workoutId).toBe(slot.id)
    expect((await screen.findByTestId('undo-bar')).textContent).toContain('Added 1 workout to your Plan')

    // Today holds a workout: with today chosen, the heading's Add workout goes there, and a collection's workout can't.
    await click(within(screen.getByRole('list', { name: 'Days of the week' })).getByRole('button', { name: /^Wednesday,/u }))
    await click(screen.getByRole('button', { name: 'Add workout' }))
    const taken = screen.getByRole('dialog', { name: 'Add a workout' })
    await click(within(taken).getByRole('tab', { name: 'Collections' }))
    expect(taken.querySelector('.picker-target')?.textContent).toContain('Wed already has 2×20 Threshold.')
    expect(within(taken).getByTestId('pick-day-taken')).toBeTruthy()
    expect((within(taken).getByRole('button', { name: `Add ${slot.name}` }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('lists the rider’s own workouts, or says there are none yet', async () => {
    show()
    const dialog = await open()
    await click(within(dialog).getByRole('tab', { name: 'My workouts' }))
    expect(within(dialog).getByTestId('pick-empty').textContent).toBe('No workouts of your own yet. Build one in the Library.')
    await click(within(dialog).getByRole('button', { name: 'Close' }))
    cleanup()
    restore?.()

    library.seed(profileId, { id: 'mine-1', name: 'My spin', document: workoutToJSON(makeWorkout([steady(1800, 0.5)])) })
    show()
    const again = await open()
    await click(within(again).getByRole('tab', { name: 'My workouts' }))
    await click(within(again).getByRole('button', { name: 'Add My spin' }))
    await waitFor(() => expect(live()).toHaveLength(1))
    expect(live()[0]).toMatchObject({ workoutSource: 'mine', name: 'My spin' })
  })

  it('stays a sheet whose rows each have their Add on an iPad or a phone', async () => {
    show({ desktop: false })
    const dialog = await open()
    expect(dialog.classList.contains('picker')).toBe(false)
    expect(within(dialog).getAllByRole('button', { name: /^Add / })).toHaveLength(catalog.library.length)
    expect(within(dialog).queryByRole('region', { name: 'Preview' })).toBeNull()
  })
})
