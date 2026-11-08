import { type RefObject, useEffect, useId, useLayoutEffect, useRef } from 'react'
import { currentPlatform } from '../../platform'
import { entryState, withEntry } from '../../router'

// What every sheet, alert, action sheet and menu shares: they stack, and only the one on top answers
// Escape; a `<dialog>` opens with showModal() where the browser has it (the page under it goes inert and
// the dialog sits in the top layer), focus moves in and comes back on close, and Tab stays inside.

interface Overlay {
  readonly id: string
  cancel(): void
}

const overlays: Overlay[] = []

function onKey(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  const top = overlays[overlays.length - 1]
  if (top === undefined) return
  // Only the overlay on top answers; what is under it (the workout editor's own Escape) is left alone.
  event.stopPropagation()
  event.preventDefault()
  top.cancel()
}

/** Puts an overlay on the stack while it is mounted; Escape calls `cancel` of the one on top. */
export function useOverlay(cancel: () => void): string {
  const latest = useRef(cancel)
  latest.current = cancel
  const id = useId()

  useEffect(() => {
    const overlay: Overlay = { id, cancel: () => latest.current() }
    if (overlays.length === 0) window.addEventListener('keydown', onKey, true)
    overlays.push(overlay)
    return () => {
      const at = overlays.indexOf(overlay)
      if (at >= 0) overlays.splice(at, 1)
      if (overlays.length === 0) window.removeEventListener('keydown', onKey, true)
    }
  }, [id])
  return id
}

/** Whether `id` is the overlay on top. */
export function isTopOverlay(id: string): boolean {
  return overlays[overlays.length - 1]?.id === id
}

const focusable = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

/** Where focus goes when a dialog opens: the panel itself, its first field or button, or a given element. */
export type InitialFocus = 'panel' | 'first' | RefObject<HTMLElement | null>

/**
 * Opens `dialog` as a modal while mounted. Escape is the overlay stack's (above); the browser's own
 * close request (Escape, or Android's back gesture, which closes a modal dialog) is turned into `cancel`
 * instead of closing the element behind React's back.
 */
export function useModalDialog(dialog: RefObject<HTMLDialogElement | null>, panel: RefObject<HTMLElement | null>, initialFocus: InitialFocus, cancel: () => void): string {
  const id = useOverlay(cancel)
  const latest = useRef(cancel)
  latest.current = cancel

  useLayoutEffect(() => {
    const element = dialog.current
    if (element === null) return
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!element.open) {
      if (typeof element.showModal === 'function') {
        try {
          element.showModal()
        } catch {
          element.setAttribute('open', '')
        }
      } else {
        element.setAttribute('open', '')
      }
    }
    const target =
      initialFocus === 'panel'
        ? panel.current
        : initialFocus === 'first'
          ? (panel.current?.querySelector<HTMLElement>('input, select, textarea, button:not([data-dismiss])') ?? panel.current)
          : initialFocus.current
    target?.focus()

    const onCancel = (event: Event): void => {
      event.preventDefault()
      // A close request the stack hasn't seen (Android's back gesture): only the dialog on top answers.
      if (isTopOverlay(id)) latest.current()
    }
    const onTab = (event: KeyboardEvent): void => {
      if (event.key !== 'Tab' || panel.current === null) return
      const items = [...panel.current.querySelectorAll<HTMLElement>(focusable)]
      const first = items[0]
      const last = items[items.length - 1]
      if (first === undefined || last === undefined) return
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    element.addEventListener('cancel', onCancel)
    element.addEventListener('keydown', onTab)
    return () => {
      element.removeEventListener('cancel', onCancel)
      element.removeEventListener('keydown', onTab)
      if (element.open && typeof element.close === 'function') element.close()
      before?.focus()
    }
    // Opened once, for one purpose: a new `initialFocus` or `cancel` on a later render must not reopen it.
  }, [])
  return id
}

/**
 * Android's back closes the sheet on top, as in a native app: while the sheet is open its own entry sits
 * on the browser's history, so the system's back gesture takes that entry off (and the sheet closes)
 * instead of leaving the screen. Closing the sheet any other way takes the entry back off. Android only:
 * iOS's home-screen app has no back gesture, and on a computer the browser's Back is about pages.
 */
/** The entries of sheets that have closed, by key, waiting to be taken off: a sheet mounted again at once (React's StrictMode) keeps its entry. */
const leaving = new Map<string, number>()
let flushing: number | undefined

/** Takes off every entry of a closed sheet still on top of the history, one step per entry, in one go. */
function flushLeaving(): void {
  flushing = undefined
  const top = entryState()
  const closed = new Set(leaving.values())
  leaving.clear()
  if (top.sheet === undefined || !closed.has(top.index)) return
  let steps = 0
  while (closed.has(top.index - steps)) steps += 1
  window.history.go(-steps)
}

export function useSheetHistory(id: string, onBack: () => void, enabled: boolean = currentPlatform() === 'android'): void {
  const latest = useRef(onBack)
  latest.current = onBack

  useEffect(() => {
    if (!enabled) return
    const key = `sheet-${id}`
    let index = -1
    const push = (): void => {
      const here = entryState()
      index = here.index + 1
      window.history.pushState(withEntry({ index, sheet: key }, null), '', window.location.pathname + window.location.search)
    }
    const pending = leaving.get(key)
    if (pending !== undefined && entryState().index >= pending) {
      leaving.delete(key)
      index = pending
    } else {
      push()
    }
    const onPop = (): void => {
      if (entryState().index >= index) return
      // The system's back took this sheet's entry off: its entry goes back on at once, under anything the
      // sheet opens in answer (the question about unsaved changes), and comes off again if it closes.
      push()
      latest.current()
    }
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      // Closed by the sheet's own buttons: take its entry off, unless a new screen has replaced it.
      leaving.set(key, index)
      if (flushing === undefined) flushing = window.setTimeout(flushLeaving, 0)
    }
  }, [id, enabled])
}
