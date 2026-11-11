// @vitest-environment jsdom
import { Suspense } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ScreenBoundary } from './ScreenBoundary'
import { lazyScreen, preloadScreens } from './lazyScreen'

afterEach(cleanup)

const Hello = ({ name }: { name: string }) => <p>Hello {name}</p>

describe('a lazy screen', () => {
  it('shows nothing while its code is on the way, then the screen, and draws at once from then on', async () => {
    let arrive: (component: typeof Hello) => void = () => undefined
    const load = vi.fn(() => new Promise<typeof Hello>((resolve) => (arrive = resolve)))
    const Screen = lazyScreen(load)
    let view!: ReturnType<typeof render>
    await act(async () => {
      view = render(
        <ScreenBoundary>
          <Screen name="Anna" />
        </ScreenBoundary>,
      )
    })
    expect(screen.queryByText('Hello Anna')).toBeNull()
    expect(load).toHaveBeenCalledTimes(1)
    await act(async () => {
      arrive(Hello)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.getByText('Hello Anna')).toBeTruthy()

    // Opened again, it is drawn in the same render: no second fetch and no empty frame.
    view.unmount()
    render(
      <Suspense fallback={<p>waiting</p>}>
        <Screen name="Sam" />
      </Suspense>,
    )
    expect(screen.getByText('Hello Sam')).toBeTruthy()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('is fetched once however often it is asked for, and ahead of its first use', async () => {
    const load = vi.fn(() => Promise.resolve(Hello))
    const Screen = lazyScreen(load)
    await Promise.all([Screen.preload(), Screen.preload(), preloadScreens()])
    expect(load).toHaveBeenCalledTimes(1)
    render(
      <Suspense fallback={<p>waiting</p>}>
        <Screen name="Alex" />
      </Suspense>,
    )
    expect(screen.getByText('Hello Alex')).toBeTruthy()
  })

  it('says so when the code cannot be fetched, and fetches it again on the next ask', async () => {
    const load = vi.fn<() => Promise<typeof Hello>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(Hello)
    const Screen = lazyScreen(load)
    // The preload that fails on its own (the quiet one at start-up) leaves nothing behind that stops a retry.
    await expect(Screen.preload()).rejects.toThrow('offline')
    await expect(Screen.preload()).resolves.toBe(Hello)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('shows a message with a Reload button when the screen fails to load as it is opened', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const Screen = lazyScreen<{ name: string }>(() => Promise.reject(new Error('offline')))
    await act(async () => {
      render(
        <ScreenBoundary>
          <Screen name="Anna" />
        </ScreenBoundary>,
      )
    })
    expect(screen.getByRole('alert').textContent).toContain('could not be loaded')
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
    quiet.mockRestore()
  })

  it('shows the message, without fetching again and again, when a fetch on the way fails later', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    let fail: (error: Error) => void = () => undefined
    const load = vi.fn(() => new Promise<typeof Hello>((_resolve, reject) => (fail = reject)))
    const Screen = lazyScreen(load)
    await act(async () => {
      render(
        <ScreenBoundary>
          <Screen name="Anna" />
        </ScreenBoundary>,
      )
    })
    expect(screen.queryByRole('alert')).toBeNull()
    await act(async () => {
      fail(new Error('offline'))
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(screen.getByRole('alert').textContent).toContain('could not be loaded')
    expect(load).toHaveBeenCalledTimes(1)
    quiet.mockRestore()
  })
})
