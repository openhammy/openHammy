// @vitest-environment jsdom
// Import FIT workout (the Library's + menu) and Export as FIT (a workout's ⋯ menu), end to end through
// the page: a file chosen in the file input becomes a My workout, a refused file says why, and an
// exported file is read back by the importer to the same steps.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { type Rider, flatten, makeWorkout, parseWorkout, steady } from '@openhammy/domain'
import { FitWorkoutImport } from '@openhammy/ride/fitWorkoutImport'
import { activityFile, intervalsFile, stepSpec, time, workoutFile } from '@openhammy/ride/fitWorkoutFixtures'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PlanTestProviders } from '../plan/testProviders'
import { downloadBytes } from './download'
import { FakeLibrary } from './fakeLibrary'
import { LibraryPage } from './LibraryPage'
import { LibraryProvider } from './LibraryProvider'

vi.mock('./download', () => ({ downloadBytes: vi.fn() }))

const rider: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }
let backend: FakeLibrary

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
  backend.ftpWatts = 250
  vi.mocked(downloadBytes).mockClear()
})

afterEach(() => {
  cleanup()
})

const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element)
  })
}

/** Chooses `bytes` as `name` in the Library's hidden file input, as the file chooser does. */
async function choose(bytes: Uint8Array, name = 'workout.fit') {
  const input = screen.getByTestId('import-fit-input') as HTMLInputElement
  const file = new File([bytes as BlobPart], name, { type: 'application/octet-stream' })
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } })
  })
}

const sheet = async () => within(await screen.findByRole('dialog', { name: 'Import workout' }))

describe('the + menu', () => {
  it('offers New workout and Import FIT workout, and Import opens the file chooser', async () => {
    mount('/library/mine')
    await screen.findByText('Nothing of your own yet')
    const input = screen.getByTestId('import-fit-input') as HTMLInputElement
    const opened = vi.spyOn(input, 'click')
    await click(screen.getByRole('button', { name: 'Add workout' }))
    await click(within(screen.getByRole('menu', { name: 'Add workout' })).getByRole('menuitem', { name: 'Import FIT workout…' }))
    expect(opened).toHaveBeenCalledOnce()
    expect(input.accept).toContain('.fit')
  })
})

describe('Import FIT workout', () => {
  it('shows what a file holds and saves it to My workouts as a Custom workout', async () => {
    mount('/library/mine')
    await screen.findByText('Nothing of your own yet')
    await choose(intervalsFile(), 'intervals.fit')
    const panel = await sheet()
    await panel.findByText('Imported 6 steps · 27:00')
    expect(panel.getByRole('heading', { name: 'Two hard' })).toBeTruthy()
    expect(panel.getByText('Imported from intervals.fit')).toBeTruthy()
    expect(panel.getByText('Nothing was changed. The workout is saved as the file describes it.')).toBeTruthy()
    expect(backend.rows.size).toBe(0)

    await click(panel.getByRole('button', { name: 'Save to My workouts' }))
    await screen.findByText("Imported 'Two hard' into My workouts.")
    expect(screen.queryByRole('dialog', { name: 'Import workout' })).toBeNull()
    const [row] = [...backend.rows.values()]
    expect(backend.rows.size).toBe(1)
    expect(row).toMatchObject({ name: 'Two hard', focus: 'Custom', detail: 'Imported from intervals.fit' })
    const document = parseWorkout(row!.document)
    expect(document.structure.targetMode).toBe('relative')
    expect(document.structure.steps.map((step) => step.type)).toEqual(['steady', 'repeat', 'steady'])
    expect(flatten(document).totalSeconds).toBe(1_620)
    // It opens on the new workout's page.
    await screen.findByRole('heading', { name: 'Two hard', level: 2 })
  })

  it('lists every change made so the file could be ridden, using the rider’s FTP for watts', async () => {
    mount('/library/mine')
    await screen.findByText('Nothing of your own yet')
    await choose(
      workoutFile([
        stepSpec({ duration: 5, durationValue: null, target: 4, targetValue: 0, low: 1_200, high: 1_200 }),
        stepSpec({ duration: 0, durationValue: 60_000, target: 1, targetValue: 2 }),
        stepSpec({ duration: 0, durationValue: 60_000, target: 2, targetValue: null }),
      ]),
      'mixed.fit',
    )
    const panel = await sheet()
    await panel.findByText('What openHammy changed')
    expect(panel.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Watts converted to % FTP at 250 W (step 1)',
      '1 open step given fixed lengths (step 1)',
      'Heart-rate target replaced by power (step 2)',
      '1 step without a target set to 50% FTP, free ride (step 3)',
    ])
    expect(panel.queryByText(/Nothing was changed/u)).toBeNull()
  })

  it('names a file without a workout name after the file', async () => {
    mount('/library/mine')
    await screen.findByText('Nothing of your own yet')
    await choose(workoutFile([time(300, { low: 90, high: 90 })], { name: null }), 'Tuesday VO2.fit')
    const panel = await sheet()
    await panel.findByText('Imported 1 step · 5:00')
    expect(panel.getByRole('heading', { name: 'Tuesday VO2' })).toBeTruthy()
  })

  it('asks for an FTP when the workout is in watts and the rider has none, then reads the file again', async () => {
    backend.ftpWatts = null
    mount('/library/mine')
    await screen.findByText('Nothing of your own yet')
    await choose(workoutFile([time(300, { low: 1_200, high: 1_200 })]), 'watts.fit')
    const panel = await sheet()
    await panel.findByText('This workout uses watts. Enter your FTP to turn them into a share of it.')
    const read = panel.getByRole('button', { name: 'Read the file' }) as HTMLButtonElement
    expect(read.disabled).toBe(true)
    fireEvent.change(panel.getByLabelText('Your FTP (watts)'), { target: { value: '20' } })
    expect(panel.getByText(/between 50 and 2000 W/u)).toBeTruthy()
    expect(read.disabled).toBe(true)
    fireEvent.change(panel.getByLabelText('Your FTP (watts)'), { target: { value: '200' } })
    await click(read)
    await panel.findByText('Watts converted to % FTP at 200 W (step 1)')
    await click(panel.getByRole('button', { name: 'Save to My workouts' }))
    await screen.findByText(/Imported 'Test workout' into My workouts\./u)
    const document = parseWorkout([...backend.rows.values()][0]!.document)
    expect(document.structure.steps).toEqual([steady(300, 1)])
    // The FTP was used to read the file; it is not the rider's.
    expect(backend.ftpWatts).toBeNull()
  })

  it('says why a file is refused and saves nothing', async () => {
    mount('/library/mine')
    await screen.findByText('Nothing of your own yet')

    await choose(activityFile(), 'ride.fit')
    let panel = await sheet()
    await panel.findByText('This is a recorded ride, not a workout. openHammy imports structured workouts.')
    expect(panel.queryByRole('button', { name: 'Save to My workouts' })).toBeNull()
    await click(panel.getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('dialog', { name: 'Import workout' })).toBeNull()

    await choose(Uint8Array.from([1, 2, 3]), 'x.fit')
    panel = await sheet()
    await panel.findByText("This isn't a FIT file, or it is damaged.")
    await click(panel.getByRole('button', { name: 'Done' }))

    await choose(workoutFile([stepSpec({ duration: 1, durationValue: 5_000 })]), 'd.fit')
    panel = await sheet()
    await panel.findByText("Step 1 ends on a distance, which openHammy can't ride. Change it to a time in the source app and export again.")
    await click(panel.getByRole('button', { name: 'Done' }))
    expect(backend.rows.size).toBe(0)
  })

  it('refuses a file over 1 MB without reading it', async () => {
    mount('/library/mine')
    await screen.findByText('Nothing of your own yet')
    const big = new File([new Uint8Array(FitWorkoutImport.maximumBytes + 1) as BlobPart], 'big.fit')
    const read = vi.spyOn(big, 'arrayBuffer')
    await act(async () => {
      fireEvent.change(screen.getByTestId('import-fit-input'), { target: { files: [big] } })
    })
    const panel = await sheet()
    await panel.findByText('This file is too big to be a workout. openHammy reads FIT workouts up to 1 MB.')
    expect(read).not.toHaveBeenCalled()
  })

  it('keeps the sheet open with the reason when saving fails, and saves once on a retry', async () => {
    mount('/library/mine')
    await screen.findByText('Nothing of your own yet')
    await choose(intervalsFile(), 'intervals.fit')
    const panel = await sheet()
    await panel.findByText('Imported 6 steps · 27:00')
    const { BackendError } = await import('../auth/backend')
    backend.failNext.set('pushWorkout', new BackendError('network'))
    await click(panel.getByRole('button', { name: 'Save to My workouts' }))
    await panel.findByText("Can't reach openHammy. Check your connection and try again.")
    expect(backend.rows.size).toBe(0)
    await click(panel.getByRole('button', { name: 'Save to My workouts' }))
    await screen.findByText("Imported 'Two hard' into My workouts.")
    expect(backend.rows.size).toBe(1)
  })

  it('can be cancelled', async () => {
    mount('/library/mine')
    await screen.findByText('Nothing of your own yet')
    await choose(intervalsFile())
    const panel = await sheet()
    await panel.findByText('Imported 6 steps · 27:00')
    await click(panel.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog', { name: 'Import workout' })).toBeNull()
    expect(backend.rows.size).toBe(0)
  })
})

describe('Export as FIT', () => {
  const exported = (): { bytes: Uint8Array; fileName: string } => {
    const [bytes, fileName] = vi.mocked(downloadBytes).mock.calls[0]!
    return { bytes, fileName }
  }

  it('saves a curated workout as a FIT file the importer reads back', async () => {
    mount('/library/workout/ss')
    await screen.findByRole('heading', { name: '3×12 Sweet Spot', level: 2 })
    await click(screen.getByRole('button', { name: 'More for 3×12 Sweet Spot' }))
    await click(screen.getByRole('menuitem', { name: 'Export as FIT' }))
    await screen.findByText("Exported '3×12 Sweet Spot' as a FIT file.")
    expect(downloadBytes).toHaveBeenCalledOnce()
    const { bytes, fileName } = exported()
    expect(fileName).toBe('3-12-Sweet-Spot.fit')
    const result = FitWorkoutImport.decode(bytes, null)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.workout.name).toBe('3×12 Sweet Spot')
    // 10 minutes of ramp in one-minute steps, 3 × (12 min, 4 min) and a 6 minute cool-down.
    expect(flatten(makeWorkout(result.workout.steps)).totalSeconds).toBe(3_840)
    expect(result.workout.notes).toEqual([])
  })

  it('saves the rider’s own workout, with its steps and name', async () => {
    backend.seed(rider.id, { id: 'a', name: 'My tempo', document: { schemaVersion: 1, structure: { targetMode: 'relative', tolerance: 0.05, steps: [{ type: 'steady', seconds: 600, target: 0.8 }, { type: 'repeat', times: 2, steps: [{ type: 'steady', seconds: 120, target: 1.1 }, { type: 'steady', seconds: 60, target: 0.5 }] }] } } })
    mount('/library/workout/a')
    await screen.findByRole('heading', { name: 'My tempo', level: 2 })
    await click(screen.getByRole('button', { name: 'More for My tempo' }))
    expect(within(screen.getByRole('menu', { name: 'More for My tempo' })).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Add to collection', 'Duplicate', 'Export as FIT', 'Delete'])
    await click(screen.getByRole('menuitem', { name: 'Export as FIT' }))
    await waitFor(() => expect(downloadBytes).toHaveBeenCalledOnce())
    expect(exported().fileName).toBe('My-tempo.fit')
    const result = FitWorkoutImport.decode(exported().bytes, null)
    expect(result.ok && result.workout.name).toBe('My tempo')
    expect(result.ok && result.workout.steps.map((step) => step.type)).toEqual(['steady', 'repeat'])
  })

  it('is in the menu of an FTP test too, written in watts when the test is', async () => {
    mount('/library/workout/ftp-test-ramp')
    await screen.findByRole('heading', { name: 'Ramp Test', level: 2 })
    await click(screen.getByRole('button', { name: 'More for Ramp Test' }))
    await click(screen.getByRole('menuitem', { name: 'Export as FIT' }))
    await waitFor(() => expect(downloadBytes).toHaveBeenCalledOnce())
    // A fixed-watts test is written in watts, which the importer turns into a share of an FTP.
    const result = FitWorkoutImport.decode(exported().bytes, 250)
    expect(result.ok && result.workout.notes.map((note) => note.kind)).toContain('wattsConverted')
  })
})
