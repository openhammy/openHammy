import { type FormEvent, useState } from 'react'
import {
  type FtpEntry,
  currentFtp,
  dateOf,
  ftpChange,
  ftpChartEntries,
  ftpHistory,
  cogganUpperPercents,
  isSavableFtp,
  timestampOf,
  zoneCount,
  zoneName,
  zonePercentText,
  zoneRowTitle,
  zoneRowWatts,
  zonesHeader,
} from '@openhammy/domain'
import { useWidth } from '../history/RideChart'
import { FtpTestCard } from '../ride/FtpTestCard'
import { rowTint } from '../ui/colors'
import { TileIcon } from '../ui/TileIcon'
import { usePhone } from '../ui/useMediaQuery'
import { Footnote, Status } from './parts'
import { useProfileState, useProfileStore } from './profile-context'
import { usePendingSuggestions } from './usePendingSuggestions'

const day = (timestamp: string): string =>
  dateOf(timestamp).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

/** How far FTP has moved: every manual entry on a stepped line, oldest first. */
export function FtpChart({ entries }: { entries: readonly FtpEntry[] }) {
  // On a phone the chart is drawn at the width it has, so its labels keep their size (a 600-wide drawing shrunk to fit makes them 6 px).
  const phone = usePhone()
  const [ref, measured] = useWidth()
  const width = phone ? measured : 600
  const height = 140
  const pad = { left: 44, right: 14, top: 14, bottom: 26 }
  const first = entries[0]
  const last = entries[entries.length - 1]
  if (first === undefined || last === undefined) return null
  const times = entries.map((entry) => dateOf(entry.date).getTime())
  const start = Math.min(...times)
  const end = Math.max(Math.max(...times), start + 1)
  const watts = entries.map((entry) => entry.watts)
  const low = Math.min(...watts) - 10
  const high = Math.max(...watts) + 10
  const x = (time: number): number => pad.left + ((time - start) / (end - start)) * (width - pad.left - pad.right)
  const y = (value: number): number => pad.top + (1 - (value - low) / (high - low)) * (height - pad.top - pad.bottom)
  const points = entries.map((entry, index) => ({ x: x(times[index] ?? start), y: y(entry.watts), entry }))
  const path = points
    .map((point, index) => (index === 0 ? `M${point.x},${point.y}` : `H${point.x}V${point.y}`))
    .join('')
  return (
    <div ref={ref} className="ftp-chart-box">
      <svg
        className="ftp-chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`FTP history: ${entries.map((entry) => `${entry.watts} W on ${day(entry.date)}`).join(', ')}`}
      >
        {[low + 10, high - 10].map((value, index) => (
          <g key={index}>
            <line x1={pad.left} x2={width - pad.right} y1={y(value)} y2={y(value)} className="ftp-grid" />
            <text x={pad.left - 8} y={y(value) + 4} textAnchor="end" className="ftp-axis">
              {value}
            </text>
          </g>
        ))}
        <path d={path} className="ftp-line" />
        {points.map((point) => (
          <circle key={point.entry.id} cx={point.x} cy={point.y} r="4" className="ftp-dot" />
        ))}
        <text x={pad.left} y={height - 6} className="ftp-axis">
          {day(first.date)}
        </text>
        <text x={width - pad.right} y={height - 6} textAnchor="end" className="ftp-axis">
          {day(last.date)}
        </text>
      </svg>
    </div>
  )
}

/** The rider's FTP: enter a measured value; zones follow it and are never edited. The history is every entry the account holds. */
export function FtpSection() {
  const store = useProfileStore()
  const { ftp, saving } = useProfileState()
  const [text, setText] = useState('')
  const watts = currentFtp(ftp)?.watts ?? null
  const chart = ftpChartEntries(ftp)
  const change = ftpChange(chart)
  const pending = usePendingSuggestions()

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault()
    const entered = text
    if (await store.addFtp(entered)) setText((now) => (now === entered ? '' : now))
  }

  return (
    <section className="card" aria-labelledby="ftp-title">
      <div className="card-title">
        <TileIcon glyph="bolt" color={rowTint.power} />
        <h2 id="ftp-title">FTP and zones</h2>
      </div>
      <p className="value-line current-value">
        <span>Current FTP</span>
        <b data-testid="current-ftp">{watts === null ? 'Not entered' : `${watts} W`}</b>
      </p>
      {pending.map((item) => (
        <div className="subsection" key={item.rideId} data-testid="ftp-pending">
          <FtpTestCard
            test={item.test}
            outcome={{ kind: 'suggestion', suggestion: item.suggestion }}
            rideId={item.rideId}
            inset
            testId="ftp-pending-card"
          />
          <Footnote>Ridden {day(timestampOf(item.startedAt))}.</Footnote>
        </div>
      ))}
      <div className="entry-row">
      <form className="inline-form" onSubmit={(event) => void save(event)} noValidate>
        <div className="field">
          <label htmlFor="ftp-entry">Enter measured FTP</label>
          <div className="with-unit">
            <input
              id="ftp-entry"
              inputMode="numeric"
              autoComplete="off"
              placeholder="250"
              value={text}
              onChange={(event) => setText(event.target.value.trim())}
            />
            <span aria-hidden="true">W</span>
          </div>
        </div>
        <button type="submit" className="btn btn-primary btn-small" disabled={!isSavableFtp(text) || saving}>
          Save FTP
        </button>
      </form>
      <Status source="ftp" />
      <Footnote>
        Enter your measured FTP to scale workout targets. Saved with its entry date and synced to your account.
      </Footnote>
      </div>

      <div className="ftp-columns">
      <div className="subsection">
        <div className="value-line">
          <h3>FTP history</h3>
          {change !== null && <span className="muted">{change}</span>}
        </div>
        {chart.length === 0 ? (
          <p className="muted">Enter your FTP. Each new FTP adds a point here.</p>
        ) : (
          <>
            <FtpChart entries={chart} />
            <ul className="plain-list" aria-label="FTP entries">
              {ftpHistory(ftp).map((entry) => (
                <li key={entry.id}>
                  <span>{day(entry.date)}</span>
                  <b>{entry.watts} W</b>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <div className="subsection">
        <h3>{zonesHeader(watts)}</h3>
        <table className="zones" aria-label="Power zones">
          <thead>
            <tr>
              <th scope="col">Zone</th>
              <th scope="col">Share of FTP</th>
              <th scope="col">Watts</th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: zoneCount }, (_, index) => index + 1).map((zone) => (
              <tr key={zone}>
                <td>
                  <span className="zone-chip" style={{ ['--zone' as string]: `var(--z${zone})` }}>
                    Z{zone}
                  </span>
                  <span className="sr-only">{zoneRowTitle(zone)}</span>
                  <span aria-hidden="true">{zoneName(zone)}</span>
                </td>
                <td>{zonePercentText(zone)}</td>
                <td>{zoneRowWatts(zone, watts)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Footnote>
          Zones are fixed shares of your FTP ({cogganUpperPercents.join(', ')}% are where Z1 to Z6 end). They follow your FTP
          whenever it changes and can’t be edited.
        </Footnote>
      </div>
      </div>
    </section>
  )
}
