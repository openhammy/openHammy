import { type DragEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { type EditorContent, type Row, type WorkoutDraft, clock, pathKey, roleTitle, targetLine, repeatTimesRange } from '@openhammy/domain'
import { Icon } from '../ui/Icon'
import { zoneFill } from './ProfileChart'

type Change = (change: (draft: WorkoutDraft) => void) => void

const samePath = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((value, i) => value === b[i])

/**
 * The steps as rows in workout order, each repeat followed by its own steps one level deeper and an
 * end row. Click or arrow keys select; drag a row, or hold Alt and press the up or down arrow, to
 * move it. The Move buttons in the step details do the same where dragging isn't possible.
 */
export function StepList({ draft, content, onChange }: { draft: WorkoutDraft; content: EditorContent; onChange: Change }) {
  const rows = draft.identifiedRows
  const [dragging, setDragging] = useState<readonly number[] | null>(null)
  const [dropGap, setDropGap] = useState<number | null>(null)
  const list = useRef<HTMLUListElement>(null)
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
        onChange((copy) => copy.select(next.row.path))
      }
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      const neighbour = stepRows[at + 1] ?? stepRows[at - 1]
      focusAfter.current = neighbour?.id ?? null
      onChange((copy) => copy.deleteAt(path))
    }
  }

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

  const finishDrag = (): void => {
    setDragging(null)
    setDropGap(null)
  }

  const onDrop = (event: DragEvent<HTMLElement>, index: number): void => {
    if (dragging === null) return
    event.preventDefault()
    const gap = gapFor(event, index)
    const source = dragging
    finishDrag()
    onChange((copy) => void copy.moveToGap(source, gap))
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
    const selected = draft.selection !== null && samePath(draft.selection, row.path)
    const isRepeat = step.type === 'repeat'
    const title = isRepeat ? `Repeat ×${step.times}` : (step.name ?? (outline === undefined ? 'Step' : roleTitle(outline)))
    const detail = isRepeat ? null : outline === undefined ? null : targetLine(outline)
    const zone = outline?.target?.endZone ?? null
    return (
      <li
        key={id}
        className={`step-row${selected ? ' selected' : ''}${isRepeat ? ' repeat-row' : ''}${dragging !== null && samePath(dragging, row.path) ? ' dragging' : ''}`}
        draggable
        onDragStart={(event) => {
          event.dataTransfer.setData('text/plain', row.path.join('.'))
          event.dataTransfer.effectAllowed = 'move'
          setDragging(row.path)
        }}
        onDragEnd={finishDrag}
        {...common}
      >
        <Icon name="grip" size={18} />
        <button
          type="button"
          className="step-main"
          aria-current={selected ? 'true' : undefined}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Delete"
          onClick={() => onChange((copy) => copy.select(row.path))}
          onKeyDown={(event) => onKeyDown(event, row.path, id)}
        >
          <span className="bar" style={{ background: isRepeat ? 'var(--label-3)' : zoneFill(zone) }} aria-hidden="true" />
          <span className="step-text">
            <b>{title}</b>
            {detail !== null && <span>{detail}</span>}
          </span>
          <span className="step-time">{clock(outline?.seconds ?? 0)}</span>
        </button>
        {isRepeat && (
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
      </li>
    )
  }

  return (
    <div className="step-list-wrap">
      <ul ref={list} className="step-list" aria-label="Steps" onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropGap(null) }}>
        {rows.flatMap((item, index) => [
          dropGap === index ? <li key={`gap-${index}`} className="drop-line" aria-hidden="true" /> : null,
          renderRow(item, index),
        ])}
        {dropGap === rows.length && <li key="gap-end" className="drop-line" aria-hidden="true" />}
      </ul>
      <p className="muted hint">Drag a step to move it, or select it and press Alt + ↑ or ↓.</p>
    </div>
  )
}
