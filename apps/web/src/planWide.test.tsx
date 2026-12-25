// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Rider } from '@openhammy/domain'
import { plannedFromFixture } from '@openhammy/domain/planFixtures'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { FakeHistory } from './history/fakeHistory'
import { addRide, profileId } from './history/testRides'
import { FakeLibrary } from './library/fakeLibrary'
import { LibraryProvider } from './library/LibraryProvider'
import { FakePlan } from './plan/fakePlan'
import { NoticeBar } from './plan/NoticeBar'
import { PlanPage } from './plan/PlanPage'
import { entryId, seedEntry } from './plan/testPlan'
import { PlanTestProviders } from './plan/testProviders'
import { asDesktop, asPhone, asTablet, asTabletLandscape } from './ui/testDesktop'

// The Plan on a wide screen, as Hammy's iPad and Mac have it: a column (the Plan's heading, Week | Month, the week's strip, the chosen
// day's card and Coming up) beside a pane (the workout the column has chosen, or the month's calendar). What it looks like is the
// screenshot pass's (apps/e2e); these check what is on the page, what the column and the pane follow, and what the controls do. The
// phone's and the iPad-in-portrait's Plan are checked by plan.test.tsx and phone.test.tsx.

const rider: Rider = { id: profileId, slot: 1, name: 'Anna' }
// Wednesday 14 October 2026, 10:00.
const now = new Date(2026, 9, 14, 10, 0)
const th = plannedFromFixture('th')
const end = plannedFromFixture('end')
const rec = plannedFromFixture('rec')
const ss = plannedFromFixture('ss')

let restore: (() => void) | undefined
let plan: FakePlan
let history: FakeHistory
let library: FakeLibrary

function mount(path = '/plan', look: () => () => void = asDesktop) {
  restore = look()
  window.history.replaceState(null, '', path)
  window.localStorage.clear()
  return render(
    <PlanTestProviders plan={plan} history={history}>
      <LibraryProvider services={{ backend: library, loadCatalog: () => Promise.resolve(catalog) }}>
        <PlanPage rider={rider} now={now} />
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

const press = async (key: string) => {
  await act(async () => {
    fireEvent.keyDown(document.body, { key })
  })
}
const address = (): string => window.location.pathname + window.location.search
const column = (): HTMLElement => screen.getByRole('region', { name: 'Plan' })
const pane = (): HTMLElement => screen.getByRole('region', { name: /^(Workout|Month)$/u })
const strip = (): HTMLElement => within(column()).getByRole('list', { name: 'Days of the week' })
const stripDay = (name: RegExp): HTMLElement => within(strip()).getByRole('button', { name })
const paneTitle = (): string | null | undefined => pane().querySelector('.detail-title')?.textContent
const cards = (): HTMLElement[] => within(column()).queryAllByTestId('plan-day-card')
const comingUp = (): HTMLElement[] => [...column().querySelectorAll<HTMLElement>('li.ph-list-row')]
const names = (rows: HTMLElement[]): (string | undefined)[] => rows.map((row) => row.querySelector('.plan-text b, .ph-card-title b')?.textContent ?? undefined)

beforeEach(() => {
  plan = new FakePlan()
  history = new FakeHistory()
  library = new FakeLibrary()
  library.ftpWatts = 250
  addRide(history, 'structured-intervals', { id: 'ride-1', startedAt: new Date(2026, 9, 12, 18, 0) })
  seedEntry(plan, profileId, 1, '2026-10-12', ss, { rideId: 'ride-1' })
  seedEntry(plan, profileId, 2, '2026-10-13', end)
  seedEntry(plan, profileId, 3, '2026-10-14', th)
  seedEntry(plan, profileId, 4, '2026-10-16', rec)
  seedEntry(plan, profileId, 5, '2026-10-21', end)
})

afterEach(() => {
  cleanup()
  restore?.()
  restore = undefined
})

describe('the Plan on a wide screen', () => {
  it('does not let a workout from intervals.icu be dragged out of Coming up', async () => {
    seedEntry(plan, profileId, 6, '2026-10-22', rec, { madeBy: 'intervals' })
    mount()
    await screen.findByTestId('week-range')
    expect(comingUp().map((row) => row.getAttribute('draggable'))).toEqual(['true', 'true', 'false'])
  })

  it('is a column beside a pane: the strip, the chosen day’s card and Coming up, and the week’s own workout in the pane', async () => {
    mount()
    await screen.findByTestId('week-range')
    // The heading and Week | Month are the column's own; no page bar, no board, no inspector.
    expect(within(column()).getByRole('heading', { level: 1, name: 'Plan' })).toBeTruthy()
    expect(within(column()).getByRole('radio', { name: 'Week' }).getAttribute('aria-checked')).toBe('true')
    expect(within(column()).getByRole('button', { name: 'Add workout' })).toBeTruthy()
    expect(document.querySelector('.board-day, .week-board')).toBeNull()
    expect(screen.queryByRole('complementary')).toBeNull()
    // Seven days Monday to Sunday, said with their state; today's card under them, marked as the pane's.
    expect(within(strip()).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
      'Monday, ridden, 31 TSS',
      'Tuesday, Missed, Endurance 60',
      'Wednesday, planned today, 2×20 Threshold, today',
      'Thursday, rest',
      'Friday, planned, Recovery Spin 40',
      'Saturday, rest',
      'Sunday, rest',
    ])
    expect(within(column()).getByTestId('plan-day-heading').textContent).toBe('Wednesday 14 October · Today')
    expect(names(cards())).toEqual(['2×20 Threshold'])
    expect(cards()[0]!.hasAttribute('data-selected')).toBe(true)
    // The pane shows today's workout: the page of a planned workout, with Ride, Move to… and Delete, and no Back of its own.
    expect(pane().getAttribute('aria-label')).toBe('Workout')
    expect(paneTitle()).toBe('2×20 Threshold')
    expect(within(pane()).getByRole('button', { name: 'Move to…' })).toBeTruthy()
    expect(within(pane()).getByRole('button', { name: 'Delete' })).toBeTruthy()
    expect(within(pane()).queryByRole('link', { name: 'Plan' })).toBeNull()
    // Coming up leads with each workout's profile.
    expect(names(comingUp())).toEqual(['Recovery Spin 40', 'Endurance 60'])
    for (const row of comingUp()) expect(row.querySelector('.ph-thumb .chart-plot')).not.toBeNull()
  })

  it('opens a Coming up row in the pane and moves the column to its day, across weeks too', async () => {
    mount()
    await screen.findByTestId('week-range')
    await click(within(comingUp()[0]!).getByRole('link'))
    expect(address()).toBe(`/plan?day=2026-10-16&entry=${entryId(4)}`)
    expect(paneTitle()).toBe('Recovery Spin 40')
    expect(within(column()).getByTestId('plan-day-heading').textContent).toBe('Friday 16 October')
    expect(names(cards())).toEqual(['Recovery Spin 40'])
    expect(comingUp()[0]!.hasAttribute('data-selected')).toBe(false)
    // A workout of next week brings its week into the column.
    await click(within(comingUp()[0]!).getByRole('link'))
    expect(screen.getByTestId('week-range').textContent).toBe('19 – 25 Oct')
    expect(paneTitle()).toBe('Endurance 60')
    expect(address()).toBe(`/plan?day=2026-10-21&entry=${entryId(5)}`)
    // Opening another replaces the step that opening one added, so Back never walks through every workout looked at.
    expect(window.history.state?.openhammy?.index).toBe(1)
  })

  it('chooses a day in the strip: its card shows and the pane follows to it, a rest day offers a workout, a ridden day shows its ride', async () => {
    mount()
    await screen.findByTestId('week-range')
    await click(stripDay(/^Friday,/u))
    expect(names(cards())).toEqual(['Recovery Spin 40'])
    expect(paneTitle()).toBe('Recovery Spin 40')
    expect(address()).toBe('/plan?day=2026-10-16')
    expect(stripDay(/^Friday,/u).getAttribute('aria-pressed')).toBe('true')
    // A rest day: its card says so and offers a workout, and so does the pane.
    await click(stripDay(/^Thursday,/u))
    expect(cards()).toHaveLength(0)
    expect(within(column()).getByTestId('plan-day-rest')).toBeTruthy()
    expect(within(column()).getByRole('button', { name: 'Add a workout on Thursday 15 October' })).toBeTruthy()
    expect(paneTitle()).toBeUndefined()
    expect(within(pane()).getByTestId('plan-pane-empty').textContent).toContain('Rest day')
    // A ridden day shows its ridden workout in the pane; its card opens the ride in History.
    await click(stripDay(/^Monday,/u))
    expect(paneTitle()).toBe(names(cards())[0])
    expect(cards()[0]!.hasAttribute('data-selected')).toBe(true)
    expect(within(pane()).getByRole('link', { name: 'Open the ride' })).toBeTruthy()
    expect(within(cards()[0]!).getByRole('link', { name: /Sweet Spot|3×12/u }).getAttribute('href')).toBe('/history/ride-1')
  })

  it('opens the chosen day’s card in the pane, and keeps it while the day changes within its week', async () => {
    mount()
    await screen.findByTestId('week-range')
    await click(stripDay(/^Friday,/u))
    await click(within(comingUp()[0]!).getByRole('link'))
    expect(paneTitle()).toBe('Endurance 60')
    await click(within(column()).getByRole('button', { name: 'Previous week' }))
    // A week that doesn't hold it: the pane follows the week by itself.
    expect(screen.getByTestId('week-range').textContent).toBe('12 – 18 Oct')
    expect(paneTitle()).toBe('2×20 Threshold')
  })

  it('steps to another week on its first day with a workout, else its Monday, the card and the pane agreeing', async () => {
    mount()
    await screen.findByTestId('week-range')
    await click(within(column()).getByRole('button', { name: 'Next week' }))
    expect(screen.getByTestId('week-range').textContent).toBe('19 – 25 Oct')
    expect(within(column()).getByTestId('plan-day-heading').textContent).toBe('Wednesday 21 October')
    expect(names(cards())).toEqual(['Endurance 60'])
    expect(cards()[0]!.hasAttribute('data-selected')).toBe(true)
    expect(paneTitle()).toBe('Endurance 60')
    // Back to today's own week: today.
    await click(within(column()).getByRole('button', { name: 'Previous week' }))
    expect(within(column()).getByTestId('plan-day-heading').textContent).toBe('Wednesday 14 October · Today')
    // A week with nothing planned opens on its Monday.
    await click(within(column()).getByRole('button', { name: 'Previous week' }))
    expect(screen.getByTestId('week-range').textContent).toBe('5 – 11 Oct')
    expect(within(column()).getByTestId('plan-day-heading').textContent).toBe('Monday 5 October')
  })

  it('opens a past week on its first day with a workout, a ridden Monday shown in the card and the pane alike', async () => {
    addRide(history, 'structured-intervals', { id: 'ride-0', startedAt: new Date(2026, 9, 5, 18, 0) })
    seedEntry(plan, profileId, 6, '2026-10-05', ss, { rideId: 'ride-0' })
    seedEntry(plan, profileId, 7, '2026-10-07', rec)
    mount()
    await screen.findByTestId('week-range')
    await click(within(column()).getByRole('button', { name: 'Previous week' }))
    expect(screen.getByTestId('week-range').textContent).toBe('5 – 11 Oct')
    expect(within(column()).getByTestId('plan-day-heading').textContent).toBe('Monday 5 October')
    expect(names(cards())).toEqual(['3×12 Sweet Spot'])
    expect(cards()[0]!.hasAttribute('data-selected')).toBe(true)
    expect(paneTitle()).toBe('3×12 Sweet Spot')
  })

  it('steps the pane through the week’s workouts and Coming up with Up and Down, the column following', async () => {
    mount()
    await screen.findByTestId('week-range')
    expect(paneTitle()).toBe('2×20 Threshold')
    // Up: the week's workout before, the Missed one on Tuesday.
    await press('ArrowUp')
    expect(address()).toBe(`/plan?day=2026-10-13&entry=${entryId(2)}`)
    expect(paneTitle()).toBe('Endurance 60')
    expect(names(cards())).toEqual(['Endurance 60'])
    await press('ArrowDown')
    await press('ArrowDown')
    expect(address()).toBe(`/plan?day=2026-10-16&entry=${entryId(4)}`)
    expect(paneTitle()).toBe('Recovery Spin 40')
    // Down into Coming up brings next week into the column; at the end of the list it stays.
    await press('ArrowDown')
    expect(screen.getByTestId('week-range').textContent).toBe('19 – 25 Oct')
    expect(paneTitle()).toBe('Endurance 60')
    await press('ArrowDown')
    expect(address()).toBe(`/plan?day=2026-10-21&entry=${entryId(5)}`)
    // Up undoes Down across the week too.
    await press('ArrowUp')
    expect(address()).toBe(`/plan?day=2026-10-16&entry=${entryId(4)}`)
    expect(screen.getByTestId('week-range').textContent).toBe('12 – 18 Oct')
    expect(paneTitle()).toBe('Recovery Spin 40')
    // Moving the selection replaces the step it added, as a click does.
    expect(window.history.state?.openhammy?.index).toBe(1)
  })

  it('leaves the arrow keys to a field', async () => {
    mount()
    await screen.findByTestId('week-range')
    const field = document.createElement('input')
    document.body.append(field)
    await act(async () => {
      fireEvent.keyDown(field, { key: 'ArrowDown' })
    })
    expect(paneTitle()).toBe('2×20 Threshold')
    field.remove()
  })

  describe('marks in the column the workout the pane shows, whichever way the day was reached', () => {
    const marked = (): string | null => {
      const element = column().querySelector<HTMLElement>('[data-selected]')
      return element === null ? null : (names([element])[0] ?? null)
    }
    const shownInPane = (): string | null => paneTitle() ?? null
    const pastWeek = () => {
      addRide(history, 'structured-intervals', { id: 'ride-0', startedAt: new Date(2026, 9, 5, 18, 0) })
      seedEntry(plan, profileId, 6, '2026-10-05', th, { rideId: 'ride-0' })
      seedEntry(plan, profileId, 7, '2026-10-07', rec)
    }
    const restToday = () => {
      plan.rows.clear()
      seedEntry(plan, profileId, 1, '2026-10-12', ss, { rideId: 'ride-1' })
      seedEntry(plan, profileId, 4, '2026-10-16', rec)
      seedEntry(plan, profileId, 5, '2026-10-21', end)
    }
    const paths: readonly { name: string; path?: string; seed?: () => void; steps: () => Promise<void>; shows: string | null; day?: string }[] = [
      { name: 'the first load, on today', steps: async () => {}, shows: '2×20 Threshold' },
      { name: 'an address naming a rest day', path: '/plan?day=2026-10-15', steps: async () => {}, shows: null },
      { name: 'an address naming a ridden day', path: '/plan?day=2026-10-12', steps: async () => {}, shows: '3×12 Sweet Spot' },
      { name: 'a ridden day chosen in the strip', steps: () => click(stripDay(/^Monday,/u)), shows: '3×12 Sweet Spot' },
      { name: 'a rest day chosen in the strip', steps: () => click(stripDay(/^Thursday,/u)), shows: null },
      { name: 'the next week', steps: () => click(within(column()).getByRole('button', { name: 'Next week' })), shows: 'Endurance 60' },
      {
        name: 'a past week with a ridden Monday and a Missed Wednesday',
        seed: pastWeek,
        steps: () => click(within(column()).getByRole('button', { name: 'Previous week' })),
        shows: '2×20 Threshold',
        day: 'Monday 5 October',
      },
      {
        name: 'back into this week with today a rest day and Friday still to ride',
        seed: restToday,
        steps: async () => {
          await click(within(column()).getByRole('button', { name: 'Next week' }))
          await click(within(column()).getByRole('button', { name: 'Previous week' }))
        },
        shows: null,
        day: 'Wednesday 14 October · Today',
      },
      {
        name: 'a ridden day chosen in the month, then the week',
        steps: async () => {
          await click(within(column()).getByRole('radio', { name: 'Month' }))
          await click(document.querySelector<HTMLElement>('.day[data-day="2026-10-12"]')!)
          await click(within(column()).getByRole('radio', { name: 'Week' }))
        },
        shows: '3×12 Sweet Spot',
      },
      { name: 'the arrow keys onto a ridden workout', steps: () => press('ArrowUp').then(() => press('ArrowUp')), shows: '3×12 Sweet Spot' },
      {
        name: 'the shown workout deleted',
        steps: async () => {
          await click(within(pane()).getByRole('button', { name: 'Delete' }))
          await waitFor(() => expect(plan.live(profileId).map((row) => row.id)).not.toContain(entryId(3)))
        },
        shows: null,
      },
    ]
    for (const entry of paths) {
      it(entry.name, async () => {
        entry.seed?.()
        mount(entry.path)
        await screen.findByTestId('week-range')
        await entry.steps()
        await waitFor(() => expect(shownInPane()).toBe(entry.shows))
        expect(marked()).toBe(entry.shows)
        if (entry.day !== undefined) expect(within(column()).getByTestId('plan-day-heading').textContent).toBe(entry.day)
      })
    }
  })

  it('moves a workout by dropping it on a day of the strip, swapping with one still to ride, taking a rest day', async () => {
    mount()
    await screen.findByTestId('week-range')
    const transfer = { data: {} as Record<string, string>, setData(type: string, value: string) { this.data[type] = value }, getData(type: string) { return this.data[type] ?? '' }, effectAllowed: '', dropEffect: '' }
    const day = (name: string) => stripDay(new RegExp(`^${name},`, 'u')).closest('li')!
    // Today's workout is lifted from its card and dropped on Friday's: they swap.
    await act(async () => {
      fireEvent.dragStart(cards()[0]!, { dataTransfer: transfer })
    })
    await act(async () => {
      fireEvent.dragOver(day('Friday'), { dataTransfer: transfer })
    })
    expect(day('Friday').hasAttribute('data-drop')).toBe(true)
    await act(async () => {
      fireEvent.drop(day('Friday'), { dataTransfer: transfer })
    })
    await waitFor(() => expect(plan.row(profileId, entryId(3))?.day).toBe('2026-10-16'))
    expect(plan.row(profileId, entryId(4))?.day).toBe('2026-10-14')
    expect(day('Friday').hasAttribute('data-drop')).toBe(false)
    // A rest day takes it.
    await click(stripDay(/^Friday,/u))
    await act(async () => {
      fireEvent.dragStart(cards()[0]!, { dataTransfer: transfer })
    })
    await act(async () => {
      fireEvent.drop(day('Saturday'), { dataTransfer: transfer })
    })
    await waitFor(() => expect(plan.row(profileId, entryId(3))?.day).toBe('2026-10-17'))
    // A ridden workout stays where it was ridden: its card isn't lifted.
    await click(stripDay(/^Monday,/u))
    expect(cards()[0]!.getAttribute('draggable')).toBe('false')
  })

  it('has Move to… and Delete in the pane; a deleted workout leaves its day to rest, with Undo', async () => {
    mount()
    await screen.findByTestId('week-range')
    await click(within(pane()).getByRole('button', { name: 'Move to…' }))
    expect(screen.getByRole('dialog', { name: 'Move workout' })).toBeTruthy()
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }))
    await click(within(pane()).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(plan.live(profileId).map((row) => row.id)).not.toContain(entryId(3)))
    expect(await screen.findByTestId('undo-bar')).toBeTruthy()
    expect(paneTitle()).toBeUndefined()
    expect(within(column()).getByTestId('plan-day-rest')).toBeTruthy()
    await click(within(screen.getByTestId('undo-bar')).getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(plan.live(profileId).map((row) => row.workoutId)).toContain('th'))
  })

  it('opens a workout’s own address on the Plan, the workout in the pane', async () => {
    mount(`/plan/workout/${entryId(4)}`)
    await screen.findByTestId('week-range')
    await waitFor(() => expect(address()).toBe(`/plan?day=2026-10-16&entry=${entryId(4)}`))
    expect(paneTitle()).toBe('Recovery Spin 40')
    expect(within(column()).getByTestId('plan-day-heading').textContent).toBe('Friday 16 October')
  })

  it('names the chosen workout in the address, so a reload shows it', async () => {
    mount(`/plan?day=2026-10-16&entry=${entryId(4)}`)
    await screen.findByTestId('week-range')
    expect(paneTitle()).toBe('Recovery Spin 40')
    expect(cards()[0]!.hasAttribute('data-selected')).toBe(true)
  })

  it('says so on a rest day, and an empty week is the pane’s own card', async () => {
    plan.rows.clear()
    seedEntry(plan, profileId, 1, '2026-10-12', ss, { rideId: 'ride-1' })
    mount()
    await screen.findByTestId('week-range')
    expect(within(pane()).getByTestId('plan-pane-empty').textContent).toContain('Rest day')
    await click(within(column()).getByRole('button', { name: 'Next week' }))
    const empty = within(pane()).getByRole('region', { name: 'Nothing planned this week' })
    expect(within(empty).getByRole('button', { name: 'Add workout' })).toBeTruthy()
    expect(within(empty).getByRole('button', { name: 'Browse collections' })).toBeTruthy()
    // The column doesn't say it twice.
    expect(within(column()).queryByRole('region', { name: 'Nothing planned this week' })).toBeNull()
  })

  it('adds a workout on the day chosen from the heading', async () => {
    mount()
    await screen.findByTestId('week-range')
    await click(stripDay(/^Saturday,/u))
    await click(within(column()).getByRole('button', { name: 'Add workout' }))
    const dialog = screen.getByRole('dialog', { name: 'Add a workout' })
    expect(dialog.querySelector('.picker-target')?.textContent).toBe('Adds to Sat 17 Oct. Sat is empty.')
  })

  it('uses the selected day for empty-week, toolbar and rest-day Add workout on this week and another week', async () => {
    // Source: OPEN-17 selected-day — empty week Add workout must honor the selected day instead of falling back to today/Monday.
    plan.rows.clear()
    mount()
    await screen.findByTestId('week-range')
    await click(stripDay(/^Saturday,/u))
    expect(within(column()).getByTestId('plan-day-heading').textContent).toBe('Saturday 17 October')

    const checkAllThree = async (expected: string) => {
      await click(within(within(pane()).getByRole('region', { name: 'Nothing planned this week' })).getByRole('button', { name: 'Add workout' }))
      let dialog = screen.getByRole('dialog', { name: 'Add a workout' })
      expect(dialog.querySelector('.picker-target')?.textContent).toBe(expected)
      await click(within(dialog).getByRole('button', { name: 'Close' }))

      await click(within(column()).getByRole('button', { name: 'Add workout' }))
      dialog = screen.getByRole('dialog', { name: 'Add a workout' })
      expect(dialog.querySelector('.picker-target')?.textContent).toBe(expected)
      await click(within(dialog).getByRole('button', { name: 'Close' }))

      await click(within(column()).getByRole('button', { name: /Add a workout on/u }))
      dialog = screen.getByRole('dialog', { name: 'Add a workout' })
      expect(dialog.querySelector('.picker-target')?.textContent).toBe(expected)
      await click(within(dialog).getByRole('button', { name: 'Close' }))
    }

    await checkAllThree('Adds to Sat 17 Oct. Sat is empty.')

    // Next week (empty): select Wednesday 21 Oct and save from EmptyWeek.
    await click(within(column()).getByRole('button', { name: 'Next week' }))
    await click(stripDay(/^Wednesday,/u))
    expect(within(column()).getByTestId('plan-day-heading').textContent).toBe('Wednesday 21 October')
    await checkAllThree('Adds to Wed 21 Oct. Wed is empty.')

    await click(within(within(pane()).getByRole('region', { name: 'Nothing planned this week' })).getByRole('button', { name: 'Add workout' }))
    const dialog = screen.getByRole('dialog', { name: 'Add a workout' })
    await click(within(dialog).getByRole('button', { name: /^Recovery Spin 40/u }))
    await click(within(dialog).getByRole('button', { name: 'Add Recovery Spin 40' }))
    await waitFor(() => expect(plan.live(profileId).map((row) => [row.name, row.day])).toEqual([['Recovery Spin 40', '2026-10-21']]))
  })

  it('is the same on an iPad in landscape', async () => {
    mount('/plan', asTabletLandscape)
    await screen.findByTestId('week-range')
    expect(within(column()).getByRole('heading', { level: 1, name: 'Plan' })).toBeTruthy()
    expect(paneTitle()).toBe('2×20 Threshold')
    await click(within(comingUp()[0]!).getByRole('link'))
    expect(paneTitle()).toBe('Recovery Spin 40')
  })
})

describe('the month of the wide Plan', () => {
  const showMonth = async (path = '/plan') => {
    mount(path)
    await screen.findByTestId('week-range')
    await click(within(column()).getByRole('radio', { name: 'Month' }))
    await screen.findByTestId('plan-month')
  }
  const cellOf = (day: string) => document.querySelector(`.day[data-day="${day}"]`)!.closest('.day-cell') as HTMLElement

  it('replaces only the pane with the calendar: the column stays, its strip gives way, its card and Coming up stay', async () => {
    mount()
    await screen.findByTestId('week-range')
    const heading = column().querySelector('h1')!
    await click(within(column()).getByRole('radio', { name: 'Month' }))
    await screen.findByTestId('plan-month')
    expect(pane().getAttribute('aria-label')).toBe('Month')
    expect(column().querySelector('h1')).toBe(heading)
    expect(within(column()).queryByRole('list', { name: 'Days of the week' })).toBeNull()
    expect(within(column()).getByTestId('week-range').textContent).toBe('12 – 18 Oct')
    expect(names(cards())).toEqual(['2×20 Threshold'])
    expect(names(comingUp())).toEqual(['Recovery Spin 40', 'Endurance 60'])
    // Nothing in the column is the pane's now.
    expect(cards()[0]!.hasAttribute('data-selected')).toBe(false)
    // The grid: a chip a workout, its state and its profile; today's day is the chosen one.
    expect(screen.getByTestId('month-title').textContent).toBe('October 2026')
    expect(cellOf('2026-10-14').className).toContain('selected')
    expect([...cellOf('2026-10-14').querySelectorAll('.day-chip')].map((chip) => chip.textContent)).toEqual(['Today: 2×20 Threshold'])
    expect(cellOf('2026-10-14').querySelector('.day-chip .chart-plot')).not.toBeNull()
    expect(screen.getByTestId('month-still').textContent).toBe('3 workouts still to ride')
    expect(window.localStorage.getItem('openhammy.planView')).toBe('month')
  })

  it('moves the column to the week of a day chosen in the calendar, and shows the day’s card', async () => {
    await showMonth()
    await click(within(cellOf('2026-10-21')).getByRole('button'))
    expect(screen.getByTestId('week-range').textContent).toBe('19 – 25 Oct')
    expect(within(column()).getByTestId('plan-day-heading').textContent).toBe('Wednesday 21 October')
    expect(names(cards())).toEqual(['Endurance 60'])
    expect(address()).toBe('/plan?day=2026-10-21')
    expect(cellOf('2026-10-21').className).toContain('selected')
    expect(cellOf('2026-10-14').className).not.toContain('selected')
    // The calendar is still the pane, on the same month.
    expect(pane().getAttribute('aria-label')).toBe('Month')
    expect(screen.getByTestId('month-title').textContent).toBe('October 2026')
  })

  it('steps through the calendar’s days with the arrow keys, a day to the side and a week up or down, the column following', async () => {
    await showMonth()
    await press('ArrowRight')
    expect(address()).toBe('/plan?day=2026-10-15')
    expect(cellOf('2026-10-15').className).toContain('selected')
    expect(within(column()).getByTestId('plan-day-heading').textContent).toBe('Thursday 15 October')
    await press('ArrowDown')
    expect(address()).toBe('/plan?day=2026-10-22')
    expect(screen.getByTestId('week-range').textContent).toBe('19 – 25 Oct')
    await press('ArrowUp')
    await press('ArrowLeft')
    expect(cellOf('2026-10-14').className).toContain('selected')
    expect(pane().getAttribute('aria-label')).toBe('Month')
    expect(screen.getByTestId('month-title').textContent).toBe('October 2026')
  })

  it('steps between months on its own, without moving the column', async () => {
    await showMonth()
    await click(within(pane()).getByRole('button', { name: 'Next month' }))
    expect(screen.getByTestId('month-title').textContent).toBe('November 2026')
    expect(screen.getByTestId('week-range').textContent).toBe('12 – 18 Oct')
    await click(within(pane()).getByRole('button', { name: 'Today' }))
    expect(screen.getByTestId('month-title').textContent).toBe('October 2026')
  })

  it('opens a workout from the column as a page over the month, with a way back to it', async () => {
    await showMonth()
    await click(within(comingUp()[0]!).getByRole('link'))
    expect(paneTitle()).toBe('Recovery Spin 40')
    expect(screen.queryByTestId('plan-month')).toBeNull()
    expect(address()).toBe(`/plan?day=2026-10-16&entry=${entryId(4)}`)
    await click(within(pane()).getByRole('button', { name: 'Month' }))
    await screen.findByTestId('plan-month')
    expect(address()).toBe('/plan?day=2026-10-16')
    expect(within(column()).getByTestId('plan-day-heading').textContent).toBe('Friday 16 October')
  })

  it('lets what was opened go when the view changes, and starts the week afresh', async () => {
    mount(`/plan?day=2026-10-16&entry=${entryId(4)}`)
    await screen.findByTestId('week-range')
    expect(paneTitle()).toBe('Recovery Spin 40')
    await click(within(column()).getByRole('radio', { name: 'Month' }))
    await screen.findByTestId('plan-month')
    expect(address()).toBe('/plan?day=2026-10-16')
    await click(within(column()).getByRole('radio', { name: 'Week' }))
    // The chosen day stays, and the pane is its workout.
    expect(paneTitle()).toBe('Recovery Spin 40')
    expect(within(column()).getByTestId('plan-day-heading').textContent).toBe('Friday 16 October')
  })

  it('opens on the view the rider last chose', async () => {
    window.localStorage.setItem('openhammy.planView', 'month')
    mount()
    restore?.()
    cleanup()
    restore = asDesktop()
    window.history.replaceState(null, '', '/plan')
    window.localStorage.setItem('openhammy.planView', 'month')
    render(
      <PlanTestProviders plan={plan} history={history}>
        <LibraryProvider services={{ backend: library, loadCatalog: () => Promise.resolve(catalog) }}>
          <PlanPage rider={rider} now={now} />
        </LibraryProvider>
      </PlanTestProviders>,
    )
    await screen.findByTestId('plan-month')
    expect(within(column()).getByRole('radio', { name: 'Month' }).getAttribute('aria-checked')).toBe('true')
  })
})

describe('the Plan where it is not wide', () => {
  it('stays a list of rows with its own stepper on an iPad in portrait', async () => {
    mount('/plan', asTablet)
    await screen.findByTestId('week-range')
    expect(document.querySelectorAll('li.plan-row')).toHaveLength(7)
    expect(document.querySelector('.split')).toBeNull()
    expect(screen.queryByRole('region', { name: 'Workout' })).toBeNull()
  })

  it('stays the phone’s strip on a phone, with a page for a workout and no pane', async () => {
    mount('/plan', () => asPhone())
    await screen.findByTestId('week-range')
    expect(document.querySelector('.split')).toBeNull()
    expect(screen.getByRole('list', { name: 'Days of the week' })).toBeTruthy()
    await click(within(screen.getAllByRole('list')[0]!.closest('main, body')!).getAllByRole('link', { name: /Recovery Spin 40/u })[0]!)
    expect(window.location.pathname).toBe(`/plan/workout/${entryId(4)}`)
  })
})
