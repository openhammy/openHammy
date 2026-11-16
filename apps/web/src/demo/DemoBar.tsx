import { useEffect, useRef } from 'react'
import { demoRepositoryUrl } from './links'
import './demo.css'

/** Puts the demo back as it was: the sample data is made again on load, and what this browser remembered of the app is cleared. */
export function resetDemo(): void {
  try {
    for (const key of Object.keys(window.localStorage)) if (key.startsWith('openhammy.')) window.localStorage.removeItem(key)
  } catch {
    // Storage blocked: there is nothing of ours to clear.
  }
  window.location.assign(import.meta.env.BASE_URL)
}

const modalOpen = (): boolean => document.querySelector('dialog[open]') !== null

/**
 * Keeps the marker above everything. The ride, its Preflight and Completion are modal dialogs, which sit in the
 * browser's top layer, above any z-index; a popover is promoted into the same layer, and is raised again each time
 * a dialog opens so it is never under one. While a dialog is open the marker shrinks to a badge in the corner, out
 * of the ride's controls (the page under a modal is inert, so the marker's buttons wait until it closes).
 */
function useAboveDialogs(bar: React.RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = bar.current
    if (element === null) return
    const raise = (): void => {
      const over = modalOpen()
      if (over) element.setAttribute('data-over-dialog', '')
      else element.removeAttribute('data-over-dialog')
      if (typeof element.showPopover !== 'function') return
      try {
        if (element.matches(':popover-open')) element.hidePopover()
        element.showPopover()
      } catch {
        // A browser that refuses leaves the marker as an ordinary fixed element.
      }
    }
    raise()
    let was = modalOpen()
    const watcher = new MutationObserver(() => {
      const now = modalOpen()
      if (now === was) return
      was = now
      raise()
    })
    watcher.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] })
    return () => watcher.disconnect()
  }, [bar])
}

/** The small marker that says this is a demo, shown on every screen. */
export function DemoBar({ onReset = resetDemo }: { onReset?: () => void }) {
  const bar = useRef<HTMLElement>(null)
  useAboveDialogs(bar)
  return (
    <aside className="demo-bar" aria-label="Demo" popover="manual" ref={bar}>
      <span className="demo-badge">Demo</span>
      <span className="demo-note">Sample data. Nothing leaves your browser.</span>
      <button type="button" className="demo-action" onClick={onReset}>
        Reset demo
      </button>
      <a className="demo-action" href={demoRepositoryUrl} target="_blank" rel="noreferrer">
        GitHub
      </a>
    </aside>
  )
}
