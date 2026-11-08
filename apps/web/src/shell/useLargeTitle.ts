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
 * this has no visible effect. `key` changes with the page, so a new page starts expanded.
 */
export function useLargeTitle(bar: RefObject<HTMLElement | null>, key: string): void {
  useEffect(() => {
    const element = bar.current
    if (element === null) return
    let frame = 0
    const update = (): void => {
      frame = 0
      const heading = document.querySelector('.main h1')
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
  }, [bar, key])
}
