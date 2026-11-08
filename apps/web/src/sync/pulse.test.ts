// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PULSE_INTERVAL_MS, SyncPulse } from './pulse'

let pulse: SyncPulse
let stop: () => void
let pulses: number
let visibility: DocumentVisibilityState

beforeEach(() => {
  vi.useFakeTimers()
  visibility = 'visible'
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
  pulse = new SyncPulse()
  pulses = 0
  pulse.subscribe(() => (pulses += 1))
  stop = pulse.start(document)
})

afterEach(() => {
  stop()
  vi.useRealTimers()
})

describe('the sync pulse', () => {
  it('pulls every 60 seconds while the page is visible', () => {
    vi.advanceTimersByTime(PULSE_INTERVAL_MS - 1)
    expect(pulses).toBe(0)
    vi.advanceTimersByTime(1)
    expect(pulses).toBe(1)
    vi.advanceTimersByTime(PULSE_INTERVAL_MS * 2)
    expect(pulses).toBe(3)
  })

  it('stays quiet while the page is hidden, and pulls when it is shown again', () => {
    visibility = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(PULSE_INTERVAL_MS * 3)
    expect(pulses).toBe(0)
    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(pulses).toBe(1)
  })

  it('stops listening when stopped or unsubscribed', () => {
    const unsubscribe = pulse.subscribe(() => (pulses += 100))
    unsubscribe()
    stop()
    vi.advanceTimersByTime(PULSE_INTERVAL_MS * 2)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(pulses).toBe(0)
  })
})
