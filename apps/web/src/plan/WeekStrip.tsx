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
}: {
  week: PlanWeekModel
  /** The day drawn filled: Today's own, or the one the Plan shows. */
  chosen: PlanDay | null
  label: string
  onChoose?: (day: PlanDay) => void
  hrefFor?: (day: PlanDay) => string
}) {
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
          <li key={day.day} className="ph-strip-day" data-kind={bar.kind} data-today={day.isToday ? '' : undefined} data-day={day.day}>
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
