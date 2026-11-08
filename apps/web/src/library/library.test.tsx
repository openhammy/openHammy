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

  it('searches and filters with the chips, and clears them', async () => {
    mount()
    await screen.findByRole('link', { name: /3×12 Sweet Spot/u })
    fireEvent.change(screen.getByLabelText('Search workouts'), { target: { value: 'sweet' } })
    expect(cards()).toHaveLength(1)
    fireEvent.change(screen.getByLabelText('Search workouts'), { target: { value: '' } })
    await click(screen.getByRole('button', { name: 'Threshold' }))
    expect(cards()).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Threshold' }).getAttribute('aria-pressed')).toBe('true')
    await click(screen.getByRole('button', { name: 'Under 45 min' }))
    expect(screen.getByText('No workouts match')).toBeTruthy()
    await click(screen.getByRole('button', { name: 'Clear' }))
    expect(cards()).toHaveLength(11)
  })

  it('offers Edit a copy on a curated workout but nothing on an FTP test', async () => {
    mount()
    await screen.findByRole('link', { name: /3×12 Sweet Spot/u })
    expect(screen.getByRole('button', { name: 'Edit a copy 3×12 Sweet Spot' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Ramp Test/u })).toBeNull()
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
    expect(screen.getAllByRole('button', { name: 'New workout' })).toHaveLength(2)
  })

  it('lists the newest first and counts what this version cannot show', async () => {
    backend.seed(rider.id, { id: 'a', name: 'First', document: doc() })
    backend.seed(rider.id, { id: 'b', name: 'Second', document: doc() })
    backend.seed(rider.id, { id: 'c', name: 'Future', document: { schemaVersion: 2 } })
    mount('/library/mine')
    await screen.findByRole('link', { name: /Second/u })
    expect(cards().map((card) => within(card).getAllByRole('link')[0]!.textContent)).toEqual([expect.stringContaining('Second'), expect.stringContaining('First')])
    expect(screen.getByText(/1 workout in your account can't be shown/u)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Edit First' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Duplicate First' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Delete First' })).toBeTruthy()
  })

  it('deletes after confirmation, and not when cancelled', async () => {
    backend.seed(rider.id, { id: 'a', name: 'First', document: doc() })
    mount('/library/mine')
    await click(await screen.findByRole('button', { name: 'Delete First' }))
    expect(screen.getByRole('alertdialog', { name: "Delete 'First'?" })).toBeTruthy()
    await click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(backend.row(rider.id, 'a')!.deletedAt).toBeNull()
    await click(screen.getByRole('button', { name: 'Delete First' }))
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
    await click(await screen.findByRole('button', { name: 'Edit a copy 3×12 Sweet Spot' }))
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
    await click(await screen.findByRole('button', { name: 'Edit First' }))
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
    await click(await screen.findByRole('button', { name: 'Edit First' }))
    const loads = backend.calls.filter((call) => call.startsWith('fetchWorkouts')).length
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(backend.calls.filter((call) => call.startsWith('fetchWorkouts'))).toHaveLength(loads)
  })
})
