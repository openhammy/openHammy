// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RideEvent, RideSample, StoredRide } from '@openhammy/ride/journal'
import { CompletionScreen } from './CompletionScreen'
import type { CompletedRide, RideHost } from './rideHost'
import { shortWorkout } from './testRide'
import { asPhone, asTablet } from '../ui/testDesktop'

const downloads: { bytes: Uint8Array; filename: string }[] = []
vi.mock('../library/download', () => ({
  downloadBytes: (bytes: Uint8Array, filename: string) => downloads.push({ bytes, filename }),
}))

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

/** A 70 s ride of the short workout at 125, 175 and 125 W (FTP 250), by default with a 6 s dropout in the second interval. */
function fullRide(dropout = true): StoredRide {
  const samples: RideSample[] = []
  for (let second = 0; second <= 70; second += 1) {
    const target = second < 20 ? 125 : second < 50 ? 175 : 125
    const droppedOut = dropout && second >= 30 && second < 36
    samples.push(sample(second, droppedOut ? null : target, target))
  }
  return {
    id: '00000000-0000-4000-8000-000000000001',
    startedAt: start,
    ftpWatts: 250,
    context: { workoutId: 'short-spin', workoutName: 'Short Spin', plannedSeconds: 70, source: 'trainer', tolerance: 0.05 },
    samples,
    events: [
      event(0, 'stepEntered', 0),
      event(20, 'stepExited', 0),
      event(20, 'stepEntered', 1),
      ...(dropout ? [event(30, 'dropout'), event(36, 'reconnect')] : []),
      event(50, 'stepExited', 1),
      event(50, 'stepEntered', 2),
      event(70, 'stepExited', 2),
      event(70, 'workoutCompleted'),
    ],
    outcome: 'finalized',
  }
}

function endedEarly(): StoredRide {
  const ride = fullRide()
  return {
    ...ride,
    samples: ride.samples.filter((each) => (each.elapsed ?? 0) <= 25),
    events: [...ride.events.filter((each) => (each.elapsed ?? 0) <= 25 && each.kind !== 'stepExited'), event(25, 'ended')],
  }
}

function mount(ride: StoredRide, unconfirmed: Pick<CompletedRide, 'unconfirmed'> = {}) {
  const host = { dismissCompletion: vi.fn() } as unknown as RideHost
  const completion: CompletedRide = { ride, workout: shortWorkout, ...unconfirmed }
  render(<CompletionScreen host={host} completion={completion} />)
  return host
}

const screenOf = () => screen.getByTestId('completion-screen')
const tile = (id: string) => within(screenOf()).getByTestId(`completion-${id}`).textContent

beforeEach(() => {
  downloads.length = 0
})

afterEach(() => {
  cleanup()
})

describe('Completion', () => {
  it('says a workout ridden to its end is complete, with the workout and where it is kept', () => {
    mount(fullRide())
    expect(screen.getByRole('dialog', { name: 'Ride complete' })).toBe(screenOf())
    expect(screenOf().textContent).toContain('Short Spin')
    expect(screenOf().textContent).toContain('100% of the workout ridden')
    expect(within(screenOf()).getByTestId('completion-saved').textContent).toContain('Saved on this device')
  })

  it('does not say a ride is saved when the browser has not confirmed it', () => {
    mount(fullRide(), { unconfirmed: true })
    const words = within(screenOf()).getByTestId('completion-saved').textContent
    expect(words).toContain('Not confirmed as saved on this device. Keep this page open until the ride is in History.')
  })

  it('says so above the figures on a phone, where it is seen without scrolling', () => {
    const restore = asPhone()
    try {
      mount(fullRide(), { unconfirmed: true })
      const words = within(screenOf()).getAllByTestId('completion-saved')
      expect(words).toHaveLength(1)
      expect(words[0]!.compareDocumentPosition(within(screenOf()).getByTestId('completion-time'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    } finally {
      restore()
    }
  })

  it('shows the figures worked out from what was recorded, and why a figure is missing', () => {
    mount(fullRide(false))
    expect(tile('time')).toContain('1:10')
    expect(tile('avg-power')).toContain('W')
    expect(tile('np')).toMatch(/\d+ W/u)
    expect(tile('if')).toMatch(/0\.\d\d/u)
    expect(tile('tss')).toMatch(/\d/u)
    expect(tile('kcal')).toContain('kcal')
    expect(tile('hr')).toContain('140')
    expect(tile('cadence')).toContain('88')
  })

  it('on a phone says a short ride’s missing figures in one line, never a row of empty tiles', () => {
    const restore = asPhone()
    mount(endedEarly())
    expect(within(screenOf()).queryByTestId('completion-np')).toBeNull()
    expect(within(screenOf()).queryByTestId('completion-tss')).toBeNull()
    expect(within(screenOf()).getByTestId('completion-missing').textContent).toBe('NP, IF and TSS need at least a minute of riding.')
    expect(tile('time')).toContain('0:25')
    cleanup()
    // A ride with a stretch of no power is not rated either: the gap is not filled in.
    mount(fullRide())
    expect(within(screenOf()).queryByTestId('completion-np')).toBeNull()
    expect(within(screenOf()).getByTestId('completion-missing').textContent).toBe('NP, IF, TSS and Work are left out: the power data has gaps.')
    restore()
  })

  it('on an iPad keeps a tile for each figure with its reason, as it was', () => {
    const restore = asTablet()
    mount(endedEarly())
    expect(screenOf().getAttribute('data-phone')).toBeNull()
    expect(within(screenOf()).queryByTestId('completion-missing')).toBeNull()
    expect(tile('np')).toContain('Ride under 1 min')
    expect(tile('tss')).toContain('Ride under 1 min')
    cleanup()
    mount(fullRide())
    expect(tile('np')).toContain('Incomplete power data')
    restore()
  })

  it('says a ride that ended early ended, how far it got, and which interval was partial', () => {
    mount(endedEarly())
    expect(screen.getByRole('dialog', { name: 'Ride ended' })).toBe(screenOf())
    expect(screenOf().textContent).toContain('Ended at 0:25.')
    expect(within(screenOf()).getByTestId('completion-interval-1').textContent).toContain('Partial')
  })

  it('lists each interval’s result with its target, average and time in band', () => {
    mount(fullRide())
    const first = within(screenOf()).getByTestId('completion-interval-0').textContent
    expect(first).toContain('Interval 1')
    expect(first).toContain('0:20')
    expect(first).toContain('125 W')
    expect(first).toContain('In band')
    // The dropout is a stretch of the second interval that is left empty, and the legend says so.
    expect(within(screenOf()).getByRole('img', { name: 'Power against target' })).toBeTruthy()
    expect(screenOf().textContent).toContain('Sensor dropout: 1 time, 0:06 in total')
  })

  it('shows the time in each zone at the FTP stored on the ride', () => {
    mount(fullRide())
    const zones = within(screenOf()).getByTestId('completion-zones')
    // 125 W is 50% of 250 W: Z1; 175 W is 70%: Z2. The 6 s without power are in no zone.
    expect(within(zones).getByTestId('completion-zone-1').textContent).toContain('Z1')
    expect(within(zones).getByTestId('completion-zone-1').textContent).toContain('0:40')
    expect(within(zones).getByTestId('completion-zone-2').textContent).toContain('0:24')
    expect(within(zones).getByTestId('completion-zone-3').textContent).toContain('0%')
    expect(within(zones).getByTestId('completion-zone-7').textContent).toContain('0%')
  })

  it('downloads the ride as a FIT file named for its date and workout', () => {
    mount(fullRide())
    fireEvent.click(within(screenOf()).getByTestId('completion-fit'))
    expect(downloads).toHaveLength(1)
    expect(downloads[0]!.filename).toMatch(/^2026-11-0[89]-Short-Spin\.fit$/u)
    expect(downloads[0]!.bytes.length).toBeGreaterThan(200)
  })

  it('names openHammy and its version as the source of the FIT file', () => {
    mount(fullRide())
    fireEvent.click(within(screenOf()).getByTestId('completion-fit'))
    const bytes = downloads[0]!.bytes
    expect(new TextDecoder().decode(bytes)).toContain('openHammy')
    // The definition of a file_creator message (global 49): reserved, little-endian, 49, one field (0, two bytes, uint16).
    const text = Array.from(bytes).join(',')
    expect(text).toContain('0,0,49,0,1,0,2,132')
  })

  it('has no FIT file to offer for a ride with no samples, and a ride without an FTP has no zones', () => {
    mount({ ...fullRide(), samples: [], events: [], ftpWatts: null })
    expect((within(screenOf()).getByTestId('completion-fit') as HTMLButtonElement).disabled).toBe(true)
    expect(within(screenOf()).getByTestId('completion-zones').textContent).toContain('no FTP')
    expect(screenOf().textContent).toContain('No samples were recorded.')
  })

  it('closes with Done', () => {
    const host = mount(fullRide())
    fireEvent.click(within(screenOf()).getByTestId('completion-done'))
    expect(host.dismissCompletion).toHaveBeenCalledTimes(1)
  })
})
