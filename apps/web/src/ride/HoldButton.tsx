import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import styles from './ride.module.css'

/** How long a press has to be held before it acts. */
export const holdSeconds = 1

/** How long what a short tap says ("Hold to skip") stays on the button. */
const hintMilliseconds = 1500

/**
 * A ride control for an irreversible action, such as Skip: it acts only after a press held for
 * `holdSeconds`, filling from the leading edge as it goes. A plain tap says how to use it instead of
 * acting. The keyboard and a screen reader activate it directly (their activation is a click with no
 * pointer), with the hint read out as its description. Ported from the Swift HoldButton.
 */
export function HoldButton({
  title,
  subtitle,
  hint,
  icon,
  disabled = false,
  onHold,
}: {
  title: string
  /** A small line under the title saying how the control works before a tap, such as "hold". */
  subtitle?: string
  /** What a tap shows in place of the title, such as "Hold to skip". */
  hint: string
  icon: ReactNode
  disabled?: boolean
  /** Called once the hold completes, or at once when a keyboard or a screen reader activates it. */
  onHold: () => void
}) {
  const [holding, setHolding] = useState(false)
  const [showsHint, setShowsHint] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const completed = useRef(false)
  const pointer = useRef<number | null>(null)

  useEffect(
    () => () => {
      window.clearTimeout(timer.current)
    },
    [],
  )
  useEffect(() => {
    if (!showsHint) return
    const handle = window.setTimeout(() => setShowsHint(false), hintMilliseconds)
    return () => window.clearTimeout(handle)
  }, [showsHint])

  const begin = (event: PointerEvent<HTMLButtonElement>): void => {
    if (disabled || event.button !== 0 || pointer.current !== null) return
    pointer.current = event.pointerId
    event.currentTarget.setPointerCapture?.(event.pointerId)
    completed.current = false
    setShowsHint(false)
    setHolding(true)
    timer.current = window.setTimeout(() => {
      completed.current = true
      setHolding(false)
      onHold()
    }, holdSeconds * 1000)
  }
  const end = (event: PointerEvent<HTMLButtonElement>): void => {
    if (pointer.current !== event.pointerId) return
    pointer.current = null
    window.clearTimeout(timer.current)
    setHolding(false)
    if (!completed.current && event.type === 'pointerup') setShowsHint(true)
  }
  const activate = (event: KeyboardEvent<HTMLButtonElement> | { detail: number }): void => {
    // A click with no pointer behind it (detail 0) is the keyboard or a screen reader.
    if (disabled || ('detail' in event && event.detail !== 0)) return
    onHold()
  }

  return (
    <button
      type="button"
      className={`${styles.control} ${styles.hold}`}
      data-holding={holding ? '' : undefined}
      disabled={disabled}
      aria-label={title}
      aria-description={hint}
      onPointerDown={begin}
      onPointerUp={end}
      onPointerCancel={end}
      onContextMenu={(event) => event.preventDefault()}
      onClick={activate}
      style={{ ['--hold-seconds' as string]: `${holdSeconds}s` }}
      data-testid="ride-skip"
    >
      <span className={styles.holdFill} aria-hidden="true" />
      <span className={styles.controlLabel}>
        {icon}
        <span>{showsHint ? hint : title}</span>
      </span>
      {subtitle !== undefined && !showsHint && <span className={styles.controlSub}>{subtitle}</span>}
    </button>
  )
}
