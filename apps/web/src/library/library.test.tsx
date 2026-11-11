// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Rider, makeWorkout, steady, workoutToJSON } from '@openhammy/domain'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { FakeLibrary } from './fakeLibrary'
import { PlanTestProviders } from '../plan/testProviders'
import { LibraryPage } from './LibraryPage'
import { LibraryProvider } from './LibraryProvider'

const rider: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }
let backend: FakeLibrary

const doc = (steps = [steady(600, 0.5)]) => workoutToJSON(makeWorkout(steps))

function mount(path = '/library') {
  window.history.replaceState(null, '', path)
  render(
    <PlanTestProviders>
      <LibraryProvider services={{ backend, loadCatalog: () => Promise.resolve(catalog) }}>
        <LibraryPage rider={rider} />
      </LibraryProvider>
    </PlanTestProviders>,
  )
}

beforeEach(() => {
  backend = new FakeLibrary()
  backend.ftpWatts = 262
})

afterEach(() => {
  cleanup()
})

const cards = () => within(screen.getByRole('region', { name: /Curated|My workouts/u })).getAllByRole('article')
const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element)
  })
}
/** Opens a workout card's ⋯ menu and picks `item` from it. */
const chooseAction = async (workout: string, item: string) => {
  await click(screen.getByRole('button', { name: `Actions for ${workout}` }))
  await click(within(screen.getByRole('menu', { name: `Actions for ${workout}` })).getByRole('menuitem', { name: item }))
}
/** Opens a filter menu (Focus, Duration, TSS) and picks `item` from it. */
const filterBy = async (filter: string, item: string) => {
  await click(screen.getByRole('button', { name: new RegExp(`^${filter}: `, 'u') }))
  await click(within(screen.getByRole('menu', { name: filter })).getByRole('menuitemradio', { name: item }))
}

describe('the curated list', () => {
  it('lists every workout with its length and load at the FTP, and no Ride button', async () => {
    mount()
    await screen.findByRole('link', { name: /3×12 Sweet Spot/u })
    expect(cards()).toHaveLength(11)
    expect(screen.getByRole('link', { name: /3×12 Sweet Spot/u }).textContent).toContain('1:04:00')
    await waitFor(() => expect(screen.getByRole('link', { name: /3×12 Sweet Spot/u }).textContent).toMatch(/IF 0[.,]80 · TSS 69/u))
    expect(screen.queryByRole('button', { name: /^Ride/u })).toBeNull()
    expect(document.querySelector('img')).toBeNull()
  })

  it('searches and filters with the Focus, Duration and TSS menus, and clears them', async () => {
    mount()
    await screen.findByRole('link', { name: /3×12 Sweet Spot/u })
    fireEvent.change(screen.getByLabelText('Search workouts'), { target: { value: 'sweet' } })
    expect(cards()).toHaveLength(1)
    fireEvent.change(screen.getByLabelText('Search workouts'), { target: { value: '' } })
    await filterBy('Focus', 'Threshold')
    expect(cards()).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Focus: Threshold' }).textContent).toBe('Threshold')
    await filterBy('Duration', 'Under 45 min')
    expect(screen.getByText('No workouts match')).toBeTruthy()
    await click(screen.getByRole('button', { name: 'Clear' }))
    expect(cards()).toHaveLength(11)
  })

  it('offers Add to collection first, then Edit a copy on a curated workout, and only Add to collection on an FTP test', async () => {
    mount()
    await screen.findByRole('link', { name: /3×12 Sweet Spot/u })
    await click(screen.getByRole('button', { name: 'Actions for 3×12 Sweet Spot' }))
    expect(within(screen.getByRole('menu', { name: 'Actions for 3×12 Sweet Spot' })).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Add to collection', 'Edit a copy'])
    await click(screen.getByRole('button', { name: 'Actions for 3×12 Sweet Spot' }))
    await click(screen.getByRole('button', { name: 'Actions for Ramp Test' }))
    expect(within(screen.getByRole('menu', { name: 'Actions for Ramp Test' })).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Add to collection'])
  })
})

describe('a workout', () => {
  it('shows the profile numbers, the split of its time and every step', async () => {
    mount('/library/workout/ss')
    await screen.findByRole('heading', { name: '3×12 Sweet Spot', level: 2 })
    const load = within(screen.getByRole('group', { name: 'Planned load' }))
    expect(load.getByText('1:04:00')).toBeTruthy()
    expect(load.getByText('236 W')).toBeTruthy()
    expect(screen.getByRole('img', { name: /Workout profile/u })).toBeTruthy()
    expect(screen.getByText('FTP 262 W')).toBeTruthy()
    const structure = within(screen.getByRole('heading', { name: 'Structure' }).closest('section')!)
    expect(structure.getByText('Warm-up ramp')).toBeTruthy()
    expect(structure.getByText('Repeat ×3')).toBeTruthy()
    expect(structure.getByText('Recovery · Z1')).toBeTruthy()
    expect(screen.getByText('Where the time goes')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Ride/u })).toBeNull()
  })

  it('says what is missing without an FTP, and leaves out watts', async () => {
    backend.ftpWatts = null
    mount('/library/workout/ss')
    await screen.findByRole('heading', { name: '3×12 Sweet Spot', level: 2 })
    expect(screen.getByText(/No FTP set/u)).toBeTruthy()
    expect(screen.getByText('—', { selector: 'b' })).toBeTruthy()
  })

  it('does not edit an FTP test and explains the open-ended one', async () => {
    mount('/library/workout/ftp-test-ramp-ftp')
    await screen.findByRole('heading', { name: 'Ramp Test (FTP-based)', level: 2 })
    expect(screen.queryByRole('button', { name: /Edit|Duplicate|Delete/u })).toBeNull()
    expect(screen.getByText('Then +4% of FTP every minute')).toBeTruthy()
    expect(screen.getAllByText('Open-ended').length).toBeGreaterThan(0)
  })

  it('says so for a workout that is not there', async () => {
    mount('/library/workout/nope')
    await screen.findByText('Workout not found')
  })
})

describe('collections', () => {
  it('lists them and shows a collection\'s weeks, with Add to Plan and no Ride', async () => {
    mount('/library/collections')
    await screen.findAllByRole('link', { name: /FTP Builder/u })
    expect(screen.getAllByRole('article')).toHaveLength(catalog.collections.length)
    await click(screen.getAllByRole('link', { name: /FTP Builder/u })[0]!)
    await screen.findByRole('heading', { name: 'FTP Builder · 8 weeks', level: 2 })
    expect(screen.getByRole('heading', { name: 'Week 1 · Base' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Week 4 · Easy, then test' })).toBeTruthy()
    expect(screen.getByText('4.5–6')).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Add all to Plan' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add Week 1 to Plan' })).toBeTruthy()
    expect(screen.getByTestId('collection-plan-status').textContent).toBe('Not on your Plan yet')
    expect(screen.queryByRole('button', { name: /^Ride/u })).toBeNull()
    await click(screen.getAllByRole('link', { name: /3×12 Sweet Spot/u })[0]!)
    await screen.findByText(/From FTP Builder · 8 weeks · Week 1/u)
    expect(screen.queryByRole('button', { name: /Edit|Delete|Ride/u })).toBeNull()
  })

  it('opens week 1 with the Ramp Test while there is no FTP', async () => {
    backend.ftpWatts = null
    mount('/library/collection/ftp-builder-8')
    await screen.findByRole('heading', { name: 'FTP Builder · 8 weeks', level: 2 })
    const week = within(screen.getByRole('heading', { name: 'Week 1 · Base' }).closest('section')!)
    expect(week.getAllByRole('link')[0]!.textContent).toContain('Ramp Test')
    expect(week.getByText(/5 rides/u)).toBeTruthy()
  })
})

describe('my workouts', () => {
  it('explains an empty list and offers a new workout', async () => {
    mount('/library/mine')
    await screen.findByText('Nothing of your own yet')
    // The empty list's own button, and the + in the top bar, which opens a menu with New workout and Import.
    expect(screen.getAllByRole('button', { name: 'New workout' })).toHaveLength(1)
    await click(screen.getByRole('button', { name: 'Add workout' }))
    expect(within(screen.getByRole('menu', { name: 'Add workout' })).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['New workout', 'Import FIT workout…'])
  })

  it('lists the newest first and counts what this version cannot show', async () => {
    backend.seed(rider.id, { id: 'a', name: 'First', document: doc() })
    backend.seed(rider.id, { id: 'b', name: 'Second', document: doc() })
    backend.seed(rider.id, { id: 'c', name: 'Future', document: { schemaVersion: 2 } })
    mount('/library/mine')
    await screen.findByRole('link', { name: /Second/u })
    expect(cards().map((card) => within(card).getAllByRole('link')[0]!.textContent)).toEqual([expect.stringContaining('Second'), expect.stringContaining('First')])
    expect(screen.getByText(/1 workout in your account can't be shown/u)).toBeTruthy()
    await click(screen.getByRole('button', { name: 'Actions for First' }))
    expect(within(screen.getByRole('menu', { name: 'Actions for First' })).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Add to collection', 'Edit', 'Duplicate', 'Delete'])
  })

  it('labels a workout an AI app made, and no other', async () => {
    backend.seed(rider.id, { id: 'a', name: 'Made by hand', document: doc() })
    backend.seed(rider.id, { id: 'b', name: 'Made by an AI', document: doc(), madeBy: 'ai' })
    mount('/library/mine')
    await screen.findByRole('link', { name: /Made by an AI/u })
    const [ai, hand] = [screen.getByRole('link', { name: /Made by an AI/u }), screen.getByRole('link', { name: /Made by hand/u })]
    expect(within(ai).getByText('AI')).toBeTruthy()
    expect(ai.textContent).toContain('made by an AI')
    expect(within(hand).queryByText('AI')).toBeNull()
    // On its own page too.
    await click(ai)
    const title = await screen.findByRole('heading', { name: /Made by an AI/u })
    expect(title).toBeTruthy()
    expect(document.querySelector('.detail-caption .ai-badge')).not.toBeNull()
  })

  it('deletes after confirmation, and not when cancelled', async () => {
    backend.seed(rider.id, { id: 'a', name: 'First', document: doc() })
    mount('/library/mine')
    await screen.findByRole('button', { name: 'Actions for First' })
    await chooseAction('First', 'Delete')
    expect(screen.getByRole('alertdialog', { name: "Delete 'First'?" })).toBeTruthy()
    await click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(backend.row(rider.id, 'a')!.deletedAt).toBeNull()
    await chooseAction('First', 'Delete')
    await click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    await screen.findByText("Deleted 'First'.")
    expect(backend.row(rider.id, 'a')!.deletedAt).not.toBeNull()
    expect(screen.queryByRole('link', { name: /First/u })).toBeNull()
  })
})

describe('the editor', () => {
  const open = async () => {
    mount('/library/mine')
    await click(await screen.findByRole('button', { name: 'New workout' }).catch(() => screen.getAllByRole('button', { name: 'New workout' })[0]!))
    return screen.getByRole('dialog', { name: 'New workout' })
  }

  it('starts a new workout with one steady 5:00 block at 50% FTP and no name', async () => {
    const panel = within(await open())
    expect((panel.getByLabelText('Workout name') as HTMLInputElement).value).toBe('')
    expect(panel.getAllByRole('button', { name: /Warm-up|Steady/u })).toHaveLength(1)
    const steps = panel.getByRole('list', { name: 'Steps' })
    expect(steps.textContent).toContain('50% · 131 W')
    expect(steps.textContent).toContain('5:00')
    expect(panel.getByRole('group', { name: /^Duration 5:00, IF 0\.50, TSS 2, Peak 131 W/u })).toBeTruthy()
  })

  it('asks for a name instead of saving, then saves in the app\'s format', async () => {
    const panel = within(await open())
    await click(panel.getByRole('button', { name: 'Save workout' }))
    expect(panel.getByRole('alert').textContent).toBe('A name is needed to save.')
    expect(backend.rows.size).toBe(0)
    fireEvent.change(panel.getByLabelText('Workout name'), { target: { value: '  Spin  ' } })
    await click(panel.getByRole('button', { name: 'Save workout' }))
    await screen.findByRole('heading', { name: 'Spin', level: 2 })
    const row = [...backend.rows.values()][0]!
    expect(row.name).toBe('Spin')
    expect(row.document).toEqual({
      schemaVersion: 1,
      structure: { targetMode: 'relative', tolerance: 0.05, steps: [{ type: 'steady', seconds: 300, target: 0.5 }] },
    })
    expect(window.location.pathname).toBe(`/library/workout/${row.id}`)
  })

  it('recalculates the summary on every change, and undoes and redoes', async () => {
    const panel = within(await open())
    const summary = () => panel.getByRole('group', { name: /^Duration \d/u }).getAttribute('aria-label')
    expect(summary()).toBe('Duration 5:00, IF 0.50, TSS 2, Peak 131 W')
    await click(panel.getByRole('button', { name: 'Add step' }))
    expect(summary()).toContain('Duration 10:00')
    expect(summary()).toContain('Peak 170 W')
    const inspector = within(panel.getByRole('region', { name: 'Step details' }))
    fireEvent.change(inspector.getByLabelText('Duration (mm:ss)'), { target: { value: '20:00' } })
    expect(summary()).toContain('Duration 25:00')
    fireEvent.change(inspector.getByLabelText('Target (% of FTP)'), { target: { value: '90' } })
    expect(summary()).toContain('Peak 236 W')
    // Typing a value, however many keystrokes, is one undo step.
    await click(panel.getByRole('button', { name: 'Undo' }))
    expect(summary()).toContain('Duration 25:00')
    expect(summary()).toContain('Peak 170 W')
    await click(panel.getByRole('button', { name: 'Undo' }))
    expect(summary()).toContain('Duration 10:00')
    await click(panel.getByRole('button', { name: 'Redo' }))
    expect(summary()).toContain('Duration 25:00')
  })

  it('marks a value that cannot be read and keeps the last good one', async () => {
    const panel = within(await open())
    await click(panel.getAllByRole('button', { name: /Warm-up|Steady/u })[0]!)
    const duration = panel.getByLabelText('Duration (mm:ss)') as HTMLInputElement
    fireEvent.change(duration, { target: { value: '0:00' } })
    expect(duration.getAttribute('aria-invalid')).toBe('true')
    expect(panel.getByText(/Enter 0:01 to 1440:00/u)).toBeTruthy()
    expect(panel.getByRole('group', { name: /^Duration 5:00/u })).toBeTruthy()
    fireEvent.blur(duration)
    expect(duration.value).toBe('5:00')
  })

  it('turns a step into a ramp and shows watts for the percent typed', async () => {
    const panel = within(await open())
    await click(panel.getAllByRole('button', { name: /Warm-up|Steady/u })[0]!)
    await click(panel.getByRole('radio', { name: 'Ramp' }))
    fireEvent.change(panel.getByLabelText('End (% of FTP)'), { target: { value: '100' } })
    expect((panel.getByLabelText('End (watts)') as HTMLInputElement).value).toBe('262')
    fireEvent.change(panel.getByLabelText('End (watts)'), { target: { value: '300' } })
    expect((panel.getByLabelText('End (% of FTP)') as HTMLInputElement).value).toBe('115')
  })

  it('adds a repeat, changes its count within 1 to 20, and reorders by keyboard', async () => {
    const panel = within(await open())
    await click(panel.getByRole('button', { name: 'Add step' }))
    await click(panel.getByRole('button', { name: 'Add repeat' }))
    const steps = panel.getByRole('list', { name: 'Steps' })
    expect(steps.textContent).toContain('Repeat ×2')
    const more = panel.getAllByRole('button', { name: 'More repeats' })[0]!
    for (let count = 0; count < 30; count += 1) await click(more)
    expect(steps.textContent).toContain('Repeat ×20')
    expect((more as HTMLButtonElement).disabled).toBe(true)
    const rows = () => within(steps).getAllByRole('button').filter((button) => button.classList.contains('step-main'))
    const before = rows().map((button) => button.textContent)
    await act(async () => {
      fireEvent.keyDown(rows()[0]!, { key: 'ArrowDown', altKey: true })
    })
    expect(rows().map((button) => button.textContent)).not.toEqual(before)
  })

  it('asks before discarding changes, and not when there are none', async () => {
    const panel = within(await open())
    await click(panel.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    const again = within(await open())
    await click(again.getByRole('button', { name: 'Add step' }))
    await click(again.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('alertdialog', { name: 'Discard your changes?' })).toBeTruthy()
    await click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(screen.getByRole('dialog', { name: 'New workout' })).toBeTruthy()
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' })
    })
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    await click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(backend.rows.size).toBe(0)
  })

  it('edits a copy of a curated workout under "<name> Copy" and leaves the curated one alone', async () => {
    mount('/library')
    await screen.findByRole('button', { name: 'Actions for 3×12 Sweet Spot' })
    await chooseAction('3×12 Sweet Spot', 'Edit a copy')
    const panel = within(screen.getByRole('dialog', { name: 'Edit a copy' }))
    expect((panel.getByLabelText('Workout name') as HTMLInputElement).value).toBe('3×12 Sweet Spot Copy')
    await click(panel.getByRole('button', { name: 'Save workout' }))
    await screen.findByRole('heading', { name: '3×12 Sweet Spot Copy', level: 2 })
    const row = [...backend.rows.values()][0]!
    expect(row.focus).toBe('Sweet Spot')
    expect(catalog.library.find((workout) => workout.id === 'ss')!.document.structure.steps).toHaveLength(3)
  })

  it('saves an edit in place under the same id', async () => {
    backend.seed(rider.id, { id: 'a', name: 'First', document: doc() })
    mount('/library/mine')
    await screen.findByRole('button', { name: 'Actions for First' })
    await chooseAction('First', 'Edit')
    const panel = within(screen.getByRole('dialog', { name: 'Edit workout' }))
    fireEvent.change(panel.getByLabelText('Workout name'), { target: { value: 'First, longer' } })
    await click(panel.getByRole('button', { name: 'Save workout' }))
    await screen.findByRole('heading', { name: 'First, longer', level: 2 })
    expect(backend.row(rider.id, 'a')).toMatchObject({ name: 'First, longer', revision: 2 })
    expect(backend.rows.size).toBe(1)
  })

  it('does not reload the workouts while the editor is open, so an edit made elsewhere meanwhile is kept', async () => {
    backend.seed(rider.id, { id: 'a', name: 'First', document: doc() })
    mount('/library/mine')
    await screen.findByRole('button', { name: 'Actions for First' })
    await chooseAction('First', 'Edit')
    const loads = backend.calls.filter((call) => call.startsWith('fetchWorkouts')).length
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(backend.calls.filter((call) => call.startsWith('fetchWorkouts'))).toHaveLength(loads)
  })
})

describe('a workout’s actions', () => {
  it('pins Edit a copy at the bottom of a curated workout, with only Add to collection and Export as FIT in its ⋯', async () => {
    mount('/library/workout/ss')
    await screen.findByRole('heading', { name: '3×12 Sweet Spot', level: 2 })
    expect(within(screen.getByTestId('pinned-actions')).getByRole('button', { name: 'Edit a copy' })).toBeTruthy()
    await click(screen.getByRole('button', { name: 'More for 3×12 Sweet Spot' }))
    expect(within(screen.getByRole('menu', { name: 'More for 3×12 Sweet Spot' })).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Add to collection', 'Export as FIT'])
  })

  it('pins Edit on the rider’s own workout and keeps Duplicate, Export as FIT and Delete in its ⋯', async () => {
    backend.seed(rider.id, { id: 'a', name: 'First', document: doc() })
    mount('/library/workout/a')
    await screen.findByRole('heading', { name: 'First', level: 2 })
    expect(within(screen.getByTestId('pinned-actions')).getAllByRole('button').map((button) => button.textContent)).toEqual(['Edit'])
    await click(screen.getByRole('button', { name: 'More for First' }))
    expect(within(screen.getByRole('menu', { name: 'More for First' })).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Add to collection', 'Duplicate', 'Export as FIT', 'Delete'])
    await click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(screen.getByRole('alertdialog', { name: "Delete 'First'?" })).toBeTruthy()
  })

  it('names the workout as the large title the top bar takes once it scrolls under', async () => {
    mount('/library/workout/ss')
    const title = await screen.findByRole('heading', { name: '3×12 Sweet Spot', level: 2 })
    expect(title.hasAttribute('data-large-title')).toBe(true)
    // The section's own title stays in the outline, unseen.
    expect(screen.getByRole('heading', { level: 1, name: 'Library' }).className).toBe('sr-only')
  })
})

describe('the editor on a phone', () => {
  const matchMedia = window.matchMedia
  beforeEach(() => {
    // A compact window with a touch screen.
    window.matchMedia = ((query: string) => ({ matches: query.includes('max-width') || query.includes('coarse'), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
  })
  afterEach(() => {
    window.matchMedia = matchMedia
  })

  const open = async () => {
    mount('/library/mine')
    await click((await screen.findAllByRole('button', { name: 'New workout' }))[0]!)
    return within(screen.getByRole('dialog', { name: 'New workout' }))
  }
  /** The steps' targets, top to bottom: what a step keeps wherever it goes (its title follows its place). */
  const targets = (panel: ReturnType<typeof within>) =>
    within(panel.getByRole('list', { name: 'Steps' }))
      .getAllByRole('button')
      .filter((button) => button.classList.contains('step-main'))
      .map((button) => button.querySelector('.step-text span')?.textContent)

  it('opens a step’s details in a sheet instead of beside the steps, and closes it with Escape', async () => {
    const panel = await open()
    expect(screen.queryByRole('region', { name: 'Step details' })).toBeNull()
    await click(panel.getAllByRole('button', { name: /Warm-up|Steady/u })[0]!)
    const details = screen.getByRole('region', { name: 'Step details' })
    const sheet = details.closest('dialog')!
    expect(sheet.classList.contains('editor')).toBe(false)
    expect(sheet.querySelector('[data-detent]')?.getAttribute('data-detent')).toBe('medium')
    expect(within(details).getByLabelText('Duration (mm:ss)')).toBeTruthy()
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' })
    })
    expect(screen.queryByRole('region', { name: 'Step details' })).toBeNull()
    // Only the sheet closed: the editor is still open.
    expect(screen.getByRole('dialog', { name: 'New workout' })).toBeTruthy()
  })

  it('keeps a step’s details closed on Undo and Redo, and open if they were open', async () => {
    const panel = await open()
    const step = () => panel.getAllByRole('button', { name: /Warm-up|Steady/u })[0]!
    const details = () => screen.queryByRole('region', { name: 'Step details' })
    await click(step())
    await click(within(details()!).getByRole('button', { name: 'Longer by 15 seconds' }))
    await click(panel.getByRole('button', { name: 'Close' }))
    expect(details()).toBeNull()
    // Undo brings the step's selection back, so it is highlighted, but the sheet stays closed.
    await click(panel.getByRole('button', { name: 'Undo' }))
    expect(step().getAttribute('aria-current')).toBe('true')
    expect(details()).toBeNull()
    await click(panel.getByRole('button', { name: 'Redo' }))
    expect(details()).toBeNull()
    // Tapping the step opens it; an Undo with the sheet open leaves it open.
    await click(step())
    expect(details()).not.toBeNull()
    await click(within(details()!).getByRole('button', { name: 'Longer by 15 seconds' }))
    await click(panel.getByRole('button', { name: 'Undo' }))
    expect(details()).not.toBeNull()
  })

  it('moves a step dragged by its handle with a finger, without opening its details', async () => {
    const panel = await open()
    await click(panel.getByRole('button', { name: 'Add step' }))
    await click(panel.getByRole('button', { name: 'Close' }))
    expect(targets(panel)).toEqual(['50% · 131 W', '65% · 170 W'])
    const steps = panel.getByRole('list', { name: 'Steps' })
    // Two rows of 60 px, one under the other.
    for (const [index, row] of [...steps.querySelectorAll<HTMLElement>(':scope > [data-row-id]')].entries()) {
      row.getBoundingClientRect = () => ({ top: index * 60, bottom: index * 60 + 60, height: 60, left: 0, right: 300, width: 300, x: 0, y: index * 60, toJSON: () => ({}) })
    }
    steps.getBoundingClientRect = () => ({ top: 0, bottom: 120, height: 120, left: 0, right: 300, width: 300, x: 0, y: 0, toJSON: () => ({}) })
    const handle = within(steps).getAllByTestId('drag-handle')[0]!
    await act(async () => {
      fireEvent.pointerDown(handle, { pointerId: 1, pointerType: 'touch', button: 0, clientY: 30 })
      fireEvent.pointerMove(handle, { pointerId: 1, pointerType: 'touch', clientY: 100 })
    })
    expect(steps.querySelector('.drop-line')).not.toBeNull()
    await act(async () => {
      fireEvent.pointerUp(handle, { pointerId: 1, pointerType: 'touch', clientY: 100 })
    })
    expect(targets(panel)).toEqual(['65% · 170 W', '50% · 131 W'])
    expect(steps.querySelector('.drop-line')).toBeNull()
    expect(screen.queryByRole('region', { name: 'Step details' })).toBeNull()
    // One step to undo.
    await click(panel.getByRole('button', { name: 'Undo' }))
    expect(targets(panel)).toEqual(['50% · 131 W', '65% · 170 W'])
  })

  it('keeps a step’s details closed after an Undo when another step is dragged with a finger', async () => {
    const panel = await open()
    await click(panel.getByRole('button', { name: 'Add step' }))
    await click(panel.getByRole('button', { name: 'Close' }))
    const details = () => screen.queryByRole('region', { name: 'Step details' })
    await click(panel.getAllByRole('button', { name: /Warm-up|Steady/u })[0]!)
    await click(within(details()!).getByRole('button', { name: 'Longer by 15 seconds' }))
    await click(panel.getByRole('button', { name: 'Close' }))
    await click(panel.getByRole('button', { name: 'Undo' }))
    expect(details()).toBeNull()
    const steps = panel.getByRole('list', { name: 'Steps' })
    for (const [index, row] of [...steps.querySelectorAll<HTMLElement>(':scope > [data-row-id]')].entries()) {
      row.getBoundingClientRect = () => ({ top: index * 60, bottom: index * 60 + 60, height: 60, left: 0, right: 300, width: 300, x: 0, y: index * 60, toJSON: () => ({}) })
    }
    steps.getBoundingClientRect = () => ({ top: 0, bottom: 120, height: 120, left: 0, right: 300, width: 300, x: 0, y: 0, toJSON: () => ({}) })
    const handle = within(steps).getAllByTestId('drag-handle')[1]!
    await act(async () => {
      fireEvent.pointerDown(handle, { pointerId: 1, pointerType: 'touch', button: 0, clientY: 90 })
      fireEvent.pointerMove(handle, { pointerId: 1, pointerType: 'touch', clientY: 10 })
    })
    await act(async () => {
      fireEvent.pointerUp(handle, { pointerId: 1, pointerType: 'touch', clientY: 10 })
    })
    expect(targets(panel)).toEqual(['65% · 170 W', '50% · 131 W'])
    expect(details()).toBeNull()
  })

  it('leaves a mouse on the handle to the browser’s drag and drop', async () => {
    const panel = await open()
    await click(panel.getByRole('button', { name: 'Add step' }))
    await click(panel.getByRole('button', { name: 'Close' }))
    const steps = panel.getByRole('list', { name: 'Steps' })
    const handle = within(steps).getAllByTestId('drag-handle')[0]!
    await act(async () => {
      fireEvent.pointerDown(handle, { pointerId: 1, pointerType: 'mouse', button: 0, clientY: 30 })
      fireEvent.pointerMove(handle, { pointerId: 1, pointerType: 'mouse', clientY: 100 })
      fireEvent.pointerUp(handle, { pointerId: 1, pointerType: 'mouse', clientY: 100 })
    })
    expect(targets(panel)).toEqual(['50% · 131 W', '65% · 170 W'])
  })
})
