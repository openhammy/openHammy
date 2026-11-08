import { type KeyboardEvent, useRef } from 'react'
import styles from './SegmentedControl.module.css'

export interface Segment<T extends string> {
  readonly value: T
  readonly label: string
  readonly disabled?: boolean
}

/**
 * A choice of one among a few: iOS's segmented control (a sliding thumb on a track), Material 3's
 * segmented buttons on Android (outlined, a check on the chosen one). A radio group for assistive
 * technology: one stop for Tab, the arrow keys move the choice.
 */
export function SegmentedControl<T extends string>({
  segments,
  value,
  onChange,
  label,
  labelledBy,
  disabled = false,
}: {
  segments: readonly Segment<T>[]
  value: T
  onChange: (value: T) => void
  /** The group's name, or the id of the heading that names it. */
  label?: string
  labelledBy?: string
  disabled?: boolean
}) {
  const group = useRef<HTMLDivElement>(null)
  const index = Math.max(0, segments.findIndex((segment) => segment.value === value))

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    for (let offset = 1; offset <= segments.length; offset += 1) {
      const next = segments[(index + step * offset + segments.length * offset) % segments.length]!
      if (next.disabled === true) continue
      onChange(next.value)
      group.current?.querySelectorAll<HTMLElement>('[role="radio"]')[segments.indexOf(next)]?.focus()
      return
    }
  }

  return (
    <div
      ref={group}
      className={styles.group}
      role="radiogroup"
      aria-label={label}
      aria-labelledby={labelledBy}
      style={{ '--segments': segments.length, '--chosen': index } as React.CSSProperties}
      onKeyDown={onKeyDown}
    >
      <span className={styles.thumb} aria-hidden="true" />
      {segments.map((segment) => {
        const checked = segment.value === value
        return (
          <button
            key={segment.value}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            className={styles.segment}
            disabled={disabled || segment.disabled === true}
            onClick={() => {
              if (!checked) onChange(segment.value)
            }}
          >
            <svg className={styles.check} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7" />
            </svg>
            {segment.label}
          </button>
        )
      })}
    </div>
  )
}
