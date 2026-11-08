import {
  type LibraryMenuAction,
  type LibraryWorkout,
  chartScale,
  clock,
  detailCaption,
  durationLabel,
  intensityText,
  isFreeEffort,
  libraryMenu,
  metricsOf,
  openEndedTitle,
  outlineOf,
  phaseTitle,
  phaseZonesText,
  previewSteps,
  profileOf,
  rowDepth,
  rowTitle,
  structureItems,
  targetLine,
  workoutPhases,
  zoneName,
} from '@openhammy/domain'
import type { ReactNode } from 'react'
import { Icon } from '../ui/Icon'
import { ProfileChart, ZoneLegend, zoneFill } from './ProfileChart'
import { safeSegments } from './WorkoutCard'

const actionLabels: Record<LibraryMenuAction, string> = {
  edit: 'Edit',
  duplicate: 'Duplicate',
  delete: 'Delete',
  editCopy: 'Edit a copy',
}
const actionIcons = { edit: 'pencil', duplicate: 'copy', delete: 'trash', editCopy: 'copy' } as const

/**
 * A workout: its profile with the FTP line and time axis, the planned load at the rider's FTP, how
 * the time splits, and every step. There is no Ride button, because riding isn't available on the web.
 */
export function WorkoutDetail({
  workout,
  caption,
  ftpWatts,
  mine,
  readOnly = false,
  extraActions,
  onAction,
}: {
  workout: LibraryWorkout
  /** The line over the name; the workout's own ("Endurance · Curated") when not given. */
  caption?: string | undefined
  ftpWatts: number | null
  mine: boolean
  /** A collection's workout: shown, not edited from here. */
  readOnly?: boolean
  /** Buttons of the page around the workout (a planned workout's Move and Delete), beside the workout's own. */
  extraActions?: ReactNode
  onAction: (action: LibraryMenuAction) => void
}) {
  const metrics = metricsOf(workout, ftpWatts)
  const rows = outlineOf(workout, ftpWatts)
  const scale = chartScale(workout, ftpWatts)
  const segments = safeSegments(workout, ftpWatts)
  const phases = rows === null ? [] : workoutPhases(profileOf(workout), rows)
  const items = rows === null ? [] : structureItems(workout, rows)
  const actions = readOnly ? [] : libraryMenu(workout, mine)
  const intensity = metrics?.displayed.intensityFactor ?? null
  const stress = metrics?.displayed.trainingStressScore ?? null
  const peak = metrics?.displayed.peakWatts ?? null
  const shownSteps = previewSteps(workout).length

  return (
    <>
      <section className="card detail-head">
        <p className="eyebrow">{caption ?? detailCaption(workout)}</p>
        <h2 className="detail-title">{workout.name}</h2>
        <p>{workout.detail}</p>
        {(actions.length > 0 || extraActions !== undefined) && (
          <div className="detail-actions">
            {extraActions}
            {actions.map((action) => (
              <button
                key={action}
                type="button"
                className={`btn btn-small ${action === 'delete' ? 'btn-soft danger' : action === 'duplicate' ? 'btn-soft' : 'btn-primary'}`}
                onClick={() => onAction(action)}
              >
                <Icon name={actionIcons[action]} size={18} /> {actionLabels[action]}
              </button>
            ))}
          </div>
        )}
        {workout.test !== null && !readOnly && <p className="muted">FTP tests can&apos;t be edited: a copy would no longer be a test.</p>}
      </section>

      <section className="card">
        <div className="stats" role="group" aria-label="Planned load">
          <div className="stat">
            <b className="t">{durationLabel(workout)}</b>
            <span>Duration</span>
          </div>
          <div className="stat">
            <b className="t">{intensity === null ? '—' : intensityText(intensity)}</b>
            <span>Intensity (IF)</span>
          </div>
          <div className="stat">
            <b className="t">{stress === null ? '—' : stress}</b>
            <span>TSS</span>
          </div>
          <div className="stat">
            <b className="t">{peak === null ? '—' : `${peak} W`}</b>
            <span>Peak</span>
          </div>
        </div>
        {ftpWatts === null && (
          <p className="muted ftp-note">No FTP set: watts and the FTP line appear once you enter one on Profile.</p>
        )}
        {workout.openEnded && (
          <p className="muted">This test lasts until you can&apos;t hold the step, so its length and load depend on how long you last. The chart shows its first {shownSteps} steps.</p>
        )}
        <ProfileChart
          segments={segments}
          label={`Workout profile. Duration ${durationLabel(workout)}`}
          height={220}
          ftpWatts={ftpWatts}
          showFtpLine={scale.knowsFTP}
          showAxis={!workout.openEnded}
        />
        {scale.knowsFTP && <ZoneLegend />}
      </section>

      {phases.length > 0 && (
        <section className="card" aria-labelledby="phases-title">
          <h3 id="phases-title">Where the time goes</h3>
          <ul className="phase-split">
            {phases.map((phase) => (
              <li key={phase.kind}>
                <b>{phaseTitle(phase.kind)}</b>
                <span className="t">{clock(phase.seconds)}</span>
                {phaseZonesText(phase) !== null && <span className="muted">{phaseZonesText(phase)}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card" aria-labelledby="structure-title">
        <h3 id="structure-title">Structure</h3>
        {rows === null ? (
          <p className="muted">This workout&apos;s steps can&apos;t be shown.</p>
        ) : (
          <ol className="structure-list">
            {items.map((item, index) => {
              if (item.kind === 'openEnded') {
                return (
                  <li key={`open-${index}`} className="structure-row">
                    <span className="bar" style={{ background: 'var(--label-3)' }} aria-hidden="true" />
                    <span className="step-text">
                      <b>{openEndedTitle}</b>
                    </span>
                  </li>
                )
              }
              const row = item.row
              const free = isFreeEffort(workout, row)
              const detail = free ? 'Resistance is yours' : targetLine(row)
              const zone = row.target?.endZone ?? null
              return (
                <li key={row.path.join('.')} className="structure-row" style={{ '--depth': rowDepth(row) } as React.CSSProperties}>
                  <span className="bar" style={{ background: row.target === null ? 'var(--label-3)' : zoneFill(zone) }} aria-hidden="true" />
                  <span className="step-text">
                    <b>{free ? 'Free effort' : rowTitle(row)}</b>
                    {detail !== null && <span>{detail}</span>}
                    {zone !== null && !free && row.role.kind !== 'repeat' && <span className="sr-only">{zoneName(zone)}</span>}
                  </span>
                  <span className="step-time t">{clock(row.seconds)}</span>
                </li>
              )
            })}
          </ol>
        )}
      </section>
    </>
  )
}
