// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { preloadScreens } from '../ui/lazyScreen'
import { addDays, planDayOf } from '@openhammy/domain'
import type { RideEvent, RideSample, StoredRide } from '@openhammy/ride/journal'
import { MemoryJournalStorage } from '@openhammy/ride/journalStorage'
import { FakePlan } from '../plan/fakePlan'
import { seedEntry } from '../plan/testPlan'
import { PlanTestProviders } from '../plan/testProviders'
import { asDesktop } from '../ui/testDesktop'
import { CompletionScreen } from './CompletionScreen'
import { type CompletedRide, RideHost, type RideHostState } from './rideHost'
import { RideLayer } from './RideLayer'
import { useRideState } from './RideProvider'
import { FakeRideEngine, FakeSensors, FakeWakeLock, shortWorkout, trainerCapabilities } from './testRide'

// The ride and Completion as a computer draws them (the desktop look): the same figures, controls, roles and
// test ids as on a phone, laid out for the width, plus what only the width has room for: the power recorded
// so far while riding, the intervals as a table, and what is next on the plan.

vi.mock('../library/download', () => ({ downloadBytes: () => undefined }))

const figures = { weight: null, unit: 'metric' } as const
const bluetooth = { requestDevice: async () => Promise.reject(new Error('not used')) }
const start = Date.UTC(2026, 10, 9, 8, 0, 0) / 1000

const sample = (second: number, power: number | null, target: number | null): RideSample => ({
  t: start + second,
  power,
  targetPower: target,
  cadence: power === null ? null : 88,
  heartRate: power === null ? null : 140,
  speed: null,
  elapsed: second,
})
const event = (second: number, kind: RideEvent['kind'], value: number | null = null): RideEvent => ({ t: start + second, kind, value, elapsed: second })

/**
 * The short workout ridden for `seconds` at its targets (125, 175 and 125 W at an FTP of 250): to its end at
 * 70, and otherwise still being ridden, or ended there by the rider with `ended`.
 */
function recorded(seconds: number, ended = false): StoredRide {
  const samples: RideSample[] = []
  for (let second = 0; second <= seconds; second += 1) {
    const target = second < 20 ? 125 : second < 50 ? 175 : 125
    samples.push(sample(second, target, target))
  }
  const steps = [
    [0, 20],
    [20, 50],
    [50, 70],
  ] as const
  const events: RideEvent[] = []
  steps.forEach(([from, to], index) => {
    if (seconds >= from) events.push(event(from, 'stepEntered', index))
    if (seconds >= to) events.push(event(to, 'stepExited', index))
  })
  const finished = seconds >= 70
  if (finished) events.push(event(70, 'workoutCompleted'))
  return {
    id: '00000000-0000-4000-8000-000000000001',
    startedAt: start,
    ftpWatts: 250,
    context: { workoutId: 'short-spin', workoutName: 'Short Spin', plannedSeconds: 70, source: 'trainer', tolerance: 0.05 },
    samples,
    events: ended ? [...events, event(seconds, 'ended')] : events,
    outcome: finished || ended ? 'finalized' : null,
  }
}

let restore: () => void = () => undefined

// The app fetches its screens on demand; a test draws them as the app does a moment after it starts.
beforeAll(() => preloadScreens())

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  restore = asDesktop()
})

afterEach(() => {
  cleanup()
  restore()
  vi.useRealTimers()
})

/** A ride in progress over fakes, drawn by the same layer the app uses. */
function ride(prepare: (engine: FakeRideEngine, sensors: FakeSensors) => void = () => undefined) {
  const sensors = new FakeSensors()
  sensors.connect('trainer', 'Scripted trainer')
  sensors.capabilities = trainerCapabilities
  sensors.readings = { power: 180 }
  const engines: FakeRideEngine[] = []
  const host = new RideHost({
    support: { available: true, bluetooth, canReconnectWithoutPicker: true },
    createSensors: () => sensors,
    createEngine: (options) => {
      const engine = new FakeRideEngine(options.workout, options.ftp)
      prepare(engine, sensors)
      engines.push(engine)
      return engine
    },
    wakeLock: new FakeWakeLock(),
    journalStorage: () => new MemoryJournalStorage(),
    capabilityStorage: { get: async () => undefined, set: async () => undefined, remove: async () => undefined },
    setInterval: () => 1,
    clearInterval: () => undefined,
  })
  host.openPreflight({ workout: shortWorkout, planEntryId: undefined, riderId: 'anna', savesHeartRate: () => false })
  host.start({ watts: 250, setOn: new Date() }, figures)
  function Layer() {
    const state: RideHostState = useRideState(host)
    return <RideLayer host={host} state={state} ftp={null} figures={figures} ftpLoading={false} riderName={null} />
  }
  render(<Layer />)
  return { host, sensors, engine: engines[0]! }
}

const rideScreen = () => screen.getByTestId('ride-screen')
const text = (id: string) => within(rideScreen()).getByTestId(id).textContent
const recorder = (soFar: () => unknown) => ({ rideID: 'r', isRecording: true, isSaved: false, keepsUnfinishedRide: false, failure: null, soFar })

describe('the ride on a computer', () => {
  it('is the same modal dialog, named by the workout, with the same figures', () => {
    ride()
    expect(screen.getByRole('dialog', { name: 'Short Spin' })).toBe(rideScreen())
    expect(rideScreen().hasAttribute('data-desktop')).toBe(true)
    expect(text('ride-interval')).toBe('Interval 1 of 3')
    expect(text('ride-target')).toContain('125 W')
    expect(text('ride-power')).toBe('180')
    expect(text('ride-left-in-step')).toBe('0:20')
    expect(text('ride-clock')).toBe('Remaining1:10')
    expect(text('ride-elapsed')).toBe('0:00')
    expect(text('ride-chip')).not.toBe('')
    expect(within(rideScreen()).getByText('Z1 · 50%')).toBeTruthy()
    expect(within(rideScreen()).getByRole('progressbar', { name: 'Step progress' })).toBeTruthy()
    expect(within(rideScreen()).getByRole('img', { name: /./u })).toBe(within(rideScreen()).getByTestId('ride-timeline'))
    // A phone's grabber is for a finger; a computer has the ⌄ and Escape.
    expect(within(rideScreen()).queryByTestId('ride-grabber')).toBeNull()
  })

  it('draws cadence and heart rate large, and says why when there is no reading', () => {
    const { sensors } = ride()
    const now = within(rideScreen()).getByRole('region', { name: 'Now' })
    expect(now.textContent).toContain('Cadence')
    expect(now.textContent).toContain('Heart rate')
    expect(now.textContent).not.toContain('bpm')
    act(() => {
      sensors.connect('heartRate', 'Strap')
      sensors.readings = { power: 180, cadence: 89, heartRate: 158 }
      sensors.changes.send()
    })
    expect(now.textContent).toContain('89rpm')
    expect(now.textContent).toContain('158bpm')
    expect(text('ride-connections')).toBe('Trainer connectedStrap connected')
  })

  it('has every control of the phone’s ride in its rail, and they act the same', () => {
    const { engine } = ride()
    const rail = within(rideScreen()).getByRole('complementary', { name: 'Step and controls' })
    for (const id of ['ride-intensity-down', 'ride-intensity-up', 'ride-extend', 'ride-pause', 'ride-skip', 'ride-end']) {
      expect(within(rail).getByTestId(id), id).toBeTruthy()
    }
    expect(within(rail).getByTestId('ride-state')).toBeTruthy()

    fireEvent.click(within(rail).getByRole('button', { name: 'Increase intensity' }))
    expect(text('ride-intensity')).toBe('101%')
    expect(text('ride-target')).toContain('126 W')
    fireEvent.click(within(rail).getByRole('button', { name: 'Decrease intensity' }))
    expect(text('ride-intensity')).toBe('100%')

    fireEvent.click(within(rail).getByRole('button', { name: 'Add one minute to this step' }))
    expect(text('ride-left-in-step')).toBe('1:20')

    fireEvent.click(within(rail).getByRole('button', { name: 'Pause' }))
    expect(engine.snapshot?.workout?.paused).toBe(true)
    fireEvent.click(within(rail).getByRole('button', { name: 'Resume' }))
    expect(engine.snapshot?.workout?.paused).toBe(false)

    // The keyboard and a screen reader skip directly; a mouse holds.
    fireEvent.click(within(rail).getByRole('button', { name: 'Skip' }), { detail: 0 })
    expect(text('ride-interval')).toBe('Interval 2 of 3')
  })

  it('works from the keyboard as on a phone, and Escape puts the ride away', () => {
    const { host } = ride()
    fireEvent.keyDown(rideScreen(), { key: 'ArrowRight' })
    expect(text('ride-intensity')).toBe('101%')
    fireEvent.keyDown(rideScreen(), { key: ' ' })
    expect(within(rideScreen()).getByRole('button', { name: 'Resume' })).toBeTruthy()
    fireEvent.click(within(rideScreen()).getByRole('button', { name: 'Minimise the ride' }))
    expect(host.getState().ride?.minimised).toBe(true)
    expect(screen.getByTestId('ride-strip')).toBeTruthy()
  })

  it('asks before it ends the ride, from End in the rail', () => {
    const { engine } = ride((each) => {
      each.recorder = recorder(() => undefined)
    })
    fireEvent.click(within(rideScreen()).getByTestId('ride-end'))
    const sheet = screen.getByRole('dialog', { name: 'End the ride?' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Keep riding' }))
    expect(screen.queryByRole('dialog', { name: 'End the ride?' })).toBeNull()
    expect(engine.ended).toBe(false)
  })

  it('charts the power recorded so far against its target, and the stress so far', () => {
    let stored: StoredRide | undefined
    const { engine } = ride((each) => {
      each.recorder = recorder(() => stored)
    })
    const soFar = within(rideScreen()).getByTestId('ride-so-far')
    // Nothing readable yet: a line, never an empty chart.
    expect(soFar.textContent).toContain('Nothing is recorded yet.')
    expect(text('ride-tss')).toBe('TSS so far—')
    // Past the first twenty seconds the recorder is read again every ten seconds of the ride clock, not on every tick.
    act(() => engine.advance(20))
    stored = recorded(65)
    act(() => engine.advance(5))
    expect(within(soFar).queryByTestId('ride-chart')).toBeNull()
    act(() => engine.advance(5))
    const chart = within(soFar).getByTestId('ride-chart')
    expect(chart.querySelectorAll('path.line.power').length).toBeGreaterThan(0)
    expect(chart.querySelectorAll('path.target').length).toBeGreaterThan(0)
    expect(text('ride-tss')).toMatch(/^TSS so far\d+$/u)
  })

  it('says the chart starts with the first pedal stroke while it waits for one', () => {
    ride((engine) => {
      engine.waitingForPedalling = true
    })
    expect(text('ride-so-far')).toContain('The chart starts with the first pedal stroke.')
    expect((within(rideScreen()).getByTestId('ride-pause') as HTMLButtonElement).disabled).toBe(true)
  })

  it('marks the FTP on the profile and the times under it', () => {
    ride()
    const profile = within(rideScreen()).getByRole('region', { name: 'Workout profile' })
    expect(profile.textContent).toContain('FTP 250 W')
    expect(profile.textContent).toContain('0:00')
    expect(profile.textContent).toContain('1:10')
  })

  it('keeps the phone’s board where the look is not the desktop one', () => {
    restore()
    ride()
    expect(rideScreen().hasAttribute('data-desktop')).toBe(false)
    expect(within(rideScreen()).getByTestId('ride-grabber')).toBeTruthy()
    expect(within(rideScreen()).queryByTestId('ride-so-far')).toBeNull()
  })
})

// MARK: Completion

const today = planDayOf(new Date())
const planned = { source: 'library', id: 'recovery-spin-40', name: 'Recovery Spin 40', focus: 'Recovery', detail: '', workout: shortWorkout.document } as const

function complete(stored: StoredRide, options: { plan?: FakePlan; riderId?: string | undefined } = {}) {
  const host = { dismissCompletion: vi.fn() } as unknown as RideHost
  const completion: CompletedRide = { ride: stored, workout: shortWorkout }
  const riderId = 'riderId' in options ? options.riderId : 'anna'
  render(
    <PlanTestProviders plan={options.plan ?? new FakePlan()}>
      <CompletionScreen host={host} completion={completion} riderId={riderId} />
    </PlanTestProviders>,
  )
  return host
}

const completionScreen = () => screen.getByTestId('completion-screen')
const figure = (id: string) => within(completionScreen()).getByTestId(`completion-${id}`).textContent

describe('Completion on a computer', () => {
  it('names the ending, the workout, when it was ridden and at which FTP in its bar', () => {
    complete(recorded(70))
    expect(screen.getByRole('dialog', { name: 'Ride complete' })).toBe(completionScreen())
    const bar = within(completionScreen()).getByRole('banner')
    expect(bar.textContent).toContain('Short Spin')
    expect(bar.textContent).toContain('FTP 250 W')
    expect(within(bar).getByRole('button', { name: 'Download FIT file' })).toBeTruthy()
    expect(within(bar).getByRole('button', { name: 'Done' })).toBeTruthy()
    expect(completionScreen().textContent).toContain('100% of the workout ridden')
    expect(figure('saved')).toContain('Saved on this device')
  })

  it('shows six figures in one strip and the rest beside the chart’s title, never a made-up number', () => {
    complete(recorded(70))
    const strip = within(completionScreen()).getByRole('region', { name: 'Figures' })
    expect([...strip.children].map((each) => each.getAttribute('data-testid'))).toEqual(['completion-time', 'completion-avg-power', 'completion-np', 'completion-if', 'completion-tss', 'completion-work'])
    expect(figure('time')).toContain('1:10')
    expect(figure('np')).toMatch(/\d+ W/u)
    expect(figure('if')).toMatch(/0\.\d\d/u)
    expect(figure('hr')).toBe('Avg HR 140 bpm')
    expect(figure('cadence')).toBe('Avg cadence 88 rpm')
    expect(figure('kcal')).toMatch(/^Calories \d+ kcal$/u)
    expect(within(completionScreen()).getByTestId('completion-chart').querySelector('[data-testid="ride-chart"]')).not.toBeNull()
    cleanup()
    complete(recorded(25, true))
    expect(screen.getByRole('dialog', { name: 'Ride ended' })).toBe(completionScreen())
    expect(figure('np')).toContain('Ride under 1 min')
    expect(completionScreen().textContent).toContain('Ended at 0:25')
  })

  it('lists the intervals as a table, with what happened to each as a note', () => {
    complete(recorded(25, true))
    const table = within(completionScreen()).getByRole('table')
    expect(within(table).getAllByRole('columnheader').map((each) => each.textContent)).toEqual(['Interval', 'Time', 'Target', 'Avg power', 'NP', 'In band', 'Note'])
    const first = within(table).getByTestId('completion-interval-0')
    expect(within(first).getByRole('rowheader').textContent).toBe('Interval 10:00–0:20')
    expect(first.textContent).toContain('125 W')
    expect(within(table).getByTestId('completion-interval-1').textContent).toContain('Partial')
  })

  it('shows the time in each zone in the rail', () => {
    complete(recorded(70))
    const zones = within(completionScreen()).getByTestId('completion-zones')
    expect(within(zones).getByTestId('completion-zone-1').textContent).toContain('Z1 Active recovery')
    expect(within(zones).getByTestId('completion-zone-1').textContent).toContain('0:40')
    expect(within(zones).getByTestId('completion-zone-2').textContent).toContain('0:30')
    expect(within(zones).getByTestId('completion-zone-7').textContent).toContain('0%')
    cleanup()
    complete({ ...recorded(70), samples: [], events: [], ftpWatts: null })
    expect(within(completionScreen()).getByTestId('completion-zones').textContent).toContain('no FTP')
    expect(completionScreen().textContent).toContain('No samples were recorded.')
    expect((within(completionScreen()).getByTestId('completion-fit') as HTMLButtonElement).disabled).toBe(true)
  })

  it('names what is next on the plan, and opening it closes Completion', async () => {
    const plan = new FakePlan()
    seedEntry(plan, 'anna', 1, today, planned)
    seedEntry(plan, 'anna', 2, addDays(today, 2), planned)
    const host = complete(recorded(70), { plan })
    const next = within(completionScreen()).getByTestId('completion-next')
    const link = await within(next).findByRole('link')
    // Today's entry is not "next": the first one after today is.
    expect(link.textContent).toContain('Recovery Spin 40')
    expect(link.getAttribute('href')).toBe('/plan/workout/00000000-0000-4000-8000-000000000002')
    fireEvent.click(link)
    expect(window.location.pathname).toBe('/plan/workout/00000000-0000-4000-8000-000000000002')
    expect(host.dismissCompletion).toHaveBeenCalledTimes(1)
  })

  it('says so when nothing else is planned, and leaves the plan out where there is no rider to read it for', async () => {
    complete(recorded(70))
    expect(await within(completionScreen()).findByText('Nothing else is planned for the next 7 days.')).toBeTruthy()
    cleanup()
    complete(recorded(70), { riderId: undefined })
    expect(within(completionScreen()).queryByTestId('completion-next')).toBeNull()
  })

  it('closes with Done', () => {
    const host = complete(recorded(70))
    fireEvent.click(within(completionScreen()).getByTestId('completion-done'))
    expect(host.dismissCompletion).toHaveBeenCalledTimes(1)
  })
})
