import { useState } from 'react'
import { type PlanDay, type PlanWeekModel, dayBars, dayDate } from '@openhammy/domain'
import { followInApp } from '../history/links'
import { navigate } from '../router'

const initials = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const

/**
 * The seven days of a week as a strip, Monday first: the weekday's initial, the date and a dot under it for
 * what the day holds (a ride done, a workout planned, one missed; nothing on a rest day). On Today its days
 * are links to the Plan on that day; on the Plan they are buttons that choose the day shown underneath.
 */
export function WeekStrip({
  week,
  chosen,
  label,
  onChoose,
  hrefFor,
  onDropEntry,
}: {
  week: PlanWeekModel
  /** The day drawn filled: Today's own, or the one the Plan shows. */
  chosen: PlanDay | null
  label: string
  onChoose?: (day: PlanDay) => void
  hrefFor?: (day: PlanDay) => string
  /** On a wide screen a workout can be dragged onto a day: it moves there (or swaps with the day's, as in the week list). */
  onDropEntry?: ((entryId: string, day: PlanDay) => void) | undefined
}) {
  const [dropDay, setDropDay] = useState<PlanDay | null>(null)
  const bars = dayBars(week)
  return (
    <ul className="ph-strip" aria-label={label}>
      {week.days.map((day, index) => {
        const bar = bars[index]!
        const on = day.day === chosen
        const content = (
          <>
            <span className="ph-strip-weekday" aria-hidden="true">
              {initials[index]}
            </span>
            <b className="ph-strip-date" aria-hidden="true">
              {dayDate(day.day).getDate()}
            </b>
            <i className="ph-strip-dot" aria-hidden="true" />
          </>
        )
        const spoken = `${bar.label}${day.isToday ? ', today' : ''}`
        return (
          <li
            key={day.day}
            className="ph-strip-day"
            data-kind={bar.kind}
            data-today={day.isToday ? '' : undefined}
            data-day={day.day}
            data-drop={dropDay === day.day ? '' : undefined}
            onDragOver={
              onDropEntry === undefined
                ? undefined
                : (event) => {
                    event.preventDefault()
                    event.dataTransfer.dropEffect = 'move'
                    if (dropDay !== day.day) setDropDay(day.day)
                  }
            }
            onDragLeave={
              onDropEntry === undefined
                ? undefined
                : (event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null) && dropDay === day.day) setDropDay(null)
                  }
            }
            onDrop={
              onDropEntry === undefined
                ? undefined
                : (event) => {
                    event.preventDefault()
                    setDropDay(null)
                    const id = event.dataTransfer.getData('text/plain')
                    if (id !== '') onDropEntry(id, day.day)
                  }
            }
          >
            {hrefFor !== undefined ? (
              <a href={hrefFor(day.day)} className="ph-strip-button" aria-current={on ? 'date' : undefined} aria-label={spoken} onClick={(event) => followInApp(event, hrefFor(day.day), navigate)}>
                {content}
              </a>
            ) : (
              <button type="button" className="ph-strip-button" aria-pressed={on} aria-label={spoken} onClick={() => onChoose?.(day.day)}>
                {content}
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
