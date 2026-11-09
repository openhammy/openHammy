// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ScreenWakeLock, type WakeLockSentinelLike } from './wakeLock'

class Sentinel implements WakeLockSentinelLike {
  released = false
  private readonly listeners: (() => void)[] = []
  async release(): Promise<void> {
    this.released = true
  }
  addEventListener(_type: 'release', listener: () => void): void {
    this.listeners.push(listener)
  }
  /** The browser takes the lock back, as when the page is hidden. */
  revoke(): void {
    this.released = true
    for (const listener of this.listeners) listener()
  }
}

function environment(wakeLock: { request: (type: 'screen') => Promise<WakeLockSentinelLike> } | undefined) {
  return { navigator: { wakeLock }, document }
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

let visibility: DocumentVisibilityState = 'visible'

beforeEach(() => {
  visibility = 'visible'
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
  HTMLMediaElement.prototype.play = vi.fn(async () => undefined)
  HTMLMediaElement.prototype.pause = vi.fn()
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('ScreenWakeLock with the Screen Wake Lock API', () => {
  it('asks for the lock when the ride starts and gives it back when it is let go', async () => {
    const sentinels: Sentinel[] = []
    const request = vi.fn(async () => {
      const sentinel = new Sentinel()
      sentinels.push(sentinel)
      return sentinel
    })
    const lock = new ScreenWakeLock(environment({ request }))
    await lock.acquire()
    expect(request).toHaveBeenCalledWith('screen')
    expect(lock.method).toBe('wake-lock')
    lock.release()
    await settle()
    expect(sentinels[0]?.released).toBe(true)
    expect(lock.method).toBe('none')
    expect(lock.isWanted).toBe(false)
    lock.dispose()
  })

  it('does not ask twice while it holds the lock', async () => {
    const request = vi.fn(async () => new Sentinel())
    const lock = new ScreenWakeLock(environment({ request }))
    await lock.acquire()
    await lock.acquire()
    expect(request).toHaveBeenCalledTimes(1)
    lock.dispose()
  })

  it('asks again when the page is visible again after the browser took the lock back', async () => {
    const sentinels: Sentinel[] = []
    const request = vi.fn(async () => {
      const sentinel = new Sentinel()
      sentinels.push(sentinel)
      return sentinel
    })
    const lock = new ScreenWakeLock(environment({ request }))
    await lock.acquire()
    // The page is hidden and the browser takes the lock.
    visibility = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    sentinels[0]!.revoke()
    expect(lock.method).toBe('none')
    expect(request).toHaveBeenCalledTimes(1)
    // Back in front: asked for again, because the ride still wants it.
    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    await settle()
    expect(request).toHaveBeenCalledTimes(2)
    expect(lock.method).toBe('wake-lock')
    lock.dispose()
  })

  it('does not ask again on return to the page once it is let go (paused or ended)', async () => {
    const request = vi.fn(async () => new Sentinel())
    const lock = new ScreenWakeLock(environment({ request }))
    await lock.acquire()
    lock.release()
    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    await settle()
    expect(request).toHaveBeenCalledTimes(1)
    lock.dispose()
  })

  it('lets a lock go that the browser granted after the ride stopped wanting it', async () => {
    const sentinel = new Sentinel()
    let grant: (value: WakeLockSentinelLike) => void = () => undefined
    const request = vi.fn(() => new Promise<WakeLockSentinelLike>((resolve) => (grant = resolve)))
    const lock = new ScreenWakeLock(environment({ request }))
    const asking = lock.acquire()
    lock.release()
    grant(sentinel)
    await asking
    await settle()
    expect(sentinel.released).toBe(true)
    expect(lock.method).toBe('none')
    lock.dispose()
  })
})

describe('ScreenWakeLock without the API: the muted looping inline video', () => {
  it('plays a muted, looping, inline video on the page while the ride wants the screen on', async () => {
    const lock = new ScreenWakeLock(environment(undefined))
    await lock.acquire()
    const video = document.querySelector('video[data-wake-video]') as HTMLVideoElement
    expect(video).not.toBeNull()
    expect(video.muted).toBe(true)
    expect(video.loop).toBe(true)
    expect(video.hasAttribute('playsinline')).toBe(true)
    expect(video.getAttribute('aria-hidden')).toBe('true')
    expect([...video.querySelectorAll('source')].map((source) => source.getAttribute('type'))).toStrictEqual(['video/webm', 'video/mp4'])
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled()
    expect(lock.method).toBe('video')
    lock.release()
    expect(document.querySelector('video[data-wake-video]')).toBeNull()
    expect(lock.method).toBe('none')
    lock.dispose()
  })

  it('falls back to the video when the browser refuses the lock', async () => {
    const request = vi.fn(async () => {
      throw new DOMException('Not allowed', 'NotAllowedError')
    })
    const lock = new ScreenWakeLock(environment({ request }))
    await lock.acquire()
    expect(lock.method).toBe('video')
    lock.dispose()
  })

  it('plays the video again when the page returns to the front', async () => {
    const lock = new ScreenWakeLock(environment(undefined))
    await lock.acquire()
    const play = HTMLMediaElement.prototype.play as ReturnType<typeof vi.fn>
    play.mockClear()
    document.dispatchEvent(new Event('visibilitychange'))
    await settle()
    expect(play).toHaveBeenCalled()
    lock.dispose()
  })
})
