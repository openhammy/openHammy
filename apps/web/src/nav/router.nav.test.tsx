// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { goBack, navigate, previousEntry, replaceAddress, usePathname, withEntry } from '../router'

/** The document as a browser without View Transitions has it, so a test can add a stand-in. */
type ViewTransitionDocument = { startViewTransition?: (update: () => void) => { finished: Promise<void> } }

let scrollY = 0
const originalScrollTo = window.scrollTo

beforeEach(() => {
  window.history.replaceState(null, '', '/library')
  scrollY = 0
  Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY })
  window.scrollTo = vi.fn((_x: number, y: number) => {
    scrollY = y
  }) as unknown as typeof window.scrollTo
})

afterEach(() => {
  cleanup()
  delete (document as unknown as ViewTransitionDocument).startViewTransition
  delete document.documentElement.dataset['navDirection']
  window.scrollTo = originalScrollTo
})

/** Records the direction of each slide, drawing it at once. */
function recordSlides(): string[] {
  const slides: string[] = []
  ;(document as unknown as ViewTransitionDocument).startViewTransition = (update) => {
    slides.push(document.documentElement.dataset['navDirection'] ?? '?')
    update()
    return { finished: Promise.resolve() }
  }
  return slides
}

describe('moving between screens', () => {
  it('adds an entry for a deeper screen, and Back is the browser’s own Back to it', async () => {
    const { result } = renderHook(() => usePathname())
    const entries = window.history.length
    act(() => navigate('/library/workout/w1'))
    expect(result.current).toBe('/library/workout/w1')
    expect(window.history.length).toBe(entries + 1)
    expect(previousEntry()).toBe('/library')

    act(() => goBack('/library'))
    await waitFor(() => expect(result.current).toBe('/library'))
    // Back added nothing: Forward would go to the workout again, as in a native app's stack.
    expect(window.history.length).toBe(entries + 1)
  })

  it('replaces the address when the app was opened on the pushed screen, so Back doesn’t leave it', () => {
    window.history.replaceState(null, '', '/history/r1')
    const { result } = renderHook(() => usePathname())
    const entries = window.history.length
    act(() => goBack('/history'))
    expect(result.current).toBe('/history')
    expect(window.history.length).toBe(entries)
  })

  it('replaces the entry an open sheet added instead of building on it', () => {
    renderHook(() => usePathname())
    window.history.pushState(withEntry({ index: 1, sheet: 'sheet-1' }, null), '', '/library')
    const entries = window.history.length
    act(() => navigate('/plan'))
    expect(window.location.pathname).toBe('/plan')
    expect(window.history.length).toBe(entries)
  })

  it('keeps the Plan’s week in the address without adding entries', () => {
    window.history.replaceState(null, '', '/plan')
    renderHook(() => usePathname())
    const entries = window.history.length
    act(() => replaceAddress('/plan?day=2026-10-12'))
    expect(window.location.search).toBe('?day=2026-10-12')
    expect(window.history.length).toBe(entries)
  })
})

describe('slides', () => {
  it('slide a push in and a pop out, and swap sections at once', async () => {
    const slides = recordSlides()
    const { result } = renderHook(() => usePathname())
    act(() => navigate('/library/workout/w1'))
    act(() => navigate('/plan'))
    act(() => navigate('/plan/workout/e1'))
    act(() => goBack('/plan'))
    await waitFor(() => expect(result.current).toBe('/plan'))
    expect(slides).toEqual(['push', 'push', 'pop'])
  })

  it('are left out when the system asks for less motion, or the move was drawn by a swipe', async () => {
    const slides = recordSlides()
    const matchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query })) as unknown as typeof window.matchMedia
    try {
      const { result } = renderHook(() => usePathname())
      act(() => navigate('/library/workout/w1'))
      expect(result.current).toBe('/library/workout/w1')
    } finally {
      window.matchMedia = matchMedia
    }
    const { result } = renderHook(() => usePathname())
    act(() => goBack('/library', { animate: false }))
    await waitFor(() => expect(result.current).toBe('/library'))
    expect(slides).toEqual([])
  })
})

describe('scroll position', () => {
  it('starts a pushed screen at its top and brings a screen back where it was left', async () => {
    const { result } = renderHook(() => usePathname())
    scrollY = 600
    act(() => navigate('/library/workout/w1'))
    expect(scrollY).toBe(0)
    scrollY = 80
    act(() => goBack('/library'))
    await waitFor(() => expect(result.current).toBe('/library'))
    expect(scrollY).toBe(600)
  })

  it('is kept for each section', () => {
    renderHook(() => usePathname())
    scrollY = 420
    act(() => navigate('/plan'))
    expect(scrollY).toBe(0)
    scrollY = 900
    act(() => navigate('/library'))
    expect(scrollY).toBe(420)
    act(() => navigate('/plan'))
    expect(scrollY).toBe(900)
  })

  it('is held for a section whose content loads in after it is shown, until the person scrolls', () => {
    // As a browser does: a scroll stops at the bottom of what is on the page so far.
    let tallest = 2000
    window.scrollTo = vi.fn((_x: number, y: number) => {
      scrollY = Math.min(y, tallest)
    }) as unknown as typeof window.scrollTo
    const frames = new Map<number, FrameRequestCallback>()
    let lastFrame = 0
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.set(++lastFrame, callback) && lastFrame)
    vi.stubGlobal('cancelAnimationFrame', (frame: number) => frames.delete(frame))
    const nextFrame = (): void => {
      const due = [...frames.values()]
      frames.clear()
      for (const callback of due) callback(performance.now())
    }
    try {
      renderHook(() => usePathname())
      scrollY = 900
      act(() => navigate('/history'))
      expect(scrollY).toBe(0)
      // Library comes back while it still shows its loading state, then grows twice as its list arrives.
      tallest = 300
      act(() => navigate('/library'))
      expect(scrollY).toBe(300)
      nextFrame()
      tallest = 600
      nextFrame()
      expect(scrollY).toBe(600)
      tallest = 3000
      nextFrame()
      expect(scrollY).toBe(900)

      // Once the person scrolls, the screen is theirs.
      window.dispatchEvent(new Event('wheel'))
      scrollY = 1500
      nextFrame()
      expect(scrollY).toBe(1500)
      expect(frames.size).toBe(0)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('is left alone moving along the same level of a section', () => {
    renderHook(() => usePathname())
    scrollY = 300
    act(() => navigate('/library/mine'))
    expect(scrollY).toBe(300)
  })
})
