// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Rider, collectionDocument, collectionFromRow, makeWorkout, steady, workoutToJSON } from '@openhammy/domain'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { FakeHistory } from '../history/fakeHistory'
import { profileId } from '../history/testRides'
import { NoticeBar } from '../plan/NoticeBar'
import { FakePlan } from '../plan/fakePlan'
import { PlanTestProviders } from '../plan/testProviders'
import { FakeLibrary } from './fakeLibrary'
import { LibraryPage } from './LibraryPage'
import { LibraryProvider } from './LibraryProvider'

// The Library's Collections tab for a rider's own collections: make one, fill it from any workout's menu,
// rename, reorder and remove, delete, and put it on the Plan like a premade one.

// Wednesday 14 October 2026, 10:00.
const now = new Date(2026, 9, 14, 10, 0)
const rider: Rider = { id: profileId, slot: 1, name: 'Anna' }

let plan: FakePlan
let library: FakeLibrary

function mount(path = '/library/collections') {
  window.history.replaceState(null, '', path)
  window.localStorage.clear()
  return render(
    <PlanTestProviders plan={plan} history={new FakeHistory()}>
      <LibraryProvider services={{ backend: library, loadCatalog: () => Promise.resolve(catalog) }}>
        <LibraryPage rider={rider} now={now} />
        <NoticeBar />
      </LibraryProvider>
    </PlanTestProviders>,
  )
}

const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element)
  })
}
const type = async (field: HTMLElement, value: string) => {
  await act(async () => {
    fireEvent.change(field, { target: { value } })
  })
}
const pathname = () => window.location.pathname
const rows = () => library.collectionRows.size
const storedNames = () => [...library.collectionRows.values()].filter((row) => row.deletedAt === null).map((row) => row.name)

/** A collection another device made, with `count` curated workouts. */
function seedCollection(name = 'Build FTP', count = 3, extra: { id?: string; goal?: string | null } = {}) {
  const items = Array.from({ length: count }, (_, index) => {
    const workout = catalog.library[index]!
    return {
      id: `item-${index}`,
      source: { kind: 'curated', id: workout.id },
      snapshot: { source: 'library', id: workout.id, name: workout.name, focus: workout.focus, detail: workout.detail, workout: workoutToJSON(workout.document) },
    }
  })
  return library.seedCollection(profileId, { id: extra.id ?? 'col-1', name, goal: extra.goal ?? null, document: { schemaVersion: 1, about: 'Six weeks.', items } })
}

beforeEach(() => {
  plan = new FakePlan()
  library = new FakeLibrary()
  library.ftpWatts = 250
})

afterEach(() => {
  cleanup()
})

describe('the Collections tab', () => {
  it('offers New collection and a hint to a rider with no collection', async () => {
    mount()
    await screen.findByRole('heading', { name: 'Your collections' })
    expect(screen.getByText(/Put workouts together for a goal/u)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'New collection' })).toBeTruthy()
    // The premade collections are still there.
    expect(screen.getAllByRole('link', { name: /FTP Builder/u }).length).toBeGreaterThan(0)
  })

  it('lists the rider’s collections newest first, with their size, goal and bars', async () => {
    seedCollection('Older', 2, { id: 'a', goal: 'raise_ftp' })
    seedCollection('Newer', 1, { id: 'b' })
    mount()
    const group = await screen.findByRole('group', { name: 'Your collections' })
    const cards = within(group).getAllByRole('article')
    expect(cards.map((card) => card.querySelector('.card-title')?.textContent)).toEqual(['Newer', 'Older'])
    expect(cards[1]!.textContent).toContain('Raise my FTP')
    expect(cards[1]!.textContent).toMatch(/2 workouts · \d+:\d\d/u)
    expect(cards[1]!.querySelectorAll('.collection-bars i')).toHaveLength(2)
    expect(screen.queryByText(/Put workouts together for a goal/u)).toBeNull()
  })

  it('labels a collection an AI app made, on its card and its own page, and no other', async () => {
    seedCollection('Made by hand', 1, { id: 'a' })
    library.seedCollection(profileId, { id: 'b', name: 'Made by an AI', madeBy: 'ai' })
    mount()
    const group = await screen.findByRole('group', { name: 'Your collections' })
    const [ai, hand] = [within(group).getByRole('link', { name: /Made by an AI/u }), within(group).getByRole('link', { name: /Made by hand/u })]
    expect(within(ai).getByText('AI')).toBeTruthy()
    expect(ai.textContent).toContain('made by an AI')
    expect(within(hand).queryByText('AI')).toBeNull()
    await click(ai)
    await screen.findByRole('heading', { name: 'Made by an AI' })
    expect(document.querySelector('.detail-caption .ai-badge')).not.toBeNull()
  })

  it('searches the rider’s collections by name, goal and focus', async () => {
    seedCollection('Build FTP', 1, { id: 'a', goal: 'raise_ftp' })
    seedCollection('Winter', 1, { id: 'b' })
    mount()
    await screen.findByRole('group', { name: 'Your collections' })
    await type(screen.getByLabelText('Search collections'), 'winter')
    const group = screen.getByRole('group', { name: 'Your collections' })
    expect(within(group).getAllByRole('article')).toHaveLength(1)
    await type(screen.getByLabelText('Search collections'), 'nothing like it')
    expect(screen.getByText('No collections match')).toBeTruthy()
  })

  it('creates a collection from the form, opens it, and keeps it on the account', async () => {
    mount()
    await click(await screen.findByRole('button', { name: 'New collection' }))
    const form = screen.getByRole('dialog', { name: 'New collection' })
    expect(within(form).getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true)
    await type(within(form).getByLabelText('Name'), '  Base block  ')
    await type(within(form).getByLabelText('Description'), 'Six easy weeks.')
    await click(within(form).getByRole('button', { name: /Raise my FTP/u }))
    await click(within(form).getByRole('button', { name: 'Save' }))
    await screen.findByRole('heading', { level: 2, name: 'Base block' })
    expect(pathname()).toMatch(/^\/library\/collection\//u)
    expect(screen.getByText('Your collection · Raise my FTP')).toBeTruthy()
    expect(screen.getByText('No workouts yet. Add them with Add to collection on any workout.')).toBeTruthy()
    expect(storedNames()).toEqual(['Base block'])
    const stored = [...library.collectionRows.values()][0]!
    expect(stored.goal).toBe('raise_ftp')
    expect(collectionFromRow(stored)?.about).toBe('Six easy weeks.')
  })

  it('picking a goal again clears it, and a name that is too long is not saved', async () => {
    mount()
    await click(await screen.findByRole('button', { name: 'New collection' }))
    const form = screen.getByRole('dialog', { name: 'New collection' })
    const goal = within(form).getByRole('button', { name: /Get faster/u })
    await click(goal)
    expect(goal.getAttribute('aria-pressed')).toBe('true')
    await click(goal)
    expect(goal.getAttribute('aria-pressed')).toBe('false')
    await type(within(form).getByLabelText('Name'), 'x'.repeat(61))
    expect(within(form).getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true)
    expect(within(form).getByText('61 / 60')).toBeTruthy()
  })
})

describe('adding a workout to a collection', () => {
  const chooseAction = async (workout: string, item: string) => {
    await click(screen.getByRole('button', { name: `Actions for ${workout}` }))
    await click(within(screen.getByRole('menu', { name: `Actions for ${workout}` })).getByRole('menuitem', { name: item }))
  }

  it('makes a new collection that starts with the workout, from a card’s menu', async () => {
    mount('/library')
    await screen.findByRole('link', { name: /3×12 Sweet Spot/u })
    await chooseAction('3×12 Sweet Spot', 'Add to collection')
    const sheet = screen.getByRole('dialog', { name: 'Add to collection' })
    expect(within(sheet).getByText('Add 3×12 Sweet Spot to a collection')).toBeTruthy()
    await click(within(sheet).getByRole('button', { name: /New collection/u }))
    await type(within(sheet).getByLabelText('Name'), 'Sweet block')
    await click(within(sheet).getByRole('button', { name: 'Create and Add' }))
    await waitFor(() => expect(storedNames()).toEqual(['Sweet block']))
    expect(within(sheet).getByRole('status').textContent).toBe('Added to Sweet block')
    const document = [...library.collectionRows.values()][0]!.document as { items: { source: unknown }[] }
    expect(document.items.map((item) => item.source)).toEqual([{ kind: 'curated', id: 'ss' }])
    // The sheet stays open so the workout can go in several collections; Done closes it.
    await click(within(sheet).getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('dialog', { name: 'Add to collection' })).toBeNull()
  })

  it('adds to a collection that exists, marks the ones that hold the workout, and can add it again', async () => {
    seedCollection('Build FTP', 1, { id: 'a' })
    seedCollection('Other', 0, { id: 'b' })
    mount('/library/workout/ss')
    await screen.findByRole('heading', { level: 2, name: '3×12 Sweet Spot' })
    await click(screen.getByRole('button', { name: 'More for 3×12 Sweet Spot' }))
    await click(screen.getByRole('menuitem', { name: 'Add to collection' }))
    const sheet = screen.getByRole('dialog', { name: 'Add to collection' })
    // Newest first, the one that already holds it marked.
    expect(within(sheet).getAllByRole('listitem').map((item) => item.querySelector('b')?.textContent)).toEqual(['Other', 'Build FTP'])
    await click(within(sheet).getByRole('button', { name: 'Add to Other' }))
    await waitFor(() => expect(library.collectionRow(profileId, 'b')?.revision).toBe(2))
    expect(within(sheet).getByRole('status').textContent).toBe('Added to Other')
    expect(within(sheet).getByRole('button', { name: 'Add to Other' }).textContent).toBe('Add again')
    expect(((library.collectionRow(profileId, 'b')?.document as { items: unknown[] }).items)).toHaveLength(1)
  })

  it('offers it for an FTP test, which a collection keeps as the test itself', async () => {
    mount('/library')
    await screen.findByRole('button', { name: 'Actions for Ramp Test' })
    await chooseAction('Ramp Test', 'Add to collection')
    const sheet = screen.getByRole('dialog', { name: 'Add to collection' })
    await click(within(sheet).getByRole('button', { name: /New collection/u }))
    await type(within(sheet).getByLabelText('Name'), 'Tests')
    await click(within(sheet).getByRole('button', { name: 'Create and Add' }))
    await waitFor(() => expect(storedNames()).toEqual(['Tests']))
    const document = [...library.collectionRows.values()][0]!.document as { items: { source: unknown }[] }
    expect(document.items[0]!.source).toEqual({ kind: 'test', test: 'ramp' })
  })
})

describe('a collection’s page', () => {
  it('shows its workouts in order with their length and load, and each opens as the collection’s own', async () => {
    seedCollection('Build FTP', 3, { goal: 'raise_ftp' })
    mount('/library/collection/col-1')
    await screen.findByRole('heading', { level: 2, name: 'Build FTP' })
    expect(screen.getByText('Your collection · Raise my FTP')).toBeTruthy()
    expect(screen.getByText('Six weeks.')).toBeTruthy()
    const list = document.querySelector('.slot-list')!
    expect(Array.from(list.querySelectorAll('.slot-text b')).map((name) => name.textContent)).toEqual(catalog.library.slice(0, 3).map((workout) => workout.name))
    expect(screen.getByTestId('collection-plan-status').textContent).toBe('Not on your Plan yet')
    await click(within(list as HTMLElement).getByRole('link', { name: new RegExp(catalog.library[0]!.name, 'u') }))
    expect(pathname()).toBe('/library/collection/col-1/item-0')
    await screen.findByText('From Build FTP')
    expect(screen.getByRole('button', { name: `More for ${catalog.library[0]!.name}` })).toBeTruthy()
  })

  it('says a workout is the original gone when its source is, and uses the saved copy', async () => {
    library.seedCollection(profileId, {
      id: 'col-2',
      name: 'Orphan',
      document: {
        schemaVersion: 1,
        about: '',
        items: [{ id: 'i1', source: { kind: 'mine', id: 'deleted-workout' }, snapshot: { source: 'mine', id: 'deleted-workout', name: 'Lost workout', focus: 'Custom', detail: '', workout: workoutToJSON(makeWorkout([steady(600, 0.6)])) } }],
      },
    })
    mount('/library/collection/col-2')
    await screen.findByText('Lost workout')
    expect(screen.getByText('Original deleted · using the saved copy')).toBeTruthy()
  })

  it('renames, describes and re-goals it from Edit, and keeps the new order and removals', async () => {
    seedCollection('Build FTP', 3)
    mount('/library/collection/col-1')
    await screen.findByRole('heading', { level: 2, name: 'Build FTP' })
    await click(screen.getByRole('button', { name: 'More for Build FTP' }))
    await click(screen.getByRole('menuitem', { name: 'Edit' }))
    const form = screen.getByRole('dialog', { name: 'Edit collection' })
    const [first, second, third] = catalog.library.slice(0, 3).map((workout) => workout.name) as [string, string, string]
    await type(within(form).getByLabelText('Name'), 'Build FTP v2')
    await click(within(form).getByRole('button', { name: /Race/u }))
    await click(within(form).getByRole('button', { name: `Move ${first} down` }))
    await click(within(form).getByRole('button', { name: `Remove ${third}` }))
    await click(within(form).getByRole('button', { name: 'Save' }))
    await screen.findByRole('heading', { level: 2, name: 'Build FTP v2' })
    expect(screen.getByText('Your collection · Race')).toBeTruthy()
    expect(Array.from(document.querySelectorAll('.slot-text b')).map((name) => name.textContent)).toEqual([second, first])
    const stored = collectionFromRow(library.collectionRow(profileId, 'col-1')!)!
    expect(stored.name).toBe('Build FTP v2')
    expect(stored.goal).toBe('race')
    expect(stored.items.map((item) => item.id)).toEqual(['item-1', 'item-0'])
    expect(library.collectionRow(profileId, 'col-1')?.revision).toBe(2)
  })

  it('moves a workout up or down from its row menu, and removes it', async () => {
    seedCollection('Build FTP', 3)
    mount('/library/collection/col-1')
    await screen.findByRole('heading', { level: 2, name: 'Build FTP' })
    const [first, second, third] = catalog.library.slice(0, 3).map((workout) => workout.name) as [string, string, string]
    const names = () => Array.from(document.querySelectorAll('.slot-text b')).map((name) => name.textContent)
    const rowMenu = async (workout: string, item: string) => {
      await click(screen.getByRole('button', { name: `Actions for ${workout}` }))
      await click(within(screen.getByRole('menu', { name: `Actions for ${workout}` })).getByRole('menuitem', { name: item }))
    }
    // The first can't go up, the last can't go down.
    await click(screen.getByRole('button', { name: `Actions for ${first}` }))
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Edit', 'Move down', 'Remove from collection'])
    await click(screen.getByRole('menuitem', { name: 'Move down' }))
    await waitFor(() => expect(names()).toEqual([second, first, third]))
    await rowMenu(third, 'Move up')
    await waitFor(() => expect(names()).toEqual([second, third, first]))
    await rowMenu(second, 'Remove from collection')
    await waitFor(() => expect(names()).toEqual([third, first]))
    expect(screen.getByText(`Removed '${second}' from 'Build FTP'.`)).toBeTruthy()
    expect(collectionFromRow(library.collectionRow(profileId, 'col-1')!)!.items.map((item) => item.id)).toEqual(['item-2', 'item-0'])
  })

  it('edits one workout for this collection only, marks it Edited, and reverts it', async () => {
    seedCollection('Build FTP', 1)
    mount('/library/collection/col-1')
    await screen.findByRole('heading', { level: 2, name: 'Build FTP' })
    const original = catalog.library[0]!.name
    await click(screen.getByRole('button', { name: `Actions for ${original}` }))
    await click(screen.getByRole('menuitem', { name: 'Edit' }))
    const editor = await screen.findByRole('dialog', { name: 'Edit workout' })
    const name = within(editor).getByLabelText('Name')
    await type(name, 'My own take')
    await click(within(editor).getByRole('button', { name: 'Save workout' }))
    await screen.findByText('My own take')
    expect(screen.getByText('Edited')).toBeTruthy()
    const stored = collectionFromRow(library.collectionRow(profileId, 'col-1')!)!
    expect(stored.items[0]).toMatchObject({ isEdited: true, source: { kind: 'curated', id: catalog.library[0]!.id } })
    expect(stored.items[0]!.snapshot.name).toBe('My own take')

    await click(screen.getByRole('button', { name: 'Actions for My own take' }))
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Edit', 'Revert to original', 'Remove from collection'])
    await click(screen.getByRole('menuitem', { name: 'Revert to original' }))
    await screen.findByText(original)
    expect(screen.queryByText('Edited')).toBeNull()
    expect(collectionFromRow(library.collectionRow(profileId, 'col-1')!)!.items[0]!.isEdited).toBe(false)
  })

  it('deletes the collection after a question that says what stays, and goes back to the list', async () => {
    seedCollection('Build FTP', 1)
    seedCollection('Keep', 1, { id: 'col-2' })
    mount('/library/collection/col-1')
    await screen.findByRole('heading', { level: 2, name: 'Build FTP' })
    await click(screen.getByRole('button', { name: 'More for Build FTP' }))
    await click(screen.getByRole('menuitem', { name: 'Delete collection' }))
    const alert = screen.getByRole('alertdialog', { name: "Delete 'Build FTP'?" })
    expect(within(alert).getByText(/Workouts already on your Plan stay there\. Rides you did stay in History\./u)).toBeTruthy()
    await click(within(alert).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(pathname()).toBe('/library/collections'))
    expect(library.collectionRow(profileId, 'col-1')?.deletedAt).not.toBeNull()
    expect(storedNames()).toEqual(['Keep'])
    expect(rows()).toBe(2)
    expect(screen.getByText("Deleted 'Build FTP'.")).toBeTruthy()
  })

  it('says a collection is not found once it is gone from the account', async () => {
    mount('/library/collection/missing')
    expect(await screen.findByText('Collection not found')).toBeTruthy()
  })
})

describe('a collection on the Plan', () => {
  const sheetTitle = 'Add to Plan'

  it('adds the whole collection on the days picked, one workout a day, and says how many weeks that takes', async () => {
    seedCollection('Build FTP', 5)
    mount('/library/collection/col-1')
    await click(await screen.findByRole('button', { name: 'Add to Plan' }))
    const sheet = screen.getByRole('dialog', { name: sheetTitle })
    const picked = within(sheet).getByRole('group', { name: 'Days to ride' })
    expect(Array.from(picked.querySelectorAll('button.on')).map((button) => button.textContent)).toEqual(['Tue', 'Thu', 'Sat'])
    expect(within(sheet).getByText('3 days a week')).toBeTruthy()
    expect(within(sheet).getByText(/Build FTP has 5 workouts\. Pick the days you train: each gets one workout, week after week\. On 3 days that takes 2 weeks\./u)).toBeTruthy()
    expect(within(sheet).getByText('Starts Monday 19 October.')).toBeTruthy()
    // Any number of days up to the workouts there are.
    await click(within(picked).getByRole('button', { name: 'Sun' }))
    expect(within(sheet).getByText('4 days a week')).toBeTruthy()
    await click(within(picked).getByRole('button', { name: 'Tue' }))
    await click(within(picked).getByRole('button', { name: 'Thu' }))
    await click(within(picked).getByRole('button', { name: 'Sat' }))
    await click(within(picked).getByRole('button', { name: 'Sun' }))
    expect(within(sheet).getByRole('button', { name: 'Pick a day' }).hasAttribute('disabled')).toBe(true)
    await click(within(picked).getByRole('button', { name: 'Tue' }))
    await click(within(picked).getByRole('button', { name: 'Thu' }))
    await click(within(sheet).getByRole('button', { name: 'Add 5 workouts' }))
    await waitFor(() => expect(plan.live(profileId)).toHaveLength(5))
    const days = plan.live(profileId).map((row) => row.day).sort()
    expect(days).toEqual(['2026-10-20', '2026-10-22', '2026-10-27', '2026-10-29', '2026-11-03'])
    expect(plan.live(profileId).every((row) => row.collectionId === 'col-1')).toBe(true)
    expect(plan.live(profileId).map((row) => row.collectionItemId).sort()).toEqual(['item-0', 'item-1', 'item-2', 'item-3', 'item-4'])
    expect(pathname() + window.location.search).toBe('/plan?day=2026-10-20')
  })

  it('starts the collection on any week from this one on, and not before the days still ahead this week allow', async () => {
    seedCollection('Build FTP', 3)
    mount('/library/collection/col-1')
    await click(await screen.findByRole('button', { name: 'Add to Plan' }))
    const sheet = screen.getByRole('dialog', { name: sheetTitle })
    const stepper = within(sheet).getByRole('group', { name: 'Start week' })
    // Tuesday has passed on Wednesday 14 October, so the default days can't start this week.
    expect(within(stepper).getByRole('button', { name: 'Previous week' }).hasAttribute('disabled')).toBe(true)
    await click(within(stepper).getByRole('button', { name: 'Next week' }))
    await click(within(stepper).getByRole('button', { name: 'Next week' }))
    expect(within(stepper).getByTestId('start-week-relative').textContent).toBe('In 3 weeks')
    expect(within(sheet).getByText('Starts Monday 2 November.')).toBeTruthy()
    await click(within(sheet).getByRole('button', { name: 'Add 3 workouts' }))
    await waitFor(() => expect(plan.live(profileId)).toHaveLength(3))
    expect(plan.live(profileId).map((row) => row.day).sort()).toEqual(['2026-11-03', '2026-11-05', '2026-11-07'])
  })

  it('opens a rider with no FTP with the Ramp Test, which belongs to the collection but to none of its items', async () => {
    library.ftpWatts = null
    seedCollection('Build FTP', 2)
    mount('/library/collection/col-1')
    await click(await screen.findByRole('button', { name: 'Add to Plan' }))
    const sheet = screen.getByRole('dialog', { name: sheetTitle })
    expect(within(sheet).getByText(/The Ramp Test comes first, since you have no FTP yet\./u)).toBeTruthy()
    await click(within(sheet).getByRole('button', { name: 'Add 3 workouts' }))
    await waitFor(() => expect(plan.live(profileId)).toHaveLength(3))
    const test = plan.live(profileId).find((row) => row.workoutId.startsWith('ftp-test-ramp@'))!
    expect(test.collectionId).toBe('col-1')
    expect(test.collectionItemId).toBeNull()
  })

  it('counts the collection as on the Plan by origin, pins it, and Remove from Plan takes off exactly its upcoming entries', async () => {
    seedCollection('Build FTP', 3)
    mount('/library/collection/col-1')
    await click(await screen.findByRole('button', { name: 'Add to Plan' }))
    await click(within(screen.getByRole('dialog', { name: sheetTitle })).getByRole('button', { name: 'Add 3 workouts' }))
    await waitFor(() => expect(plan.live(profileId)).toHaveLength(3))
    // A workout the rider added themselves from the same Library stays whatever happens to the collection.
    plan.seed(profileId, { id: 'own', day: '2026-10-21', workoutId: 'ss', name: '3×12 Sweet Spot', document: workoutToJSON(catalog.library[0]!.document) })
    cleanup()

    mount('/library/collections')
    const pinned = await screen.findByTestId('collections-in-plan')
    expect(within(pinned).getByText('3 upcoming workouts in your Plan')).toBeTruthy()
    expect(within(pinned).getAllByRole('article')).toHaveLength(1)
    cleanup()

    mount('/library/collection/col-1')
    expect((await screen.findByTestId('collection-plan-status')).textContent).toBe('3 upcoming workouts in your Plan')
    await click(screen.getByRole('button', { name: 'Remove from Plan' }))
    const confirm = screen.getByRole('alertdialog')
    expect(within(confirm).getByRole('heading').textContent).toBe('Remove 3 upcoming workouts from your Plan?')
    await click(within(confirm).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(plan.live(profileId).map((row) => row.id)).toEqual(['own']))
    expect(screen.getByTestId('collection-plan-status').textContent).toBe('Not on your Plan yet')
    expect(screen.getByTestId('undo-bar').textContent).toContain('Removed 3 workouts from your Plan')
    await click(within(screen.getByTestId('undo-bar')).getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(plan.live(profileId)).toHaveLength(4))
    // Back with their origin.
    expect(plan.live(profileId).filter((row) => row.collectionId === 'col-1')).toHaveLength(3)
  })

  it('has nothing to add for an empty collection', async () => {
    seedCollection('Empty', 0)
    mount('/library/collection/col-1')
    await screen.findByRole('heading', { level: 2, name: 'Empty' })
    expect(screen.queryByRole('button', { name: 'Add to Plan' })).toBeNull()
  })
})

describe('what this version cannot show', () => {
  it('leaves a collection of a newer layout alone', async () => {
    library.seedCollection(profileId, { id: 'future', name: 'From the future', document: { schemaVersion: 2, blocks: [] } })
    mount()
    await screen.findByRole('heading', { name: 'Your collections' })
    expect(screen.queryByText('From the future')).toBeNull()
    expect(collectionDocument).toBeTypeOf('function')
  })
})
