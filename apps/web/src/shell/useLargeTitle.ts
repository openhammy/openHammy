import { type RefObject, useEffect } from 'react'

/** True once the page's large title has gone under the top bar: the bar then shows the title itself. */
export function titleCollapsed(headingBottom: number | null, barBottom: number, scrollY: number): boolean {
  if (headingBottom === null) return scrollY > 0
  return headingBottom <= barBottom
}

/**
 * Collapses the large title into the top bar as the page scrolls, as a navigation bar does on iOS and a
 * top app bar does in Material 3. Marks the bar `data-collapsed` (the title shows) and `data-scrolled`
 * (the content runs under it, so the bar gets its material). The bar is hidden at regular widths, where
 * this has no visible effect. `key` changes with the screen, so a new screen starts expanded.
 *
 * A pushed screen marks its own title `data-large-title` (a workout's name): the bar then takes that
 * title once it has scrolled under, in place of the section's (`title`).
 */
export function useLargeTitle(bar: RefObject<HTMLElement | null>, key: string, title: string): void {
  useEffect(() => {
    const element = bar.current
    if (element === null) return
    let frame = 0
    const update = (): void => {
      frame = 0
      const own = document.querySelector('.main [data-large-title]')
      const heading = own ?? document.querySelector('.main h1')
      const label = element.querySelector<HTMLElement>('[data-title]')
      const shown = own?.textContent ?? title
      if (label !== null && label.dataset['title'] !== shown) {
        // A new title doesn't fade: the old one would fade out showing the new one's words.
        label.dataset['title'] = shown
        element.setAttribute('data-retitled', '')
        window.requestAnimationFrame(() => element.removeAttribute('data-retitled'))
      }
      const collapsed = titleCollapsed(heading?.getBoundingClientRect().bottom ?? null, element.getBoundingClientRect().bottom, window.scrollY)
      element.toggleAttribute('data-collapsed', collapsed)
      element.toggleAttribute('data-scrolled', window.scrollY > 0)
    }
    const schedule = (): void => {
      if (frame === 0) frame = window.requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      if (frame !== 0) window.cancelAnimationFrame(frame)
    }
  }, [bar, key, title])
}
