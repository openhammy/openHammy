// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StoredRide } from '@openhammy/ride/journal'
import { RecoverySheet } from './RecoverySheet'
import type { RecoveryOffer, RideHost } from './rideHost'

const start = Date.UTC(2026, 10, 9, 8, 0, 0) / 1000

const ride = (source: 'trainer' | 'simulated' = 'trainer'): StoredRide => ({
  id: '00000000-0000-4000-8000-000000000001',
  startedAt: start,
  ftpWatts: 250,
  context: { workoutId: 'short-spin', workoutName: 'Short Spin', plannedSeconds: 70, source },
  samples: [1, 2, 3].map((second) => ({ t: start + second, power: 180, targetPower: 125, cadence: null, heartRate: null, speed: null, elapsed: second })),
  events: [{ t: start, kind: 'stepEntered', value: 0, elapsed: 0 }],
  outcome: null,
})

function mount(offer: Partial<RecoveryOffer> = {}) {
  const host = { resolveRecovery: vi.fn(async () => undefined), postponeRecovery: vi.fn() } as unknown as RideHost
  render(<RecoverySheet host={host} offer={{ ride: ride(), riderId: 'anna', ownerName: undefined, error: undefined, ...offer }} />)
  return host
}

const sheet = () => screen.getByRole('dialog', { name: 'We saved your last ride' })

afterEach(() => {
  cleanup()
})

describe('the offer of an interrupted ride', () => {
  it('says the workout was interrupted and cannot be resumed, with what was recorded', () => {
    mount()
    expect(within(sheet()).getByTestId('recovery-explanation').textContent).toBe(
      'The session for Short Spin was interrupted. The workout can’t be resumed, but the ride data recorded so far can be saved.',
    )
    expect(sheet().textContent).toContain('Recorded0:03')
    expect(sheet().textContent).toContain('Samples3')
    expect(sheet().textContent).toContain('Events1')
    expect(sheet().textContent).toContain('Saved as a partial ride.')
  })

  it('says a simulated ride recorded no readings, and names the rider when two share the device', () => {
    mount({ ride: ride('simulated'), ownerName: 'Ben' })
    expect(sheet().textContent).toContain('Simulated ride: no power, cadence or heart rate was recorded.')
    expect(sheet().textContent).toContain('Ben')
  })

  it('saves the ride as a partial ride', () => {
    const host = mount()
    fireEvent.click(within(sheet()).getByTestId('recovery-save'))
    expect(host.resolveRecovery).toHaveBeenCalledWith(true)
  })

  it('discards it only after the rider confirms', () => {
    const host = mount()
    fireEvent.click(within(sheet()).getByTestId('recovery-discard'))
    const confirm = screen.getByRole('alertdialog', { name: 'Discard this ride?' })
    expect(confirm.textContent).toContain('It won’t appear in History. The recorded file stays on this device.')
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    expect(host.resolveRecovery).not.toHaveBeenCalled()
    fireEvent.click(within(sheet()).getByTestId('recovery-discard'))
    fireEvent.click(within(screen.getByRole('alertdialog', { name: 'Discard this ride?' })).getByRole('button', { name: 'Discard ride' }))
    expect(host.resolveRecovery).toHaveBeenCalledWith(false)
  })

  it('puts it off with Not now, and shows why a save or discard failed', () => {
    const host = mount({ error: 'The ride could not be saved: disk full' })
    expect(within(sheet()).getByRole('alert').textContent).toBe('The ride could not be saved: disk full')
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Not now' }))
    expect(host.postponeRecovery).toHaveBeenCalledTimes(1)
  })
})
