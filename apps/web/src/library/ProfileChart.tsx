import { useId } from 'react'
import { type ProfileSegment, clock, zoneName } from '@openhammy/domain'

/** A zone's fill: the app's zone colour, or neutral where the zone isn't known. */
export const zoneFill = (zone: number | null): string => (zone === null ? 'var(--z-unknown)' : `var(--z${zone})`)

/** The tallest intensity the chart draws, as a share of FTP: room above the tallest block, never under 125%. */
export function chartCeiling(segments: readonly ProfileSegment[]): number {
  const tallest = segments.reduce((top, segment) => Math.max(top, segment.startIntensity, segment.endIntensity), 0)
  return Math.max(1.25, Math.ceil(tallest * 8) / 8 + 0.05)
}

/**
 * The scale of a small preview (Today's hero, the Plan's chosen day): the top is a share of FTP, at least 155% and room for the
 * tallest block, so the FTP line sits a little under two thirds of the way up, as Hammy draws it. Where the FTP isn't known the
 * blocks are in watts, and the usual `chartCeiling` stands.
 */
export function previewCeiling(segments: readonly ProfileSegment[], ftpWatts: number | null): number {
  if (ftpWatts === null) return chartCeiling(segments)
  const tallest = segments.reduce((top, segment) => Math.max(top, segment.startIntensity, segment.endIntensity), 0)
  return Math.max(1.55, tallest)
}

/** Whole minutes between axis labels, so a workout carries about four to eight of them. */
function tickMinutes(totalSeconds: number): number {
  const minutes = totalSeconds / 60
  for (const step of [1, 2, 5, 10, 15, 20, 30, 60, 120, 240]) if (minutes / step <= 8) return step
  return 480
}

export interface ProfileChartProps {
  readonly segments: readonly ProfileSegment[]
  /** What a screen reader hears for the chart. */
  readonly label: string
  /** A picture beside words that already say it (a card): hidden from screen readers. */
  readonly decorative?: boolean
  /** Pixels tall (the plot, not the axis). */
  readonly height?: number
  /** FTP in watts: draws the FTP line, labelled. Null draws the 100% line unlabelled in watts. */
  readonly ftpWatts?: number | null
  readonly showFtpLine?: boolean
  readonly showAxis?: boolean
  /** The share of FTP at the top of the plot; defaults to `chartCeiling`. */
  readonly ceiling?: number
  /** The gap between blocks, in thousandths of the chart's width; thumbnails ask for more so it stays a pixel or two. */
  readonly gap?: number
  /** The block drawn selected. */
  readonly isSelected?: (index: number) => boolean
  readonly onSelect?: (index: number) => void
  /** Native tooltip text for a block. */
  readonly describe?: (index: number) => string
}

const width = 1000
const defaultGap = 1.2

/**
 * A workout profile drawn to scale: one block per step in workout order, as wide as it is long and as
 * tall as its target is a share of FTP, in the colour of its zone. Blocks stretch to the box (the
 * SVG is not square); labels are HTML so text stays crisp.
 */
export function ProfileChart({
  segments,
  label,
  decorative = false,
  height = 140,
  ftpWatts = null,
  showFtpLine = false,
  showAxis = false,
  ceiling,
  gap = defaultGap,
  isSelected,
  onSelect,
  describe,
}: ProfileChartProps) {
  const hatch = `hatch-${useId().replace(/:/g, '')}`
  const total = segments.reduce((end, segment) => Math.max(end, segment.start + segment.duration), 0) || 1
  const top = ceiling ?? chartCeiling(segments)
  const y = (intensity: number): number => 100 - (Math.min(Math.max(intensity, 0), top) / top) * 100
  const x = (seconds: number): number => (seconds / total) * width

  const step = tickMinutes(total)
  const ticks: number[] = []
  // Up to where the end's own label ("1:10:00") starts, so the two don't run into each other.
  for (let minute = 0; minute * 60 <= total * 0.82; minute += step) ticks.push(minute)

  return (
    <div className="chart">
      <div className={`chart-plot${onSelect ? ' interactive' : ''}`} style={{ height }} role={decorative ? undefined : 'img'} aria-label={decorative ? undefined : label} aria-hidden={decorative ? true : undefined}>
        <svg viewBox={`0 0 ${width} 100`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <pattern id={hatch} width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="14" fill="var(--inset)" opacity="0.7" />
            </pattern>
          </defs>
          {segments.map((segment, index) => {
            const left = x(segment.start) + gap / 2
            const right = x(segment.start + segment.duration) - gap / 2
            const edge = right > left ? right : left
            const d = `M${left} 100 L${left} ${y(segment.startIntensity)} L${edge} ${y(segment.endIntensity)} L${edge} 100 Z`
            const selected = isSelected?.(index) === true
            return (
              <g key={index}>
                <path
                  d={d}
                  fill={zoneFill(segment.zone)}
                  className={selected ? 'block selected' : 'block'}
                  onClick={onSelect ? () => onSelect(index) : undefined}
                >
                  {describe ? <title>{describe(index)}</title> : null}
                </path>
                {segment.free === true && <path d={d} fill={`url(#${hatch})`} pointerEvents="none" data-free="true" />}
              </g>
            )
          })}
        </svg>
        {showFtpLine && (
          <div className="ftp-line" style={{ top: `${y(1)}%` }}>
            <span>{ftpWatts === null ? 'FTP' : `FTP ${ftpWatts} W`}</span>
          </div>
        )}
      </div>
      {showAxis && (
        <div className="chart-axis" aria-hidden="true">
          {ticks.map((minute) => (
            <span key={minute} style={{ left: `${(minute * 60 * 100) / total}%` }}>
              {minute === 0 ? '0' : `${minute}′`}
            </span>
          ))}
          <span className="end" style={{ left: '100%' }}>
            {clock(total)}
          </span>
        </div>
      )}
    </div>
  )
}

/** The zone key under a chart: Z1 to Z7 with their names. */
export function ZoneLegend({ zones = [1, 2, 3, 4, 5, 6, 7] }: { zones?: readonly number[] }) {
  return (
    <ul className="zone-legend" aria-label="Power zones">
      {zones.map((zone) => (
        <li key={zone}>
          <i style={{ background: zoneFill(zone) }} aria-hidden="true" />
          Z{zone} {zoneName(zone)}
        </li>
      ))}
    </ul>
  )
}
