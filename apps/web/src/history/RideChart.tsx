import './history.css'
import { type KeyboardEvent, type PointerEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import { type Bin, binSeconds } from '@openhammy/domain/rideChart'
import type { SpanResult } from '@openhammy/domain/rideRows'
import { clock, powerText, roundedWhole, spanName } from '@openhammy/domain/rideWording'
import { coarsePointerQuery, useMediaQuery } from '../ui/useMediaQuery'

const fullHeight = 250
const fullMargin = { top: 26, right: 46, bottom: 28, left: 46 }
/** In a pane (the inspector): shorter, with less room around the plot. */
const compactHeight = 164
const compactMargin = { top: 26, right: 30, bottom: 28, left: 34 }

/** A round upper limit with room for the highest reading: 100, 150, 200, 250, 300... */
function niceTop(value: number): number {
  if (!(value > 0)) return 100
  const step = value > 600 ? 200 : value > 300 ? 100 : 50
  return Math.ceil((value * 1.05) / step) * step
}

/** A time axis step that gives at most six labels: 1, 2, 5, 10, 15, 30 minutes, 1 hour… */
export function timeStep(totalSeconds: number): number {
  const steps = [60, 120, 300, 600, 900, 1800, 3600, 7200]
  return steps.find((step) => totalSeconds / step <= 6) ?? 7200
}

/** The width of the element `ref` is put on, followed as it changes: a chart drawn at its own size has text of the size the CSS says. */
export function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(640)
  useEffect(() => {
    const element = ref.current
    if (element === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.floor(entry?.contentRect.width ?? 0)
      if (next > 0) setWidth(next)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, Math.max(width, 280)]
}

interface Run {
  readonly points: readonly (readonly [number, number])[]
}

/** Consecutive bins that have a value: a gap in the readings is a gap in the line, never bridged. */
function runsOf(values: readonly (number | null)[], x: (index: number) => number, y: (value: number) => number): Run[] {
  const runs: [number, number][][] = []
  let open: [number, number][] | null = null
  values.forEach((value, index) => {
    if (value === null) {
      open = null
      return
    }
    if (open === null) {
      open = []
      runs.push(open)
    }
    open.push([x(index), y(value)])
  })
  return runs.map((points) => ({ points }))
}

/** A step line: each bin's value held for the bin's width. */
function stepPath(run: Run, binWidth: number): string {
  return run.points
    .map(([px, py], index) => `${index === 0 ? 'M' : 'L'}${px.toFixed(1)} ${py.toFixed(1)} L${(px + binWidth).toFixed(1)} ${py.toFixed(1)}`)
    .join(' ')
}

function linePath(run: Run): string {
  return run.points.map(([px, py], index) => `${index === 0 ? 'M' : 'L'}${px.toFixed(1)} ${py.toFixed(1)}`).join(' ')
}

/**
 * Power against target and heart rate in 20 s bins, with a reading of the bin under the pointer or the arrow keys.
 * `compact` draws it for a pane: shorter, and silent until a bin is read. `height` draws it that tall instead.
 */
export function RideChart({ bins, spans, compact = false, height: ownHeight }: { bins: readonly Bin[]; spans: readonly SpanResult[]; compact?: boolean; height?: number }) {
  const height = ownHeight ?? (compact ? compactHeight : fullHeight)
  const margin = compact ? compactMargin : fullMargin
  const [ref, width] = useWidth()
  // A finger touches the chart; a mouse hovers it, and the keyboard has the arrow keys.
  const touch = useMediaQuery(coarsePointerQuery)
  const readoutId = useId()
  const [active, setActive] = useState<number | null>(null)
  const plotWidth = width - margin.left - margin.right
  const plotHeight = height - margin.top - margin.bottom
  const total = bins.length * binSeconds

  const model = useMemo(() => {
    const power = bins.flatMap((bin) => [bin.power, bin.target].filter((value): value is number => value !== null))
    const top = niceTop(Math.max(0, ...power))
    const heartRates = bins.flatMap((bin) => (bin.heartRate === null ? [] : [bin.heartRate]))
    const hasHeartRate = heartRates.length > 0
    const lowest = hasHeartRate ? Math.floor((Math.min(...heartRates) - 5) / 10) * 10 : 0
    const highest = hasHeartRate ? Math.ceil((Math.max(...heartRates) + 5) / 10) * 10 : 1
    return { top, hasHeartRate, lowest, highest }
  }, [bins])

  const x = (seconds: number) => margin.left + (seconds / total) * plotWidth
  const yPower = (watts: number) => margin.top + plotHeight - (watts / model.top) * plotHeight
  const yHeart = (bpm: number) => margin.top + plotHeight - ((bpm - model.lowest) / (model.highest - model.lowest)) * plotHeight
  const center = (index: number) => x(index * binSeconds + binSeconds / 2)

  const powerRuns = runsOf(bins.map((bin) => bin.power), center, yPower)
  const heartRuns = runsOf(bins.map((bin) => bin.heartRate), center, yHeart)
  const hasTarget = bins.some((each) => each.target !== null)
  const targetRuns = runsOf(bins.map((bin) => bin.target), (index) => x(index * binSeconds), yPower)
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((share) => Math.round(model.top * share))
  const xStep = timeStep(total)
  const xTicks = Array.from({ length: Math.floor(total / xStep) + 1 }, (_, index) => index * xStep)

  function indexAt(event: PointerEvent<SVGSVGElement>): number {
    const box = event.currentTarget.getBoundingClientRect()
    const scale = box.width > 0 ? width / box.width : 1
    const px = (event.clientX - box.left) * scale - margin.left
    return Math.min(bins.length - 1, Math.max(0, Math.floor((px / plotWidth) * bins.length)))
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const last = bins.length - 1
    const moves: Record<string, number> = { ArrowLeft: (active ?? 1) - 1, ArrowRight: (active ?? -1) + 1, Home: 0, End: last }
    const next = moves[event.key]
    if (next === undefined) return
    event.preventDefault()
    setActive(Math.min(last, Math.max(0, next)))
  }

  const bin = active === null ? null : (bins[active] ?? null)
  return (
    <div className={compact ? 'ride-chart compact' : 'ride-chart'} ref={ref}>
      <div className="chart-key" aria-hidden="true">
        <span className="key-power">Power</span>
        {hasTarget && <span className="key-target">Target</span>}
        {model.hasHeartRate && <span className="key-heart">Heart rate</span>}
      </div>
      <p className="chart-readout" id={readoutId} data-testid="chart-readout" aria-live="polite">
        {bin === null ? (
          compact ? null : touch ? 'Touch and hold the chart to read a 20-second bin.' : 'Hover the chart, or focus it and use the arrow keys, to read a 20-second bin.'
        ) : (
          <>
            <b>
              {clock(bin.time)}–{clock(bin.time + binSeconds)}
            </b>
            <span>Power {bin.power === null ? 'no reading' : powerText(bin.power)}</span>
            {hasTarget && <span>Target {bin.target === null ? 'none' : powerText(bin.target)}</span>}
            {model.hasHeartRate && <span>Heart rate {bin.heartRate === null ? 'no reading' : `${roundedWhole(bin.heartRate)} bpm`}</span>}
          </>
        )}
      </p>
      <div
        className="chart-focus"
        tabIndex={0}
        role="group"
        aria-label="Power against target, in 20-second bins"
        aria-describedby={readoutId}
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
      >
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          data-testid="ride-chart"
          onPointerMove={(event) => setActive(indexAt(event))}
          onPointerDown={(event) => setActive(indexAt(event))}
          onPointerLeave={() => setActive(null)}
        >
          {yTicks.map((tick) => (
            <g key={tick}>
              <line className="grid" x1={margin.left} x2={width - margin.right} y1={yPower(tick)} y2={yPower(tick)} />
              <text className="axis" x={margin.left - 8} y={yPower(tick) + 4} textAnchor="end">
                {tick}
              </text>
            </g>
          ))}
          <text className="axis unit" x={margin.left - 8} y={margin.top - 14} textAnchor="end">
            W
          </text>
          {model.hasHeartRate &&
            [0, 0.5, 1].map((share) => {
              const bpm = Math.round(model.lowest + (model.highest - model.lowest) * share)
              return (
                <text key={share} className="axis heart" x={width - margin.right + 8} y={yHeart(bpm) + 4}>
                  {bpm}
                </text>
              )
            })}
          {model.hasHeartRate && (
            <text className="axis unit heart" x={width - margin.right + 8} y={margin.top - 14}>
              bpm
            </text>
          )}
          {xTicks.map((tick) => (
            <text key={tick} className="axis" x={x(tick)} y={height - 8} textAnchor="middle">
              {clock(tick)}
            </text>
          ))}
          {spans.map((span, index) => (
            <rect
              key={`${span.kind}-${index}`}
              className={span.kind === 'erg_released' ? 'span released' : 'span dropout'}
              x={x(Math.min(span.startSeconds, total))}
              width={Math.max(1, x(Math.min(span.endSeconds, total)) - x(Math.min(span.startSeconds, total)))}
              y={margin.top}
              height={plotHeight}
            >
              <title>{spanName(span.kind)}</title>
            </rect>
          ))}
          {targetRuns.map((run, index) => (
            <path key={index} className="target" d={stepPath(run, plotWidth / bins.length)} />
          ))}
          {heartRuns.map((run, index) => (run.points.length === 1 ? <circle key={index} className="dot heart" cx={run.points[0]![0]} cy={run.points[0]![1]} r={2} /> : <path key={index} className="line heart" d={linePath(run)} />))}
          {powerRuns.map((run, index) => (run.points.length === 1 ? <circle key={index} className="dot power" cx={run.points[0]![0]} cy={run.points[0]![1]} r={2.5} /> : <path key={index} className="line power" d={linePath(run)} />))}
          {active !== null && bin !== null && (
            <g className="cursor">
              <line x1={center(active)} x2={center(active)} y1={margin.top} y2={margin.top + plotHeight} />
              {bin.power !== null && <circle className="power" cx={center(active)} cy={yPower(bin.power)} r={4} />}
              {bin.heartRate !== null && <circle className="heart" cx={center(active)} cy={yHeart(bin.heartRate)} r={4} />}
            </g>
          )}
        </svg>
      </div>
    </div>
  )
}
