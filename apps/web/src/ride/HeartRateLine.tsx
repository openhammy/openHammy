import type { HeartRateTrace, StripLayout } from '@openhammy/ride/heartRateTrace'
import { guides, lineRuns } from './heartRateStrip'
import styles from './ride.module.css'

/**
 * The heart rate drawn over the profile strip: a pink line from the start to the playhead, on a halo of
 * the page's background so it reads over every zone fill, with faint guides at 120 and 160 bpm and a
 * badge with the current reading. The line breaks wherever the strap went quiet.
 *
 * The line is pink, a colour no zone uses, and sits next to a "Heart rate" legend: it is told apart by
 * its shape and its label as well as its hue, as the zone fills always are.
 */
export function HeartRateLine({ trace, shown, total, elapsed }: { trace: HeartRateTrace; shown: StripLayout; total: number; elapsed: number }) {
  const scale = trace.scale
  const runs = lineRuns(trace, shown, total)
  const percent = (share: number): string => `${(share * 100).toFixed(3)}%`
  const tipRun = runs.at(-1)
  const tip = tipRun?.at(-1)
  const now = trace.current(elapsed)
  return (
    <div className={styles.hrLine} aria-hidden="true" data-testid="ride-heart-rate-line">
      {guides(scale).map((guide) => (
        <span key={guide.bpm} className={styles.hrGuide} style={{ top: percent(guide.y) }} data-bpm={guide.bpm}>
          <span>{guide.bpm}</span>
        </span>
      ))}
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none">
        {runs.map((run, index) =>
          run.length === 1 ? null : (
            <g key={index}>
              <polyline className={styles.hrHalo} points={run.map((point) => `${point.x * 1000},${point.y * 100}`).join(' ')} />
              <polyline className={styles.hrCore} points={run.map((point) => `${point.x * 1000},${point.y * 100}`).join(' ')} />
            </g>
          ),
        )}
      </svg>
      {/* A single reading between two gaps is a dot: a polyline of one point draws nothing. */}
      {runs.map((run, index) => (run.length === 1 ? <span key={index} className={styles.hrDot} style={{ left: percent(run[0]!.x), top: percent(run[0]!.y) }} /> : null))}
      {now !== undefined && tip !== undefined && (
        <>
          <span className={`${styles.hrDot} ${styles.hrTip}`} style={{ left: percent(tip.x), top: percent(tip.y) }} />
          <span className={styles.hrBadge} data-below={tip.y < 0.3 ? '' : undefined} style={{ left: percent(tip.x), top: percent(tip.y) }} data-testid="ride-heart-rate-badge">
            {Math.round(now)}
          </span>
        </>
      )}
    </div>
  )
}
