import { type LibraryWorkout, detailCaption, durationLabel, intensityText, metricsOf, outlineOf } from '@openhammy/domain'
import type { ReactNode } from 'react'
import { ProfileChart } from './ProfileChart'
import { StructureList } from './StructureList'
import { safeSegments } from './WorkoutCard'

const none = '–'

/** A few figures side by side, a hairline between them: a label over its value. */
export function FigureStrip({ label, figures }: { label: string; figures: readonly { label: string; value: ReactNode; unit?: string | undefined }[] }) {
  return (
    <dl className="figure-strip" aria-label={label}>
      {figures.map((figure) => (
        <div key={figure.label}>
          <dt>{figure.label}</dt>
          <dd className="t">
            {figure.value}
            {figure.unit !== undefined && <small> {figure.unit}</small>}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * A workout as the inspector shows one: its name over its profile, its planned load at the rider's FTP
 * as one strip of figures, and (with `structure`) its steps. The same picture and numbers its page has,
 * in a pane's width. What can be done with it is the caller's, passed as `children` under the figures.
 */
export function WorkoutPreview({
  workout,
  caption,
  ftpWatts,
  structure = true,
  badge,
  children,
}: {
  workout: LibraryWorkout
  /** The line under the name; the workout's own ("Threshold · Curated") when not given. */
  caption?: string | undefined
  ftpWatts: number | null
  structure?: boolean
  /** A mark beside the caption: where a planned workout stands. */
  badge?: ReactNode
  children?: ReactNode
}) {
  const metrics = metricsOf(workout, ftpWatts)
  const rows = structure ? outlineOf(workout, ftpWatts) : null
  const intensity = metrics?.displayed.intensityFactor ?? null
  const stress = metrics?.displayed.trainingStressScore ?? null
  const peak = metrics?.displayed.peakWatts ?? null
  let length: string
  try {
    length = durationLabel(workout)
  } catch {
    length = '—'
  }
  return (
    <div className="preview">
      <div className="preview-titles">
        <h3 className="preview-title">{workout.name}</h3>
        <p className="preview-caption">
          {caption ?? detailCaption(workout)}
          {badge}
        </p>
      </div>
      <div className="preview-chart">
        <ProfileChart segments={safeSegments(workout, ftpWatts)} label={`Workout profile. Duration ${length}`} height={104} />
      </div>
      <FigureStrip
        label="Planned load"
        figures={[
          { label: 'Duration', value: length },
          { label: 'IF', value: intensity === null ? none : intensityText(intensity) },
          { label: 'TSS', value: stress === null ? none : stress },
          { label: 'Peak', value: peak === null ? none : peak, unit: peak === null ? undefined : 'W' },
        ]}
      />
      {children}
      {rows !== null && (
        <section className="preview-structure" aria-label="Structure">
          <h4 className="eyebrow">Structure</h4>
          <StructureList workout={workout} rows={rows} />
        </section>
      )}
      {ftpWatts === null && <p className="muted small">No FTP set: watts appear once you enter one on Profile.</p>}
    </div>
  )
}
