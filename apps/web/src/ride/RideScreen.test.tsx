// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { preloadScreens } from '../ui/lazyScreen'
import { asPhone, asTablet } from '../ui/testDesktop'
import { MemoryJournalStorage } from '@openhammy/ride/journalStorage'
import { RideHost, type RideHostState } from './rideHost'
import { RideLayer } from './RideLayer'
import { useRideState } from './RideProvider'
import { FakeRideEngine, FakeSensors, FakeWakeLock, shortWorkout, trainerCapabilities } from './testRide'

const figures = { weight: null, unit: 'metric' } as const
const bluetooth = { requestDevice: async () => Promise.reject(new Error('not used')) }

/** A ride in progress over fakes, drawn by the same layer the app uses. */
function ride(prepare: (engine: FakeRideEngine, sensors: FakeSensors) => void = () => undefined) {
  const sensors = new FakeSensors()
  sensors.connect('trainer', 'Scripted trainer')
  sensors.readings = { power: 180 }
  const wakeLock = new FakeWakeLock()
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
    wakeLock,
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
  return { host, sensors, engine: engines[0]!, wakeLock }
}

const screenOf = () => screen.getByTestId('ride-screen')
/** The Heart rate tile's label: the profile's legend, once there is a strap, says the same two words. */
const heartRateLabel = () => within(screenOf()).getAllByText('Heart rate').find((element) => element.closest('[data-testid="ride-heart-rate-legend"]') === null)
const text = (id: string) => within(screenOf()).getByTestId(id).textContent

// The app fetches its screens on demand; a test draws them as the app does a moment after it starts.
beforeAll(() => preloadScreens())

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  delete document.documentElement.dataset['platform']
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the ride screen', () => {
  it('shows the interval, the target at the FTP, the power and what is left in the step', () => {
    ride()
    expect(text('ride-interval')).toBe('Interval 1 of 3')
    expect(text('ride-target')).toContain('125')
    expect(text('ride-power')).toBe('180')
    expect(text('ride-left-in-step')).toBe('0:20')
    expect(text('ride-clock')).toContain('1:10')
    expect(text('ride-clock')).toContain('left')
    expect(within(screenOf()).getByText('Z1 · 50%')).toBeTruthy()
  })

  it('names itself by the workout, as a modal dialog', () => {
    ride()
    expect(screen.getByRole('dialog', { name: 'Short Spin' })).toBe(screenOf())
    expect(screenOf().getAttribute('aria-modal')).toBe('true')
  })

  it('says it is waiting for the first pedal stroke, with the controls off', () => {
    ride((engine) => {
      engine.waitingForPedalling = true
    })
    expect(text('ride-chip')).toBe('Waiting')
    expect(text('ride-state')).toContain('Waiting for pedalling')
    expect(text('ride-state')).toContain('The clock starts with your first pedal stroke.')
    for (const id of ['ride-pause', 'ride-intensity-up', 'ride-intensity-down', 'ride-extend', 'ride-skip']) {
      expect((within(screenOf()).getByTestId(id) as HTMLButtonElement).disabled, id).toBe(true)
    }
  })

  it('says a read-only trainer does not control resistance', () => {
    ride((engine) => {
      engine.controlsResistance = false
    })
    expect(text('ride-chip')).toBe('Read-only')
    expect(text('ride-state')).toContain('Not controlling resistance. Ride to the target yourself.')
  })

  it('pauses and resumes the clock from the Pause control, and lets the screen sleep while paused', () => {
    const { engine, wakeLock } = ride()
    fireEvent.click(within(screenOf()).getByTestId('ride-pause'))
    expect(engine.snapshot?.workout.paused).toBe(true)
    expect(text('ride-chip')).toBe('Paused')
    expect(within(screenOf()).getByTestId('ride-pause').textContent).toBe('Resume')
    expect(wakeLock.calls).toStrictEqual(['acquire', 'release'])
    fireEvent.click(within(screenOf()).getByTestId('ride-pause'))
    expect(engine.snapshot?.workout.paused).toBe(false)
    expect(wakeLock.calls).toStrictEqual(['acquire', 'release', 'acquire'])
  })

  it('moves the intensity a percent at a time, and the target with it', () => {
    ride()
    fireEvent.click(within(screenOf()).getByTestId('ride-intensity-up'))
    expect(text('ride-intensity')).toBe('101%')
    expect(text('ride-target')).toContain('126')
    fireEvent.click(within(screenOf()).getByTestId('ride-intensity-down'))
    fireEvent.click(within(screenOf()).getByTestId('ride-intensity-down'))
    expect(text('ride-intensity')).toBe('99%')
    expect(text('ride-target')).toContain('124')
  })

  it('stops the intensity at 50% and at 150%', () => {
    const { engine } = ride()
    act(() => engine.perform((driver) => driver.setIntensityBias(1.5)))
    expect((within(screenOf()).getByTestId('ride-intensity-up') as HTMLButtonElement).disabled).toBe(true)
    act(() => engine.perform((driver) => driver.setIntensityBias(0.5)))
    expect((within(screenOf()).getByTestId('ride-intensity-down') as HTMLButtonElement).disabled).toBe(true)
  })

  it('adds a minute to the step with +1:00', () => {
    ride()
    fireEvent.click(within(screenOf()).getByTestId('ride-extend'))
    expect(text('ride-left-in-step')).toBe('1:20')
    expect(text('ride-clock')).toContain('2:10')
  })

  it('skips the interval only after a hold, and the last interval cannot be skipped', () => {
    vi.useFakeTimers()
    const { engine } = ride()
    const skip = within(screenOf()).getByTestId('ride-skip')
    fireEvent.pointerDown(skip, { pointerId: 1, button: 0 })
    act(() => vi.advanceTimersByTime(500))
    fireEvent.pointerUp(skip, { pointerId: 1, button: 0 })
    expect(text('ride-interval')).toBe('Interval 1 of 3')
    fireEvent.pointerDown(skip, { pointerId: 1, button: 0 })
    act(() => vi.advanceTimersByTime(1100))
    fireEvent.pointerUp(skip, { pointerId: 1, button: 0 })
    expect(text('ride-interval')).toBe('Interval 2 of 3')
    expect(text('ride-target')).toContain('175')
    act(() => engine.perform((driver) => driver.skip()))
    expect(text('ride-interval')).toBe('Interval 3 of 3')
    expect((within(screenOf()).getByTestId('ride-skip') as HTMLButtonElement).disabled).toBe(true)
  })

  it('vibrates on Android when a hold completes, and not on iOS', () => {
    vi.useFakeTimers()
    const vibrate = vi.fn(() => true)
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate })
    document.documentElement.dataset['platform'] = 'android'
    ride()
    const skip = within(screenOf()).getByTestId('ride-skip')
    fireEvent.pointerDown(skip, { pointerId: 1, button: 0 })
    act(() => vi.advanceTimersByTime(1100))
    fireEvent.pointerUp(skip, { pointerId: 1, button: 0 })
    expect(vibrate).toHaveBeenCalledTimes(1)
    cleanup()
    vibrate.mockClear()
    document.documentElement.dataset['platform'] = 'ios'
    ride()
    const again = within(screenOf()).getByTestId('ride-skip')
    fireEvent.pointerDown(again, { pointerId: 1, button: 0 })
    act(() => vi.advanceTimersByTime(1100))
    fireEvent.pointerUp(again, { pointerId: 1, button: 0 })
    expect(vibrate).not.toHaveBeenCalled()
    Reflect.deleteProperty(navigator, 'vibrate')
  })

  it('works from a hardware keyboard: Space pauses, the arrows move the intensity', () => {
    const { engine } = ride()
    fireEvent.keyDown(screenOf(), { key: ' ' })
    expect(engine.snapshot?.workout.paused).toBe(true)
    fireEvent.keyDown(screenOf(), { key: ' ' })
    expect(engine.snapshot?.workout.paused).toBe(false)
    fireEvent.keyDown(screenOf(), { key: 'ArrowRight' })
    expect(text('ride-intensity')).toBe('101%')
    fireEvent.keyDown(screenOf(), { key: 'ArrowLeft' })
    fireEvent.keyDown(screenOf(), { key: 'ArrowLeft' })
    expect(text('ride-intensity')).toBe('99%')
  })

  it('shows a trainer that refused a command, and a trainer that dropped out, as what they are', () => {
    const { sensors } = ride()
    act(() => {
      sensors.controlFailure = 'Trainer refused or failed a command · Close other cycling apps.'
      sensors.changes.send()
    })
    expect(text('ride-chip')).toBe('Control failed')
    expect(within(screenOf()).getByRole('list', { name: 'Messages' }).textContent).toContain('Trainer refused or failed a command')
    act(() => {
      sensors.controlFailure = undefined
      sensors.trainerConnected = false
      sensors.readings = {}
      sensors.changes.send()
    })
    expect(text('ride-chip')).toBe('Reconnecting')
    expect(text('ride-power')).toBe('—')
    expect(text('ride-verdict')).toBe('No power reading · trainer reconnecting')
  })

  it('on a phone draws a sensor row only once there is a source for it: no placeholder for a missing cadence source, strap or weight', () => {
    const restore = asPhone()
    const { sensors } = ride()
    expect(within(screenOf()).queryByText('Cadence')).toBeNull()
    expect(within(screenOf()).queryByText('Heart rate')).toBeNull()
    expect(within(screenOf()).queryByText('W/kg')).toBeNull()
    expect(screenOf().textContent).not.toContain('No sensor')
    expect(screenOf().textContent).not.toContain('No weight')
    act(() => {
      sensors.connect('heartRate', 'Polar H10')
      sensors.readings = { power: 180, heartRate: 140, cadence: 90 }
      sensors.cadenceSource = 'trainer'
      sensors.changes.send()
    })
    expect(heartRateLabel()).toBeTruthy()
    expect(within(screenOf()).getByText('Cadence')).toBeTruthy()
    expect(screenOf().textContent).toContain('140')
    expect(screenOf().textContent).toContain('90')
    restore()
  })

  it('on an iPad keeps the board as it was: every sensor tile with its note, and the profile in the board', () => {
    const restore = asTablet()
    const { sensors } = ride()
    expect(screenOf().getAttribute('data-phone')).toBeNull()
    expect(screenOf().textContent).toContain('No sensor')
    expect(screenOf().textContent).toContain('No weight')
    for (const label of ['Cadence', 'Heart rate', 'W/kg', 'Calories']) expect(within(screenOf()).getByText(label)).toBeTruthy()
    // The profile is part of the board, not pinned above the controls, and the next step is one line.
    expect(screenOf().querySelector('[data-pinned]')).toBeNull()
    expect(within(screenOf()).getByTestId('ride-timeline').closest('section')?.getAttribute('aria-label')).toBe('Status')
    expect(within(screenOf()).queryByTestId('ride-next')).toBeNull()
    act(() => {
      sensors.readings = { power: 180, heartRate: 140 }
      sensors.changes.send()
    })
    expect(screenOf().textContent).toContain('HR strap')
    restore()
  })

  it('says where a reading comes from to a screen reader, and on a tap for a moment', () => {
    const restore = asPhone()
    vi.useFakeTimers()
    const { sensors } = ride()
    act(() => {
      sensors.connect('heartRate', 'Polar H10')
      sensors.readings = { power: 180, heartRate: 140 }
      sensors.changes.send()
    })
    // The note is in the row's words for a screen reader.
    expect(screenOf().textContent).toContain('HR strap')
    const row = heartRateLabel()!.closest('div')!
    fireEvent.click(row)
    expect(row.textContent).toContain('HR strap')
    expect(row.textContent).not.toContain('140')
    act(() => {
      vi.advanceTimersByTime(3100)
    })
    expect(row.textContent).toContain('140')
    restore()
  })

  it('draws no heart rate over the profile without a strap, and a line with its legend and badge once there is one', () => {
    const { sensors, engine } = ride()
    const line = () => within(screenOf()).queryByTestId('ride-heart-rate-line')
    expect(line()).toBeNull()
    expect(within(screenOf()).queryByTestId('ride-heart-rate-legend')).toBeNull()
    expect(within(screenOf()).getByTestId('ride-timeline').getAttribute('aria-label')).not.toContain('Heart rate')
    // A strap is connected but has not read yet: the legend says what the line will be.
    act(() => {
      sensors.connect('heartRate', 'Polar H10')
      sensors.changes.send()
    })
    expect(within(screenOf()).getByTestId('ride-heart-rate-legend').textContent).toBe('Heart rate')
    expect(within(screenOf()).queryByTestId('ride-heart-rate-badge')).toBeNull()
    act(() => {
      for (const bpm of [138, 140, 145]) {
        engine.advance(1)
        engine.heartRateTrace.add(bpm, engine.snapshot!.workout)
      }
      engine.changes.send()
    })
    expect(within(screenOf()).getByTestId('ride-heart-rate-legend').textContent).toBe('Heart rateavg 141 / max 145')
    expect(within(screenOf()).getByTestId('ride-heart-rate-badge').textContent).toBe('145')
    expect(line()!.querySelectorAll('polyline')).toHaveLength(2)
    expect(line()!.querySelectorAll('[data-bpm]')).toHaveLength(2)
    expect(within(screenOf()).getByTestId('ride-timeline').getAttribute('aria-label')).toContain('Heart rate 145 beats per minute, average 141, highest 145')
  })

  it('names the next interval, and says the workout is over when it is', () => {
    const { engine } = ride((fake) => {
      fake.controlsResistance = false
    })
    expect(text('ride-state')).toContain('Next')
    expect(text('ride-state')).toContain('Endurance · 0:30 · 175 W')
    act(() => engine.advance(80))
    expect(text('ride-interval')).toBe('Workout complete')
    expect(text('ride-chip')).toBe('Done')
    expect(text('ride-state')).toContain('Ride complete')
    expect(text('ride-state')).toContain('The workout is over. End closes the ride.')
  })

  it('names a tapped step still to come on the timeline', () => {
    ride()
    const plot = within(screenOf()).getByTestId('ride-timeline')
    plot.getBoundingClientRect = () => ({ left: 0, width: 700, top: 0, height: 44, right: 700, bottom: 44, x: 0, y: 0, toJSON: () => ({}) })
    // 40 s of 70 is inside the second interval.
    fireEvent.pointerUp(plot, { clientX: 400 })
    expect(within(screenOf()).getByTestId('ride-timeline-caption').textContent).toContain('Interval 2 · Endurance · 0:30 · 175 W')
  })
})

/** A ride that is recording to its journal, as the End question reads it. */
const recording = (engine: FakeRideEngine): void => {
  engine.recorder = { rideID: 'r', isRecording: true, isSaved: false, keepsUnfinishedRide: false, failure: null, soFar: () => undefined }
}

describe('putting the ride away, and ending it', () => {
  it('goes to a strip with its ⌄, with Escape, and with a drag down on the grabber; the ride goes on', () => {
    const { host, engine } = ride()
    fireEvent.click(within(screenOf()).getByTestId('ride-minimise'))
    expect(host.getState().ride?.minimised).toBe(true)
    expect(screen.queryByTestId('ride-screen')).toBeNull()
    expect(engine.ended).toBe(false)
    act(() => host.expand())
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(host.getState().ride?.minimised).toBe(true)
    act(() => host.expand())
    const grabber = within(screenOf()).getByTestId('ride-grabber')
    fireEvent.pointerDown(grabber, { pointerId: 1, button: 0, clientY: 10 })
    fireEvent.pointerUp(grabber, { pointerId: 1, button: 0, clientY: 30 })
    expect(host.getState().ride?.minimised).toBe(false)
    fireEvent.pointerDown(grabber, { pointerId: 1, button: 0, clientY: 10 })
    fireEvent.pointerUp(grabber, { pointerId: 1, button: 0, clientY: 160 })
    expect(host.getState().ride?.minimised).toBe(true)
  })

  it('shows the strip above the tab bar with what the ride is doing, and Resume brings the ride back', () => {
    const { host, engine } = ride()
    act(() => host.minimise())
    const strip = screen.getByTestId('ride-strip')
    expect(within(strip).getByTestId('ride-in-progress').textContent).toBe('Ride in progress0:00 ridden · running')
    act(() => engine.advance(30))
    expect(within(strip).getByTestId('ride-in-progress').textContent).toBe('Ride in progress0:30 ridden · running')
    act(() => engine.perform((driver) => driver.pause()))
    expect(within(strip).getByTestId('ride-in-progress').textContent).toBe('Ride in progress0:30 ridden · paused')
    fireEvent.click(within(strip).getByTestId('ride-resume'))
    expect(host.getState().ride?.minimised).toBe(false)
  })

  it('says Ride complete and Open on the strip once the workout is over', () => {
    const { host, engine } = ride()
    act(() => {
      engine.advance(80)
      host.minimise()
    })
    const strip = screen.getByTestId('ride-strip')
    expect(strip.textContent).toContain('Ride complete')
    expect(within(strip).getByTestId('ride-resume').textContent).toBe('Open')
  })

  it('asks before it ends a ride, with what has been ridden, and Keep riding changes nothing', () => {
    const { host, engine } = ride()
    recording(engine)
    fireEvent.click(within(screenOf()).getByTestId('ride-end'))
    const question = screen.getByRole('dialog', { name: 'End the ride?' })
    expect(question.textContent).toContain('0:00 ridden · interval 1 of 3')
    expect(question.textContent).toContain('Ending saves what you rode')
    expect(within(question).getByRole('button', { name: 'End and save' })).toBeTruthy()
    fireEvent.click(within(question).getByRole('button', { name: 'Keep riding' }))
    expect(screen.queryByRole('dialog', { name: 'End the ride?' })).toBeNull()
    expect(host.getState().ride).not.toBeNull()
  })

  it('ends a ride that recorded nothing without saving, and says so', async () => {
    const { host, engine } = ride()
    fireEvent.click(within(screenOf()).getByTestId('ride-end'))
    expect(screen.getByRole('dialog', { name: 'End the ride?' }).textContent).toContain('Recording isn')
    fireEvent.click(within(screenOf()).getByTestId('ride-end'))
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog', { name: 'End the ride?' })).getByRole('button', { name: 'End without saving' }))
    })
    expect(engine.ended).toBe(true)
    expect(host.getState().ride).toBeNull()
  })

  it('offers the cool-down of an open-ended test before ending it', () => {
    const { engine } = ride((fake) => {
      fake.coolDownStep = 2
      recording(fake)
    })
    fireEvent.click(within(screenOf()).getByTestId('ride-end'))
    const question = screen.getByRole('dialog', { name: 'End the ride?' })
    expect(question.textContent).toContain('Start the cool-down to finish the test')
    fireEvent.click(within(question).getByRole('button', { name: 'Start cool-down' }))
    expect(engine.coolDowns).toBe(1)
  })

  it('ends a ride that is finished and saved at once, without asking', async () => {
    const { host, engine } = ride()
    engine.recorder = { rideID: 'r', isRecording: false, isSaved: true, keepsUnfinishedRide: false, failure: null, soFar: () => undefined }
    await act(async () => {
      fireEvent.click(within(screenOf()).getByTestId('ride-end'))
    })
    expect(screen.queryByRole('dialog', { name: 'End the ride?' })).toBeNull()
    expect(engine.ended).toBe(true)
    expect(host.getState().ride).toBeNull()
  })

  it('keeps every control at 44 px or more by naming them in the screen’s own style (checked in the screenshot pass)', () => {
    ride()
    expect(trainerCapabilities.range?.maximum).toBe(600)
    for (const id of ['ride-minimise', 'ride-end', 'ride-intensity-down', 'ride-intensity-up', 'ride-pause', 'ride-extend', 'ride-skip']) {
      expect(within(screenOf()).getByTestId(id), id).toBeTruthy()
    }
  })
})
