// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Rider } from '@openhammy/domain'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { FakeHistory } from './history/fakeHistory'
import { profileId } from './history/testRides'
import { FakeLibrary } from './library/fakeLibrary'
import { LibraryPage } from './library/LibraryPage'
import { LibraryProvider } from './library/LibraryProvider'
import { FakePlan } from './plan/fakePlan'
import { seedEntry } from './plan/testPlan'
import { PlanTestProviders } from './plan/testProviders'
import { asDesktop } from './ui/testDesktop'

// The desktop look's tables: the Library's workouts and collections. What they look like is the
// screenshot pass's to check (apps/e2e); these check what is on the page, where its links go and what
// its controls do. The same screens on a phone and an iPad are checked by each screen's own tests,
// which run without the desktop look. What the inspector shows of a row that is picked, and the
// keyboard, are inspector.test.tsx's. The Plan and History are a column beside a pane on a wide screen
// (planWide.test.tsx, historyWide.test.tsx).

const rider: Rider = { id: profileId, slot: 1, name: 'Anna' }
// Wednesday 14 October 2026, 10:00.
const now = new Date(2026, 9, 14, 10, 0)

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
      <LibraryProvider services={{ backend: library, loadCatalog: () => Promise.resolve(catalog) }}>{ui}</LibraryProvider>
    </PlanTestProviders>,
  )
}

const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element)
  })
}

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

describe('the Library on a computer', () => {
  const showLibrary = (path = '/library', options?: { desktop?: boolean }) => mount(<LibraryPage rider={rider} now={now} />, path, options)
  const rows = (table: HTMLElement) => within(table).getAllByRole('row').slice(1)

  it('lists the curated workouts as a table: name, focus, profile, length, IF and TSS at the rider’s FTP', async () => {
    showLibrary()
    const table = await screen.findByRole('table', { name: 'Curated' })
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Name', 'Focus', 'Profile', 'Time', 'IF', 'TSS', 'Actions'])
    expect(rows(table)).toHaveLength(11)
    const row = within(table).getByRole('row', { name: /2×20 Threshold/u })
    await waitFor(() => expect(within(row).getAllByRole('cell').slice(0, 5).map((cell) => cell.textContent)).toEqual(['Threshold', '', '1:10:00', '0.86', '87']))
    expect(within(row).getByRole('rowheader').textContent).toBe('2×20 Threshold')
    // The profile is a picture beside the words that say it.
    expect(row.querySelector('.chart-plot')?.getAttribute('aria-hidden')).toBe('true')
    // No cards, and nothing to ride from here.
    expect(screen.queryByRole('article')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Ride/u })).toBeNull()
  })

  it('leaves out the figures that can’t be known for the open-ended test', async () => {
    showLibrary()
    const table = await screen.findByRole('table', { name: 'Curated' })
    const open = within(table).getByRole('row', { name: /Ramp Test \(FTP-based\)/u })
    await waitFor(() => expect(within(table).getByRole('row', { name: /Endurance 60/u }).textContent).toContain('44'))
    expect(within(open).getAllByRole('cell').slice(2, 5).map((cell) => cell.textContent)).toEqual(['Open-ended', '–', '–'])
  })

  it('picks a workout by its name, or by a click anywhere on its row, but not by its menu; a second click opens its page', async () => {
    showLibrary()
    const table = await screen.findByRole('table', { name: 'Curated' })
    const row = within(table).getByRole('row', { name: /3×12 Sweet Spot/u })
    const link = within(row).getByRole('link', { name: '3×12 Sweet Spot' })
    expect(link.getAttribute('href')).toMatch(/^\/library\/workout\//u)
    await click(within(row).getByRole('button', { name: 'Actions for 3×12 Sweet Spot' }))
    expect(window.location.pathname).toBe('/library')
    expect(within(screen.getByRole('menu', { name: 'Actions for 3×12 Sweet Spot' })).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Add to collection', 'Edit a copy'])
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    await click(within(row).getAllByRole('cell')[2]!)
    expect(window.location.pathname + window.location.search).toBe('/library?workout=ss')
    expect(row.hasAttribute('data-selected')).toBe(true)
    await click(within(row).getAllByRole('cell')[2]!)
    expect(window.location.pathname).toBe(link.getAttribute('href'))
  })

  it('keeps a modified click on a row for the browser', async () => {
    showLibrary()
    const row = within(await screen.findByRole('table', { name: 'Curated' })).getByRole('row', { name: /3×12 Sweet Spot/u })
    await act(async () => {
      fireEvent.click(within(row).getAllByRole('cell')[2]!, { metaKey: true })
    })
    expect(window.location.pathname).toBe('/library')
  })

  it('searches and filters the table', async () => {
    showLibrary()
    const table = await screen.findByRole('table', { name: 'Curated' })
    fireEvent.change(screen.getByLabelText('Search workouts'), { target: { value: 'sweet' } })
    expect(rows(table)).toHaveLength(1)
    fireEvent.change(screen.getByLabelText('Search workouts'), { target: { value: 'no such workout' } })
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByText('No workouts match')).toBeTruthy()
  })

  it('has its sections as tabs in the page’s bar, My workouts with how many there are', async () => {
    showLibrary()
    await screen.findByRole('table', { name: 'Curated' })
    const tabs = screen.getByRole('tablist', { name: 'Library sections' })
    expect(tabs.closest('.page-head')).not.toBeNull()
    expect(screen.getAllByRole('tablist')).toHaveLength(1)
    await waitFor(() => expect(within(tabs).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Curated', 'Collections', 'My workouts · 0']))
    await click(within(tabs).getByRole('tab', { name: 'My workouts · 0' }))
    expect(window.location.pathname).toBe('/library/mine')
    // Nothing of the rider's own yet: a line and what to do about it, and no table.
    expect(await screen.findByRole('heading', { name: 'Nothing of your own yet' })).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('lists the collections as a table, and marks the ones built for the rider’s goals', async () => {
    plan.goals = ['climb_better', 'raise_ftp']
    showLibrary('/library/collections')
    const table = await screen.findByRole('table', { name: 'Collections' })
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Collection', 'Goals', 'Weeks', 'Rides a week', 'Hours a week', 'Shape'])
    const listed = table.querySelectorAll('tr[data-collection]')
    expect(listed).toHaveLength(catalog.collections.length)
    expect(screen.getByTestId('collection-count').textContent).toBe(`${catalog.collections.length} collections`)
    await waitFor(() => expect(screen.getByTestId('collection-goals').textContent).toBe('Suggested for your goals: Raise my FTP, Climb better'))
    const builder = table.querySelector('tr[data-collection="ftp-builder-8"]') as HTMLElement
    expect(within(builder).getAllByRole('cell').slice(0, 4).map((cell) => cell.textContent)).toEqual(['Raise my FTP · Get faster', '8', '4', '4.5–6 h'])
    expect(within(builder).getByText('Suggested')).toBeTruthy()
    expect(within(builder).getByRole('link').getAttribute('href')).toBe('/library/collection/ftp-builder-8')
    // A collection for none of the rider's goals isn't marked.
    const marked = [...listed].filter((row) => within(row as HTMLElement).queryByText('Suggested') !== null)
    expect(marked.length).toBeGreaterThan(0)
    expect(marked.length).toBeLessThan(listed.length)
    for (const row of marked) expect((row as HTMLElement).textContent).toMatch(/Raise my FTP|Climb better/u)
    // The rider's own collections have their heading and New collection in the table, before any exists.
    expect(within(table).getByRole('heading', { name: 'Your collections' })).toBeTruthy()
    expect(within(table).getByRole('button', { name: 'New collection' })).toBeTruthy()
    // A click picks the collection for the inspector; a second one opens its page.
    await click(builder.querySelectorAll('td')[1]!)
    expect(window.location.pathname + window.location.search).toBe('/library/collections?collection=ftp-builder-8')
    await click(builder.querySelectorAll('td')[1]!)
    expect(window.location.pathname).toBe('/library/collection/ftp-builder-8')
  })

  it('labels a collection an AI app made, in the table and in the inspector, and no other', async () => {
    library.seedCollection(profileId, { id: 'by-hand', name: 'Made by hand' })
    library.seedCollection(profileId, { id: 'by-ai', name: 'Made by an AI', madeBy: 'ai' })
    showLibrary('/library/collections')
    const table = await screen.findByRole('table', { name: 'Collections' })
    const ai = (await waitFor(() => table.querySelector('tr[data-collection="by-ai"]'))) as HTMLElement
    const hand = table.querySelector('tr[data-collection="by-hand"]') as HTMLElement
    expect(within(ai).getByText('AI')).toBeTruthy()
    expect(within(ai).getByText(/made by an AI/u)).toBeTruthy()
    expect(within(hand).queryByText('AI')).toBeNull()
    await click(ai.querySelectorAll('td')[1]!)
    expect(document.querySelector('.preview-caption .ai-badge')).not.toBeNull()
    await click(hand.querySelectorAll('td')[1]!)
    await waitFor(() => expect(document.querySelector('.preview-title')?.textContent).toBe('Made by hand'))
    expect(document.querySelector('.preview-caption .ai-badge')).toBeNull()
  })

  it('names no goals over the collections of a rider who has chosen none', async () => {
    showLibrary('/library/collections')
    const table = await screen.findByRole('table', { name: 'Collections' })
    expect(screen.queryByTestId('collection-goals')).toBeNull()
    expect(within(table).queryByText('Suggested')).toBeNull()
  })

  it('pins a collection that is on the Plan over the others, with how much of it is still to ride', async () => {
    const builder = catalog.collections.find((collection) => collection.id === 'ftp-builder-8')!
    const slot = builder.weeks[0]!.workouts[0]!
    seedEntry(plan, profileId, 1, '2026-10-16', { source: 'library', id: slot.id, name: slot.name, focus: slot.focus, detail: slot.detail, workout: slot.workout.document })
    showLibrary('/library/collections')
    const pinned = await screen.findByTestId('collections-in-plan')
    expect(within(pinned).getByRole('heading', { name: 'In your plan' })).toBeTruthy()
    expect(within(pinned).getByRole('link', { name: /FTP Builder/u }).getAttribute('href')).toBe('/library/collection/ftp-builder-8')
    expect(within(pinned).getByText('1 upcoming workout in your Plan')).toBeTruthy()
    // Listed once: not again among the rest.
    expect(document.querySelectorAll('tr[data-collection="ftp-builder-8"]')).toHaveLength(1)
    expect(within(screen.getByTestId('collections-all')).getByRole('heading', { name: 'All collections' })).toBeTruthy()
  })

  it('searches the collections, and says so when none match', async () => {
    showLibrary('/library/collections')
    const table = await screen.findByRole('table', { name: 'Collections' })
    fireEvent.change(screen.getByLabelText('Search collections'), { target: { value: 'gran fondo' } })
    expect(table.querySelectorAll('tr[data-collection]')).toHaveLength(1)
    expect(screen.getByTestId('collection-count').textContent).toBe('1 collection')
    fireEvent.change(screen.getByLabelText('Search collections'), { target: { value: 'no such collection' } })
    expect(screen.getByText('No collections match')).toBeTruthy()
    expect(screen.getByTestId('collection-count').textContent).toBe('0 collections')
  })

  it('stays cards, with the tabs over them, on an iPad and a phone', async () => {
    showLibrary('/library', { desktop: false })
    await screen.findByRole('link', { name: /3×12 Sweet Spot/u })
    expect(screen.queryByRole('table')).toBeNull()
    expect(within(screen.getByRole('region', { name: 'Curated' })).getAllByRole('article')).toHaveLength(11)
    expect(screen.getByRole('tablist', { name: 'Library sections' }).closest('.page-head')).toBeNull()
  })
})
