// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ownsSwipeBack, useEdgeSwipe } from './useEdgeSwipe'

function Screen({ enabled, onBack }: { enabled: boolean; onBack: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEdgeSwipe(ref, enabled, onBack)
  return <div ref={ref} data-testid="screen" />
}

const at = (x: number, y = 300) => ({ touches: [{ clientX: x, clientY: y }] })

function swipe(element: HTMLElement, points: readonly (readonly [number, number])[], end: 'touchEnd' | 'touchCancel' = 'touchEnd'): void {
  const [first, ...rest] = points
  fireEvent.touchStart(element, at(first![0], first![1]))
  for (const [x, y] of rest) fireEvent.touchMove(element, at(x, y))
  fireEvent[end](element, { touches: [] })
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the swipe back', () => {
  it('drags the screen from the left edge and goes back past a third of the width', () => {
    const onBack = vi.fn()
    render(<Screen enabled onBack={onBack} />)
    const element = screen.getByTestId('screen')
    fireEvent.touchStart(element, at(6))
    fireEvent.touchMove(element, at(60))
    expect(element.style.transform).toBe('translateX(54px)')
    expect(element.hasAttribute('data-swiping')).toBe(true)
    fireEvent.touchMove(element, at(500))
    fireEvent.touchEnd(element, { touches: [] })
    expect(onBack).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(250))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('springs back when let go early', () => {
    const onBack = vi.fn()
    render(<Screen enabled onBack={onBack} />)
    const element = screen.getByTestId('screen')
    swipe(element, [
      [6, 300],
      [40, 300],
      [90, 300],
    ])
    act(() => vi.advanceTimersByTime(500))
    expect(onBack).not.toHaveBeenCalled()
    expect(element.style.transform).toBe('')
  })

  it('ignores a finger that starts away from the edge, a vertical scroll, and a cancelled touch', () => {
    const onBack = vi.fn()
    render(<Screen enabled onBack={onBack} />)
    const element = screen.getByTestId('screen')
    swipe(element, [
      [120, 300],
      [700, 300],
    ])
    swipe(element, [
      [6, 300],
      [12, 360],
      [700, 360],
    ])
    swipe(
      element,
      [
        [6, 300],
        [700, 300],
      ],
      'touchCancel',
    )
    act(() => vi.advanceTimersByTime(500))
    expect(onBack).not.toHaveBeenCalled()
  })

  it('does nothing while it is off', () => {
    const onBack = vi.fn()
    render(<Screen enabled={false} onBack={onBack} />)
    const element = screen.getByTestId('screen')
    swipe(element, [
      [6, 300],
      [700, 300],
    ])
    act(() => vi.advanceTimersByTime(500))
    expect(onBack).not.toHaveBeenCalled()
    expect(element.style.transform).toBe('')
  })
})

describe('ownsSwipeBack', () => {
  const windowWith = (standalone: boolean | undefined, displayStandalone: boolean) =>
    ({ navigator: { standalone }, matchMedia: (query: string) => ({ matches: displayStandalone && query.includes('standalone') }) }) as unknown as Window

  it('is true in the home-screen app, which has no back gesture of its own', () => {
    expect(ownsSwipeBack(windowWith(true, false))).toBe(true)
    expect(ownsSwipeBack(windowWith(undefined, true))).toBe(true)
  })

  it('is false in a Safari tab, where the system swipes back', () => {
    expect(ownsSwipeBack(windowWith(false, false))).toBe(false)
  })
})
