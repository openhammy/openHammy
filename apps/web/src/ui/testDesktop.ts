/**
 * Test support: makes jsdom a computer's browser at regular width, which is what `useDesktop` asks for
 * (the web platform, and a window that matches `min-width` queries but not `max-width` ones). Returns
 * what puts jsdom back.
 */
export function asDesktop(): () => void {
  const matchMedia = window.matchMedia
  const platform = document.documentElement.dataset['platform']
  window.matchMedia = ((query: string) => ({
    matches: query.includes('min-width'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia
  document.documentElement.dataset['platform'] = 'web'
  return () => {
    window.matchMedia = matchMedia
    if (platform === undefined) delete document.documentElement.dataset['platform']
    else document.documentElement.dataset['platform'] = platform
  }
}
