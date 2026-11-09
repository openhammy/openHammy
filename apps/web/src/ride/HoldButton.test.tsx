// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HoldButton } from './HoldButton'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const skip = (onHold: () => void, disabled = false) =>
  render(<HoldButton title="Skip" subtitle="hold" hint="Hold to skip" icon={null} disabled={disabled} onHold={onHold} />)

const press = (button: HTMLElement) => fireEvent.pointerDown(button, { pointerId: 1, button: 0 })
const release = (button: HTMLElement) => fireEvent.pointerUp(button, { pointerId: 1, button: 0 })

describe('HoldButton (Skip)', () => {
  it('acts only after the press has been held for a second', () => {
    const onHold = vi.fn()
    skip(onHold)
    const button = screen.getByRole('button', { name: 'Skip' })
    press(button)
    act(() => vi.advanceTimersByTime(900))
    expect(onHold).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(150))
    expect(onHold).toHaveBeenCalledTimes(1)
    release(button)
    expect(onHold).toHaveBeenCalledTimes(1)
  })

  it('says how to use it after a short tap, and does not act', () => {
    const onHold = vi.fn()
    skip(onHold)
    const button = screen.getByRole('button', { name: 'Skip' })
    press(button)
    act(() => vi.advanceTimersByTime(200))
    release(button)
    expect(onHold).not.toHaveBeenCalled()
    expect(button.textContent).toContain('Hold to skip')
    // The hint goes away by itself.
    act(() => vi.advanceTimersByTime(1600))
    expect(button.textContent).toContain('Skip')
    expect(button.textContent).not.toContain('Hold to skip')
  })

  it('is cancelled by a press that is let go early, and starts over on the next press', () => {
    const onHold = vi.fn()
    skip(onHold)
    const button = screen.getByRole('button', { name: 'Skip' })
    press(button)
    act(() => vi.advanceTimersByTime(600))
    release(button)
    press(button)
    act(() => vi.advanceTimersByTime(600))
    expect(onHold).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(500))
    expect(onHold).toHaveBeenCalledTimes(1)
  })

  it('is activated directly by the keyboard or a screen reader (a click with no pointer), with the hint as its description', () => {
    const onHold = vi.fn()
    skip(onHold)
    const button = screen.getByRole('button', { name: 'Skip' })
    expect(button.getAttribute('aria-description')).toBe('Hold to skip')
    fireEvent.click(button, { detail: 0 })
    expect(onHold).toHaveBeenCalledTimes(1)
    // A mouse or touch click is not an activation: it is the end of a tap.
    fireEvent.click(button, { detail: 1 })
    expect(onHold).toHaveBeenCalledTimes(1)
  })

  it('does nothing while disabled', () => {
    const onHold = vi.fn()
    skip(onHold, true)
    const button = screen.getByRole('button', { name: 'Skip' })
    press(button)
    act(() => vi.advanceTimersByTime(2000))
    fireEvent.click(button, { detail: 0 })
    expect(onHold).not.toHaveBeenCalled()
  })
})
