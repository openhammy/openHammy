/** Registers the service worker that keeps the app shell available offline. Production builds only: `vite dev` serves no worker. */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Without a worker the app still works online; only offline start-up is lost.
    })
  })
}
