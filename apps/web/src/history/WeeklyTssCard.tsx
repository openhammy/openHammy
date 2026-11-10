import { useState } from 'react'
import { type LoadWeek, loadSubtitle, weekLabel, weekTotal } from '@openhammy/domain/weeklyLoad'

/** A round upper limit for the chart: 100, 150, 200, 250, 300, 400, 500, 600... */
export function chartTop(value: number): number {
  if (!(value > 0)) return 100
  const steps = [100, 150, 200, 250, 300, 400, 500, 600, 800, 1000]
  return steps.find((step) => value <= step) ?? Math.ceil(value / 500) * 500
}

/**
 * The Weekly TSS card (App/Design/Components/WeeklyTSSChart.swift): the ridden TSS of the last
 * eight weeks as bars, this week highlighted, and a planned week as a dashed outline once plan data
 * exists. A week with rides but no TSS is unknown, drawn as no bar, never as 0.
 */
export function WeeklyTssCard({ weeks }: { weeks: readonly LoadWeek[] }) {
  const [selected, setSelected] = useState<number | null>(null)
  const current = weeks.at(-1)
  const shown = weeks.find((week) => week.start.getTime() === selected) ?? current
  const hasPlan = weeks.some((week) => week.plannedStress !== null)
  const top = chartTop(Math.max(...weeks.map((week) => Math.max(week.knownStress ?? 0, week.plannedStress ?? 0))))
  const total = shown && current ? weekTotal(shown, shown.start.getTime() === current.start.getTime()) : null

  return (
    <section className="card tss-card" aria-labelledby="tss-title">
      <div className="tss-head">
        <div>
          <h2 id="tss-title">Weekly TSS</h2>
          <p className="muted small" data-testid="history-load-subtitle">
            {loadSubtitle(hasPlan, weeks.length)}
          </p>
        </div>
        {total && (
          <div className="tss-total" data-testid="history-week-total">
            <p>
              <b>{total.value ?? '—'}</b> <span>{total.unit}</span>
            </p>
            <p className="muted small">{total.caption}</p>
          </div>
        )}
      </div>
      <div className="tss-plot" data-dense={weeks.length > 12 ? '' : undefined} style={{ ['--weeks' as string]: weeks.length }}>
        <div className="tss-grid" aria-hidden="true">
          {[top, top / 2, 0].map((tick) => (
            <span key={tick} style={{ ['--at' as string]: `${(1 - tick / top) * 100}%` }}>
              <i>{tick}</i>
            </span>
          ))}
        </div>
        <div className="tss-bars" role="group" aria-label="Weekly TSS, oldest week first">
          {weeks.map((week) => {
            const isShown = shown !== undefined && week.start.getTime() === shown.start.getTime()
            const isCurrent = current !== undefined && week.start.getTime() === current.start.getTime()
            const label = `Week of ${weekLabel(week.start)}: ${week.knownStress === null ? 'no TSS' : `${Math.round(week.knownStress)} TSS`}`
            return (
              <button
                key={week.start.getTime()}
                type="button"
                className="tss-col"
                aria-label={label}
                aria-pressed={isShown}
                onClick={() => setSelected(isCurrent || isShown ? null : week.start.getTime())}
              >
                <span className="tss-slot">
                  {week.plannedStress !== null && <span className="tss-plan" style={{ height: `${(week.plannedStress / top) * 100}%` }} />}
                  {week.knownStress !== null && week.knownStress > 0 && (
                    <span className={isShown ? 'tss-bar on' : 'tss-bar'} style={{ height: `${(week.knownStress / top) * 100}%` }}>
                      {isShown && <em>{Math.round(week.knownStress)}</em>}
                    </span>
                  )}
                </span>
                <span className={isCurrent ? 'tss-label current' : 'tss-label'}>{weekLabel(week.start)}</span>
              </button>
            )
          })}
        </div>
      </div>
    </section>
  )
}
