import { useEffect, useId, useRef, useState } from 'react'

/**
 * A text field that applies what is typed as soon as it reads, so the chart and summary follow every
 * keystroke, and shows the canonical value again once the field is left. Something that doesn't read
 * is marked and explained, and changes nothing.
 */
export function CommitField<T>({
  label,
  value,
  parse,
  onCommit,
  errorText,
  suffix,
  inputMode = 'numeric',
  className,
  width,
}: {
  label: string
  /** The value as shown when the rider isn't typing. */
  value: string
  parse: (text: string) => T | null
  /** Called for every entry that reads; `session` is the same until the field is left. */
  onCommit: (parsed: T, session: string) => void
  errorText: string
  suffix?: string
  inputMode?: 'numeric' | 'decimal' | 'text'
  className?: string
  width?: number
}) {
  const id = useId()
  const [text, setText] = useState<string | null>(null)
  const sessions = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  // When the value changes some other way (the same target typed in watts), a field not being typed in follows it.
  useEffect(() => {
    if (document.activeElement !== input.current) setText(null)
  }, [value])
  const invalid = text !== null && parse(text) === null
  return (
    <div className={`commit-field${className ? ` ${className}` : ''}`} style={width ? { width } : undefined}>
      <label htmlFor={id}>{label}</label>
      <div className="commit-input">
        <input
          id={id}
          ref={input}
          type="text"
          inputMode={inputMode}
          autoComplete="off"
          spellCheck={false}
          value={text ?? value}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${id}-error` : undefined}
          onFocus={() => {
            sessions.current += 1
          }}
          onChange={(event) => {
            const next = event.target.value
            setText(next)
            const parsed = parse(next)
            if (parsed !== null) onCommit(parsed, `${id}#${sessions.current}`)
          }}
          onBlur={() => setText(null)}
        />
        {suffix !== undefined && <span className="suffix">{suffix}</span>}
      </div>
      {invalid && (
        <p id={`${id}-error`} className="field-error" role="alert">
          {errorText}
        </p>
      )}
    </div>
  )
}
