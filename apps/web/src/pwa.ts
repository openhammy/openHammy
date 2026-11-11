/**
 * Registers the service worker that keeps the app shell available offline. Production builds only: `vite dev` serves no worker.
 * The worker downloads the whole app when it installs, so registering waits until the page has loaded and the browser is
 * idle; otherwise that download would compete with the first screen's own requests.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  const register = (): void => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Without a worker the app still works online; only offline start-up is lost.
    })
  }
  window.addEventListener('load', () => {
    if ('requestIdleCallback' in window) window.requestIdleCallback(register, { timeout: 10_000 })
    else setTimeout(register, 3000)
  })
}
