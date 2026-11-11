import { type ComponentType, type ReactNode, use } from 'react'

/** A screen that is fetched the first time it is drawn, and can be fetched ahead of that. */
export interface LazyScreen<Props extends object> {
  (props: Props): ReactNode
  /** Starts fetching the screen's code (once); resolves when it is there. A failed fetch is tried again by the next call. */
  preload(): Promise<unknown>
}

const registry = new Set<() => Promise<unknown>>()

/**
 * A screen kept out of the first download. Until its code has arrived it suspends (a `Suspense` above it
 * shows the fallback); once it has, it is drawn at once with no wait, the same as an ordinary import. The app
 * fetches every screen shortly after it starts (`preloadScreens`), so a tap on a tab finds the code already there.
 */
export function lazyScreen<Props extends object>(load: () => Promise<ComponentType<Props>>): LazyScreen<Props> {
  let loaded: ComponentType<Props> | null = null
  let loading: Promise<ComponentType<Props>> | null = null
  // The fetch the drawn screen waits on. It is kept once it fails, so React sees the same settled promise and
  // the boundary shows its message, instead of a fresh fetch started on every render.
  let shown: Promise<ComponentType<Props>> | null = null
  const preload = (): Promise<ComponentType<Props>> => {
    loading ??= load().then(
      (component) => (loaded = component),
      (error: unknown) => {
        loading = null
        throw error
      },
    )
    return loading
  }
  const Screen = (props: Props): ReactNode => {
    const Component = loaded ?? use((shown ??= preload()))
    return <Component {...props} />
  }
  Screen.preload = preload
  registry.add(preload)
  return Screen
}

/** Fetches the code of every lazy screen, one after another, quietly: a failure here only means a screen is fetched when it is first opened. */
export async function preloadScreens(): Promise<void> {
  for (const preload of registry) await preload().catch(() => undefined)
}

/** Starts `preloadScreens` once the first screen is on and the browser has nothing better to do. */
export function preloadScreensWhenIdle(): void {
  const start = (): void => void preloadScreens()
  if ('requestIdleCallback' in window) window.requestIdleCallback(start, { timeout: 4000 })
  else setTimeout(start, 1500)
}
