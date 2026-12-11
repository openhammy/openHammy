import { type DragEvent, type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react'
import { type EditorContent, type Row, type WorkoutDraft, clock, pathKey, roleTitle, targetLine, repeatTimesRange } from '@openhammy/domain'
import { zoneFill } from './ProfileChart'
import { gapAt, liftOffset } from './reorder'

type Change = (change: (draft: WorkoutDraft) => void) => void

const samePath = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((value, i) => value === b[i])

/** A step being moved by a finger on its handle. */
interface Lift {
  readonly pointer: number
  readonly path: readonly number[]
  readonly id: string
  readonly startY: number
}

/**
 * The steps as rows of a grouped list in workout order, as Hammy's editor lists them, each repeat
 * followed by its own steps one level deeper and an end row. Tap or arrow keys select; drag a row by its
 * handle (≡) to move it, with a finger as with a mouse, or hold Alt and press the up or down arrow. The
 * Move buttons in the step details do the same where dragging isn't possible.
 */
export function StepList({
  draft,
  content,
  onChange,
  onSelect,
  onDelete,
  picking = null,
}: {
  draft: WorkoutDraft
  content: EditorContent
  onChange: Change
  onSelect: (path: readonly number[]) => void
  /** Deletes the step or repeat at `path`; a selection it removes goes with it, so no neighbour is selected. */
  onDelete: (path: readonly number[]) => void
  /** Select mode: each step has a check, a press picks it, and nothing is dragged or selected. */
  picking?: { readonly picked: ReadonlySet<string>; readonly onToggle: (path: readonly number[]) => void } | null
}) {
  const rows = draft.identifiedRows
  const [dragging, setDragging] = useState<readonly number[] | null>(null)
  const [dropGap, setDropGap] = useState<number | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const lift = useRef<Lift | null>(null)
  /** The row to give focus once a keyboard move has been drawn. */
  const focusAfter = useRef<string | null>(null)

  useEffect(() => {
    const id = focusAfter.current
    if (id === null) return
    focusAfter.current = null
    list.current?.querySelector<HTMLElement>(`[data-row-id="${id}"] .step-main`)?.focus()
  })

  const stepRows = rows.filter(({ row }) => row.kind === 'step')

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, path: readonly number[], id: string): void => {
    const at = stepRows.findIndex((item) => samePath(item.row.path, path))
    if (picking !== null) return
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      const offset = event.key === 'ArrowUp' ? -1 : 1
      if (event.altKey) {
        // Alt + arrow moves the step; focus follows it.
        focusAfter.current = id
        onChange((copy) => {
          copy.select(path)
          copy.moveRow(path, offset)
        })
        return
      }
      const next = stepRows[at + offset]
      if (next !== undefined) {
        focusAfter.current = next.id
        onSelect(next.row.path)
      }
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      const neighbour = stepRows[at + 1] ?? stepRows[at - 1]
      focusAfter.current = neighbour?.id ?? null
      onDelete(path)
    }
  }

  const finishDrag = (): void => {
    setDragging(null)
    setDropGap(null)
  }

  // ---------- the mouse: the browser's drag and drop, row by row ----------
  const gapFor = (event: DragEvent<HTMLElement>, index: number): number => {
    const box = event.currentTarget.getBoundingClientRect()
    return event.clientY < box.top + box.height / 2 ? index : index + 1
  }

  const onDragOver = (event: DragEvent<HTMLElement>, index: number): void => {
    if (dragging === null) return
    const gap = gapFor(event, index)
    const allowed = draft.destination(dragging, gap) !== null
    if (allowed) event.preventDefault()
    event.dataTransfer.dropEffect = allowed ? 'move' : 'none'
    setDropGap(allowed ? gap : null)
  }

  const onDrop = (event: DragEvent<HTMLElement>, index: number): void => {
    if (dragging === null) return
    event.preventDefault()
    const gap = gapFor(event, index)
    const source = dragging
    finishDrag()
    onChange((copy) => void copy.moveToGap(source, gap))
  }

  // ---------- a finger (or a pen): the handle follows it, and the gap under it is where the step goes ----------
  const rowElements = (): HTMLElement[] => [...(list.current?.querySelectorAll<HTMLElement>(':scope > [data-row-id]') ?? [])]
  const liftedRow = (id: string): HTMLElement | null => list.current?.querySelector<HTMLElement>(`:scope > [data-row-id="${id}"]`) ?? null

  const onHandleDown = (event: PointerEvent<HTMLElement>, path: readonly number[], id: string): void => {
    // The mouse drags the row itself (above); a finger has no drag and drop, so the handle does it.
    if (event.pointerType === 'mouse' || event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    lift.current = { pointer: event.pointerId, path, id, startY: event.clientY }
    setDragging(path)
  }

  const onHandleMove = (event: PointerEvent<HTMLElement>): void => {
    const state = lift.current
    if (state === null || state.pointer !== event.pointerId) return
    // Where each row sits in the list, the lifted one at its own place rather than under the finger.
    const boxes = rowElements().map((element) => {
      const box = element.getBoundingClientRect()
      return { top: box.top - currentOffset(element), height: box.height }
    })
    const row = liftedRow(state.id)
    const listBox = list.current?.getBoundingClientRect()
    if (row !== null && listBox !== undefined) {
      // The row rides under the finger, kept inside the list.
      const box = row.getBoundingClientRect()
      const offset = liftOffset(event.clientY - state.startY, { top: box.top - currentOffset(row), height: box.height }, listBox)
      row.style.transform = `translateY(${offset}px)`
    }
    const gap = gapAt(event.clientY, boxes)
    setDropGap(draft.destination(state.path, gap) !== null ? gap : null)
  }

  const onHandleUp = (event: PointerEvent<HTMLElement>): void => {
    const state = lift.current
    if (state === null || state.pointer !== event.pointerId) return
    lift.current = null
    const row = liftedRow(state.id)
    if (row !== null) row.style.transform = ''
    const gap = event.type === 'pointercancel' ? null : dropGap
    finishDrag()
    if (gap !== null) {
      onChange((copy) => void copy.moveToGap(state.path, gap))
    }
  }

  const renderRow = ({ id, row }: { id: string; row: Row }, index: number) => {
    const step = draft.step(row.path)
    if (step === null) return null
    const outline = content.rows.get(pathKey(row.path))
    const depth = row.path.length - 1
    const common = {
      'data-row-id': id,
      style: { '--depth': depth } as React.CSSProperties,
      onDragOver: (event: DragEvent<HTMLElement>) => onDragOver(event, index),
      onDrop: (event: DragEvent<HTMLElement>) => onDrop(event, index),
    }
    if (row.kind === 'end') {
      const repeated = step.type === 'repeat' ? step : null
      return (
        <li key={id} className="step-row end-row" {...common}>
          <span>End of Repeat ×{repeated?.times}</span>
        </li>
      )
    }
    const isRepeat = step.type === 'repeat'
    const isPicked = picking?.picked.has(id) === true
    const selected = picking === null ? draft.selection !== null && samePath(draft.selection, row.path) : isPicked
    const title = isRepeat ? `Repeat ×${step.times}` : (step.name ?? (outline === undefined ? 'Step' : roleTitle(outline)))
    const aim = isRepeat || outline === undefined ? null : targetLine(outline)
    const detail = aim !== null && outline?.free === true ? `aim ${aim}` : aim
    const zone = outline?.target?.endZone ?? null
    return (
      <li
        key={id}
        className={`step-row${selected ? ' selected' : ''}${isRepeat ? ' repeat-row' : ''}${picking !== null ? ' picking' : ''}${dragging !== null && samePath(dragging, row.path) ? ' dragging' : ''}`}
        draggable={picking === null}
        onDragStart={(event) => {
          event.dataTransfer.setData('text/plain', row.path.join('.'))
          event.dataTransfer.effectAllowed = 'move'
          setDragging(row.path)
        }}
        onDragEnd={finishDrag}
        {...common}
      >
        <button
          type="button"
          className="step-main"
          aria-current={picking === null && selected ? 'true' : undefined}
          aria-pressed={picking === null ? undefined : isPicked}
          disabled={picking !== null && isRepeat}
          aria-keyshortcuts={picking === null ? 'Alt+ArrowUp Alt+ArrowDown Delete' : undefined}
          onClick={() => (picking === null ? onSelect(row.path) : picking.onToggle(row.path))}
          onKeyDown={(event) => onKeyDown(event, row.path, id)}
        >
          {picking !== null && (
            <span className={`pick-mark${isPicked ? ' on' : ''}${isRepeat ? ' none' : ''}`} aria-hidden="true">
              {isPicked && (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12.5l4.5 4.5L19 7" />
                </svg>
              )}
            </span>
          )}
          <span className="bar" style={{ background: isRepeat ? 'var(--label-3)' : zoneFill(zone) }} aria-hidden="true" />
          <span className="step-text">
            <b>{title}</b>
            {detail !== null && <span>{detail}</span>}
          </span>
          <span className="step-time t">{clock(outline?.seconds ?? 0)}</span>
        </button>
        {isRepeat && picking === null && (
          <span className="stepper small" role="group" aria-label={`Repeats of ${title}`}>
            <button
              type="button"
              className="icon-button"
              aria-label="Fewer repeats"
              disabled={step.times <= repeatTimesRange.min}
              onClick={() => onChange((copy) => void copy.setRepeatTimes(row.path, step.times - 1))}
            >
              −
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="More repeats"
              disabled={step.times >= repeatTimesRange.max}
              onClick={() => onChange((copy) => void copy.setRepeatTimes(row.path, step.times + 1))}
            >
              +
            </button>
          </span>
        )}
        {picking === null && (
        <span
          className="drag-handle"
          aria-hidden="true"
          data-testid="drag-handle"
          onPointerDown={(event) => onHandleDown(event, row.path, id)}
          onPointerMove={onHandleMove}
          onPointerUp={onHandleUp}
          onPointerCancel={onHandleUp}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M5 8h14M5 12h14M5 16h14" />
          </svg>
        </span>
        )}
      </li>
    )
  }

  return (
    <ul
      ref={list}
      className="inset-list step-list"
      aria-label="Steps"
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropGap(null)
      }}
    >
      {rows.flatMap((item, index) => [dropGap === index ? <li key={`gap-${index}`} className="drop-line" aria-hidden="true" /> : null, renderRow(item, index)])}
      {dropGap === rows.length && <li key="gap-end" className="drop-line" aria-hidden="true" />}
    </ul>
  )
}

/** How far a row has been moved by its transform already, so its place in the list can be worked out. */
function currentOffset(element: HTMLElement): number {
  const match = /translateY\((-?[\d.]+)px\)/u.exec(element.style.transform)
  return match === null ? 0 : Number(match[1])
}
