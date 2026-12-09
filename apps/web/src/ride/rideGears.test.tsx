// @vitest-environment jsdom
// Intent: while the rider sets the resistance, the Intensity pair becomes "Gear n of 24", shifted from
// the buttons, ← / → and Page Up / Page Down.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { freeRideWorkout } from '@openhammy/domain'
import { MemoryJournalStorage } from '@openhammy/ride/journalStorage'
import { preloadScreens } from '../ui/lazyScreen'
import { RideHost, type RideHostState } from './rideHost'
import { RideLayer } from './RideLayer'
import { useRideState } from './RideProvider'
import { FakeRideEngine, FakeSensors, FakeWakeLock, shortWorkout } from './testRide'

const figures = { weight: null, unit: 'metric' } as const
const bluetooth = { requestDevice: async () => Promise.reject(new Error('not used')) }

function ride(workout = freeRideWorkout, gear: number | null = 12) {
  const sensors = new FakeSensors()
  sensors.connect('trainer', 'Scripted trainer')
  sensors.readings = { power: 180 }
  const engines: FakeRideEngine[] = []
  const host = new RideHost({
    support: { available: true, bluetooth, canReconnectWithoutPicker: true },
    createSensors: () => sensors,
    createEngine: (options) => {
      const engine = new FakeRideEngine(options.workout, options.workout === freeRideWorkout ? null : { watts: 250 })
      engine.inFreeEffort = true
      if (gear !== null) engine.gearState = { gear, count: 24, canShiftDown: gear > 1, canShiftUp: gear < 24 }
      engines.push(engine)
      return engine
    },
    wakeLock: new FakeWakeLock(),
    journalStorage: () => new MemoryJournalStorage(),
    capabilityStorage: { get: async () => undefined, set: async () => undefined, remove: async () => undefined },
    setInterval: () => 1,
    clearInterval: () => undefined,
  })
  host.openPreflight({ workout, planEntryId: undefined, riderId: 'anna', savesHeartRate: () => false })
  host.start(null, figures)
  function Layer() {
    const state: RideHostState = useRideState(host)
    return <RideLayer host={host} state={state} ftp={null} figures={figures} ftpLoading={false} riderName={null} />
  }
  render(<Layer />)
  return { engine: engines[0]!, sensors }
}

const screenOf = () => screen.getByTestId('ride-screen')
const text = (id: string) => within(screenOf()).getByTestId(id).textContent

beforeAll(() => preloadScreens())
beforeEach(() => window.history.replaceState(null, '', '/'))
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('virtual gears on the ride screen', () => {
  it('shows the gear in place of the intensity, with a free ride\'s clock counting up and no profile or step tiles', () => {
    ride()
    expect(text('ride-gear')).toBe('Gear 12 of 24')
    expect(within(screenOf()).queryByTestId('ride-intensity')).toBeNull()
    expect(text('ride-interval')).toBe('Free ride')
    expect(text('ride-clock')).toContain('elapsed')
    expect(within(screenOf()).queryByTestId('ride-target')).toBeNull()
    expect(within(screenOf()).queryByTestId('ride-extend')).toBeNull()
  })

  it('shifts one gear for each press of the buttons', () => {
    const { engine } = ride()
    fireEvent.click(within(screenOf()).getByTestId('ride-gear-up'))
    expect(text('ride-gear')).toBe('Gear 13 of 24')
    fireEvent.click(within(screenOf()).getByTestId('ride-gear-down'))
    fireEvent.click(within(screenOf()).getByTestId('ride-gear-down'))
    expect(text('ride-gear')).toBe('Gear 11 of 24')
    expect(engine.shifts).toStrictEqual([1, -1, -1])
  })

  it('shifts from ← and → and from Page Up and Page Down, once for each key press', () => {
    const { engine } = ride()
    fireEvent.keyDown(screenOf(), { key: 'ArrowRight' })
    fireEvent.keyDown(screenOf(), { key: 'PageDown' })
    fireEvent.keyDown(screenOf(), { key: 'ArrowLeft' })
    fireEvent.keyDown(screenOf(), { key: 'PageUp' })
    fireEvent.keyDown(screenOf(), { key: 'PageUp' })
    expect(engine.shifts).toStrictEqual([1, 1, -1, -1, -1])
    expect(text('ride-gear')).toBe('Gear 11 of 24')
  })

  it('disables the buttons at gear 1 and gear 24, and the keys do nothing there', () => {
    const low = ride(freeRideWorkout, 1)
    expect((within(screenOf()).getByTestId('ride-gear-down') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.keyDown(screenOf(), { key: 'PageUp' })
    expect(low.engine.shifts).toStrictEqual([])
    cleanup()
    ride(freeRideWorkout, 24)
    expect((within(screenOf()).getByTestId('ride-gear-up') as HTMLButtonElement).disabled).toBe(true)
  })

  it('keeps the intensity pair and its keys where the rider has no gears', () => {
    const { engine } = ride(shortWorkout, null)
    expect(within(screenOf()).queryByTestId('ride-gear')).toBeNull()
    fireEvent.keyDown(screenOf(), { key: 'ArrowRight' })
    expect(text('ride-intensity')).toBe('101%')
    expect(engine.shifts).toStrictEqual([])
  })

  it('draws the power read so far in place of the workout profile', () => {
    const { engine } = ride()
    expect(within(screenOf()).queryByTestId('ride-timeline')).toBeNull()
    expect(within(screenOf()).getByTestId('ride-power-line')).toBeTruthy()
    expect(within(screenOf()).getByTestId('ride-power-line').querySelector('path')).toBeNull()
    act(() => {
      engine.powerTrace.push(120, 180, 240)
      engine.changes.send()
    })
    expect(within(screenOf()).getByTestId('ride-power-line').querySelector('path')).not.toBeNull()
  })

  it('tells a rider on a read-only trainer to use the bike\'s own gears, and leaves the keys and intensity alone', () => {
    const { engine } = ride(freeRideWorkout, null)
    act(() => {
      engine.controlsResistance = false
      engine.changes.send()
    })
    fireEvent.keyDown(screenOf(), { key: 'ArrowRight' })
    expect(within(screenOf()).queryByTestId('ride-gear')).toBeNull()
    expect(within(screenOf()).queryByTestId('ride-intensity')).toBeNull()
    expect(screenOf().textContent).toContain('Use your bike\'s own gears.')
    expect(screenOf().textContent).not.toContain('to the target yourself')
    expect(engine.shifts).toStrictEqual([])
    expect(engine.performed).toStrictEqual([])
  })
})
