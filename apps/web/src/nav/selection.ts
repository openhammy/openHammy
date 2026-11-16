import { useCallback, useEffect, useRef } from 'react'
import { goBack, navigate, useSearch } from '../router'
import { appPathname } from './base'

// The item the inspector shows (shell/Inspector.tsx), or the pane of a wide screen's column and pane (the Plan's
// and History's, ui/SplitView.tsx), is named in the address, as a query parameter of the list it was picked from:
// /library?workout=<id>, /plan?entry=<id>, /history?ride=<id>. So a reload shows the same item, and the browser's
// Back closes it. Opening it adds one step to the browser's history; moving to another item while it is open
// replaces that step, so Back never walks through every row that was looked at.

/** The item a query string names under `key`, or null. */
export function selectionIn(search: string, key: string): string | null {
  const value = new URLSearchParams(search).get(key)
  return value === null || value === '' ? null : value
}

/** `path` (with or without a query) with `key` set to `id`, or without it for null. The rest of the query stays. */
export function withSelection(path: string, key: string, id: string | null): string {
  const [pathname = '/', query = ''] = path.split('?')
  const params = new URLSearchParams(query)
  if (id === null) params.delete(key)
  else params.set(key, id)
  const search = params.toString()
  return search === '' ? pathname : `${pathname}?${search}`
}

const here = (): string => appPathname() + window.location.search

export interface Selection {
  /** The selected item, or null when nothing is (or the screen has no inspector). */
  readonly id: string | null
  /** Selects an item: a step in the browser's history when nothing was selected, a replacement otherwise. */
  readonly select: (id: string) => void
  /** Clears the selection: the browser's own Back when the step behind is this list without it. */
  readonly clear: () => void
}

/** What a list needs to pick its rows for the inspector: the row that is picked, and how to pick one. */
export type RowSelection = Pick<Selection, 'id' | 'select'>

/**
 * The selection a screen keeps in its address under `key`. With `enabled` false (a phone, an iPad: no
 * inspector) nothing is ever selected, whatever the address says.
 */
export function useSelection(key: string, enabled: boolean): Selection {
  const search = useSearch()
  const id = enabled ? selectionIn(search, key) : null
  const select = useCallback(
    (next: string) => {
      const open = selectionIn(window.location.search, key) !== null
      navigate(withSelection(here(), key, next), { replace: open })
    },
    [key],
  )
  const clear = useCallback(() => {
    if (selectionIn(window.location.search, key) === null) return
    goBack(withSelection(here(), key, null))
  }, [key])
  return { id, select, clear }
}

/** The arrow keys that move a selection, and which way each goes. */
export type ArrowKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'

const arrowKeys: readonly string[] = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']

/** Where a key is somebody else's: a field, a menu, a dialog, a control that moves with the arrows itself. */
const ownsArrows = 'input, textarea, select, [contenteditable="true"], [role="menu"], [role="radiogroup"], [role="tablist"], [role="slider"], dialog, .chart-focus'

/** The next item down or up a list, staying at its ends: what the rows of a table do with Up and Down. */
export function stepInList(order: readonly string[], current: string, key: ArrowKey): string | null {
  const step = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0
  if (step === 0) return null
  const at = order.indexOf(current)
  if (at < 0) return order[0] ?? null
  return order[at + step] ?? null
}

/** The element that stands for an item on the page: what takes the keyboard's focus as the selection moves. */
function elementFor(id: string): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>('[data-select-id]')) if (element.dataset['selectId'] === id) return element
  return null
}

/**
 * The arrow keys through a screen's items (its rows, its blocks, its days). With an item selected they
 * move the selection, and the inspector follows; with none, they move the keyboard's focus from one
 * item to the next, and Enter (the item's own click) selects it. Keys typed into a field, a menu, a
 * dialog or a control that uses the arrows itself are left alone.
 *
 * Each item's link or button carries `data-select-id`; `step` says which item a key leads to.
 */
export function useSelectionKeys({
  enabled,
  selected,
  step,
  onSelect,
}: {
  enabled: boolean
  selected: string | null
  /** The item `key` leads to from `current`, or null to stay. */
  step: (current: string, key: ArrowKey) => string | null
  onSelect: (id: string) => void
}): void {
  const latest = useRef({ selected, step, onSelect })
  latest.current = { selected, step, onSelect }
  useEffect(() => {
    if (!enabled) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !arrowKeys.includes(event.key)) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest(ownsArrows) != null) return
      const focused = document.activeElement instanceof HTMLElement ? document.activeElement.closest<HTMLElement>('[data-select-id]') : null
      const current = latest.current.selected ?? focused?.dataset['selectId'] ?? null
      if (current === null) return
      const next = latest.current.step(current, event.key as ArrowKey)
      if (next === null || next === current) return
      event.preventDefault()
      if (latest.current.selected !== null) latest.current.onSelect(next)
      const element = elementFor(next)
      element?.focus()
      element?.scrollIntoView?.({ block: 'nearest' })
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [enabled])
}
