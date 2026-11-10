import { clock, zoneName } from '@openhammy/domain'
import { zoneFill } from './ProfileChart'

/**
 * The planned time in each zone a workout visits, Z1 first: the zone, a bar as long as its share of the
 * workout, and the time. `seconds` is `plannedZoneSeconds`: seven figures, Z1 first.
 */
export function ZoneTimes({ seconds }: { seconds: readonly number[] }) {
  const total = seconds.reduce((sum, value) => sum + value, 0)
  if (total <= 0) return null
  return (
    <section className="zone-times" aria-labelledby="zone-times-title">
      <h4 id="zone-times-title" className="eyebrow">
        Time in zone
      </h4>
      <ul>
        {seconds.map((value, index) =>
          Math.round(value) <= 0 ? null : (
            <li key={index} data-zone={index + 1}>
              <span className="zone-times-name">
                <i style={{ background: zoneFill(index + 1) }} aria-hidden="true" />
                Z{index + 1} {zoneName(index + 1)}
              </span>
              <span className="zone-times-bar" aria-hidden="true">
                <i style={{ width: `${(value / total) * 100}%`, background: zoneFill(index + 1) }} />
              </span>
              <span className="zone-times-value t">{clock(Math.round(value))}</span>
            </li>
          ),
        )}
      </ul>
    </section>
  )
}
