// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PreflightSheet } from './PreflightSheet'
import { type RideHostState, RideHost } from './rideHost'
import { useRideState } from './RideProvider'
import { FakeRideEngine, FakeSensors, FakeWakeLock, shortWorkout } from './testRide'

const ftp = { watts: 250, setOn: new Date() }
const figures = { weight: null, unit: 'metric' } as const
const bluetooth = { requestDevice: async () => Promise.reject(new Error('not used')) }

function setup(options: { supported?: boolean; ftp?: typeof ftp | null; loading?: boolean; riderName?: string | null } = {}) {
  const sensors = new FakeSensors()
  const engines: FakeRideEngine[] = []
  const host = new RideHost({
    support:
      options.supported === false
        ? { available: false, reason: 'unsupportedBrowser', message: 'Safari does not support Web Bluetooth. To ride, open openHammy in Chrome or Edge.' }
        : { available: true, bluetooth, canReconnectWithoutPicker: true },
    createSensors: () => sensors,
    createEngine: (engineOptions) => {
      const engine = new FakeRideEngine(engineOptions.workout, engineOptions.ftp)
      engines.push(engine)
      return engine
    },
    wakeLock: new FakeWakeLock(),
    capabilityStorage: { get: async () => undefined, set: async () => undefined, remove: async () => undefined },
    setInterval: () => 1,
    clearInterval: () => undefined,
  })
  host.openPreflight({ workout: shortWorkout, planEntryId: undefined, riderId: 'anna', savesHeartRate: () => false })
  function Layer() {
    const state: RideHostState = useRideState(host)
    return state.preflight === null ? <p>closed</p> : <PreflightSheet host={host} state={state} request={state.preflight} ftp={options.ftp === undefined ? ftp : options.ftp} figures={figures} ftpLoading={options.loading ?? false} riderName={options.riderName ?? null} />
  }
  render(<Layer />)
  return { host, sensors, engines }
}

const sheet = () => screen.getByRole('dialog', { name: 'Ready to ride?' })
const verdict = () => within(sheet()).getByTestId('preflight-verdict').textContent

beforeEach(() => {
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  cleanup()
})

describe('Preflight', () => {
  it('names the workout and its length, and says what blocks the start when nothing is paired', () => {
    setup()
    expect(within(sheet()).getByText('Short Spin · 1:10')).toBeTruthy()
    expect(verdict()).toBe('Can’t start yet1 issue needs fixing first.')
    const rows = within(sheet()).getByRole('list', { name: 'Checks' })
    expect(within(rows).getByTestId('preflight-trainer').textContent).toContain('Trainer not connected')
    expect(within(rows).getByTestId('preflight-ftp').textContent).toContain('FTP 250 W')
    expect(within(rows).getByTestId('preflight-ftp').textContent).toContain('Set today · targets scale from this')
    expect(within(rows).getByTestId('preflight-heart-rate').textContent).toContain('Not connected. Optional.')
    expect(within(rows).getByTestId('preflight-cadence').textContent).toContain('Bail-out will use power thresholds instead.')
    expect((within(sheet()).getByRole('button', { name: 'Start Workout' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('pairs a trainer from the button (the chooser needs a tap) and starts once nothing blocks', async () => {
    const { host, sensors, engines } = setup()
    await act(async () => {
      fireEvent.click(within(sheet()).getByRole('button', { name: 'Pair trainer' }))
    })
    expect(sensors.paired).toStrictEqual(['trainer'])
    expect(within(sheet()).getByTestId('preflight-trainer').textContent).toContain('Scripted trainer connected · ERG ready')
    // The cadence note is worth knowing, never blocking.
    expect(verdict()).toBe('Ready, with 1 noteNothing is blocking. You can start.')
    const start = within(sheet()).getByRole('button', { name: 'Start Workout' }) as HTMLButtonElement
    expect(start.disabled).toBe(false)
    fireEvent.click(start)
    expect(engines).toHaveLength(1)
    expect(engines[0]!.ftp).toStrictEqual({ watts: 250 })
    expect(host.getState().ride).not.toBeNull()
  })

  it('shows the heart rate strap’s reading, and a cadence sensor that is paired but silent', async () => {
    const { sensors } = setup()
    await act(async () => {
      sensors.connect('heartRate', 'Polar H10')
      sensors.readings = { heartRate: 72 }
      sensors.names['cadence'] = 'Wahoo RPM'
    })
    expect(within(sheet()).getByTestId('preflight-heart-rate').textContent).toContain('Polar H10 · 72 bpm')
    expect(within(sheet()).getByTestId('preflight-cadence').textContent).toContain('Wahoo RPM not connected. Bail-out will use power thresholds instead.')
    expect(within(sheet()).getByRole('button', { name: 'Connect cadence sensor' })).toBeTruthy()
  })

  it('tells a trainer that can only be read from one that holds ERG', async () => {
    const { sensors } = setup()
    await act(async () => {
      sensors.connect('trainer', 'Power meter')
      sensors.capabilities = {}
    })
    expect(within(sheet()).getByTestId('preflight-trainer').textContent).toContain('Power meter connected · read-only. You set the resistance; targets are shown only.')
    expect(verdict()).toContain('Ready, with')
  })

  it('connects a paired trainer again from its Connect button', async () => {
    const { sensors } = setup()
    await act(async () => {
      sensors.names['trainer'] = 'Scripted trainer'
    })
    expect(within(sheet()).getByTestId('preflight-trainer').textContent).toContain('Scripted trainer · Disconnected')
    await act(async () => {
      fireEvent.click(within(sheet()).getByRole('button', { name: 'Connect trainer' }))
    })
    expect(sensors.reconnects.length).toBeGreaterThan(0)
  })

  it('blocks the start without an FTP and sends the rider to Profile to enter it', async () => {
    const { host, sensors } = setup({ ftp: null })
    await act(async () => {
      sensors.connect('trainer', 'Scripted trainer')
    })
    expect(verdict()).toBe('Can’t start yet1 issue needs fixing first.')
    expect((within(sheet()).getByRole('button', { name: 'Start Workout' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Enter FTP' }))
    expect(host.getState().preflight).toBeNull()
    expect(window.location.pathname).toBe('/profile')
  })

  it('waits for the rider’s profile before it says an FTP is missing', async () => {
    const { sensors } = setup({ loading: true })
    await act(async () => {
      sensors.connect('trainer', 'Scripted trainer')
    })
    expect((within(sheet()).getByRole('button', { name: 'Start Workout' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('says why a browser without Web Bluetooth cannot ride, and offers no pairing', () => {
    const { sensors } = setup({ supported: false })
    const message = within(sheet()).getByTestId('preflight-unsupported')
    expect(message.textContent).toContain('Riding isn’t available in this browser')
    expect(message.textContent).toContain('Safari does not support Web Bluetooth')
    expect((within(sheet()).getByRole('button', { name: 'Pair trainer' }) as HTMLButtonElement).disabled).toBe(true)
    expect((within(sheet()).getByRole('button', { name: 'Start Workout' }) as HTMLButtonElement).disabled).toBe(true)
    expect(sensors.paired).toStrictEqual([])
  })

  it('says what Bluetooth is doing when it is off, and why a pairing was refused', async () => {
    const { sensors } = setup()
    await act(async () => {
      sensors.bluetoothProblem = 'Bluetooth is off. Turn it on to ride.'
      sensors.pairAnswer = { kind: 'blocked', message: 'blocked for this site' }
    })
    await act(async () => {
      fireEvent.click(within(sheet()).getByRole('button', { name: 'Pair trainer' }))
    })
    expect(within(sheet()).getByText('Bluetooth is off. Turn it on to ride.')).toBeTruthy()
    expect(within(sheet()).getByRole('alert').textContent).toBe('The browser did not allow Bluetooth: blocked for this site')
  })

  it('names the rider when two share the device', () => {
    setup({ riderName: 'Anna' })
    expect(within(sheet()).getByText(/Riding as Anna\./u)).toBeTruthy()
  })

  it('closes with its ×', () => {
    const { host } = setup()
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Close' }))
    expect(host.getState().preflight).toBeNull()
  })
})
