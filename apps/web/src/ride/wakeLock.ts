// Keeps the screen on while a ride runs. The Screen Wake Lock API where the browser has it; where it
// does not (older WebKit, Bluefy builds without it) a muted, looping, inline video that the page keeps
// playing, which keeps the screen on in the same browsers that play it. The lock is wanted from Start
// and let go of on pause and at the end. The browser drops a wake lock when the page is hidden, so it
// is asked for again when the page is visible again, for as long as it is wanted.

/** The parts of a `WakeLockSentinel` that are used. */
export interface WakeLockSentinelLike {
  readonly released: boolean
  release(): Promise<void>
  addEventListener(type: 'release', listener: () => void): void
}

/** The parts of the browser's globals the wake lock reads. */
export interface WakeLockEnvironment {
  readonly navigator: { readonly wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> } | undefined }
  readonly document: Document
}

/** How the screen is being kept on right now. */
export type WakeLockMethod = 'wake-lock' | 'video' | 'none'

/** The files of the fallback video, both a second of black: WebKit plays the MP4, Chromium builds without H.264 the WebM. */
export const wakeVideoSources: readonly { readonly src: string; readonly type: string }[] = [
  { src: '/awake.webm', type: 'video/webm' },
  { src: '/awake.mp4', type: 'video/mp4' },
]

export class ScreenWakeLock {
  private wanted = false
  private sentinel: WakeLockSentinelLike | null = null
  private video: HTMLVideoElement | null = null
  private requesting = false
  private currentMethod: WakeLockMethod = 'none'
  private readonly onVisible = (): void => {
    if (this.environment.document.visibilityState === 'visible' && this.wanted) void this.hold()
  }

  /**
   * `fallbackVideo` is whether a browser without the Wake Lock API gets the looping video instead. The
   * ride wants it; the app's own setting (Keep screen awake) leaves it out, so a page that only reads
   * never plays a video.
   */
  constructor(
    private readonly environment: WakeLockEnvironment = { navigator, document },
    private readonly fallbackVideo = true,
  ) {
    environment.document.addEventListener('visibilitychange', this.onVisible)
  }

  /** What is keeping the screen on now: the Wake Lock API, the video, or nothing (not wanted, or refused). */
  get method(): WakeLockMethod {
    return this.currentMethod
  }

  /** Whether the lock is wanted: set by `acquire`, cleared by `release`. */
  get isWanted(): boolean {
    return this.wanted
  }

  /** The screen should stay on from now until `release`. */
  async acquire(): Promise<void> {
    this.wanted = true
    await this.hold()
  }

  /** The screen may sleep again (the ride paused or ended). */
  release(): void {
    this.wanted = false
    const sentinel = this.sentinel
    this.sentinel = null
    if (sentinel !== null && !sentinel.released) void sentinel.release().catch(() => undefined)
    this.stopVideo()
    this.currentMethod = 'none'
  }

  /** Lets go and stops listening; the object is not used again. */
  dispose(): void {
    this.release()
    this.environment.document.removeEventListener('visibilitychange', this.onVisible)
  }

  private async hold(): Promise<void> {
    if (!this.wanted || this.requesting) return
    if (this.sentinel !== null && !this.sentinel.released) return
    const wakeLock = this.environment.navigator.wakeLock
    if (wakeLock === undefined || typeof wakeLock.request !== 'function') {
      if (this.fallbackVideo) this.startVideo()
      return
    }
    this.requesting = true
    try {
      const sentinel = await wakeLock.request('screen')
      if (!this.wanted) {
        // Released while the browser was answering.
        void sentinel.release().catch(() => undefined)
        return
      }
      this.sentinel = sentinel
      this.currentMethod = 'wake-lock'
      // A lock the browser takes back (the page was hidden) is asked for again when it is visible.
      sentinel.addEventListener('release', () => {
        if (this.sentinel === sentinel) {
          this.sentinel = null
          this.currentMethod = 'none'
        }
      })
    } catch {
      // Refused (low battery, a policy, no gesture): the video keeps the screen on instead.
      if (this.fallbackVideo) this.startVideo()
    } finally {
      this.requesting = false
    }
  }

  private startVideo(): void {
    if (this.video === null) {
      const doc = this.environment.document
      const video = doc.createElement('video')
      video.muted = true
      video.loop = true
      video.setAttribute('muted', '')
      video.setAttribute('playsinline', '')
      video.setAttribute('aria-hidden', 'true')
      video.setAttribute('tabindex', '-1')
      video.setAttribute('data-wake-video', '')
      // Not drawn, but on the page, which is what keeps WebKit playing it.
      video.style.cssText = 'position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0.01;pointer-events:none'
      for (const { src, type } of wakeVideoSources) {
        const source = doc.createElement('source')
        source.src = src
        source.type = type
        video.append(source)
      }
      doc.body.append(video)
      this.video = video
    }
    this.currentMethod = 'video'
    const played = this.video.play() as Promise<void> | undefined
    if (played !== undefined) {
      played.catch(() => {
        // Playing needs the rider's tap; Start was one, and the next tap tries again.
        if (this.currentMethod === 'video' && this.video?.paused === true) this.currentMethod = 'none'
      })
    }
  }

  private stopVideo(): void {
    if (this.video === null) return
    this.video.pause()
    this.video.remove()
    this.video = null
  }
}
