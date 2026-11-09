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
import { Toolbar, ToolbarMenu } from '../nav/Toolbar'
import { useRideLauncher } from '../ride/RideProvider'
import type { MenuItem } from '../ui/sheet/Menu'
import { ProfileChart, ZoneLegend, zoneFill } from './ProfileChart'
import { actionItems, actionLabels, safeSegments } from './WorkoutCard'

/** A workout's main action, pinned at the bottom of its page: Edit a copy of a curated one, Edit for the rider's own. */
const pinnedActions: readonly LibraryMenuAction[] = ['editCopy', 'edit']

/**
 * A workout, as Hammy shows one pushed on the Library: its caption, name and description, the profile
 * with the FTP line and time axis, the planned load at the rider's FTP as tiles, every step as a grouped
 * list, and how the time splits. Its main action, Ride, is pinned at the bottom of the screen on a phone
 * (under the head at regular widths) with Edit (a copy) beside it, and the rest are in the ⋯ menu. Ride
 * opens Preflight for the workout; where riding isn't offered (no ride host) there is no Ride button.
 */
export function WorkoutDetail({
  workout,
  caption,
  ftpWatts,
  mine,
  readOnly = false,
  canAddToCollection = false,
  extraActions,
  planEntryId,
  canRide = true,
  onAction,
  onExport,
}: {
  workout: LibraryWorkout
  /** The line over the name; the workout's own ("Endurance · Curated") when not given. */
  caption?: string | undefined
  ftpWatts: number | null
  mine: boolean
  /** A collection's workout: shown, not edited from here. */
  readOnly?: boolean
  /** Add to collection is in the ⋯ menu, a read-only page included. */
  canAddToCollection?: boolean
  /** Buttons of the page around the workout (a planned workout's Move and Delete), pinned with the workout's own. */
  extraActions?: ReactNode
  /** The plan entry this workout is on, so the ride is recorded against it. */
  planEntryId?: string | undefined
  /** False for a planned workout that has been ridden already. */
  canRide?: boolean
  onAction: (action: LibraryMenuAction) => void
  /** Saves the workout as a FIT file; its item in the ⋯ menu is Export as FIT. Not offered without it. */
  onExport?: (() => void) | undefined
}) {
  const launch = useRideLauncher()
  const rideable = launch !== null && canRide
  const metrics = metricsOf(workout, ftpWatts)
  const rows = outlineOf(workout, ftpWatts)
  const scale = chartScale(workout, ftpWatts)
  const segments = safeSegments(workout, ftpWatts)
  const phases = rows === null ? [] : workoutPhases(profileOf(workout), rows)
  const items = rows === null ? [] : structureItems(workout, rows)
  const actions: readonly LibraryMenuAction[] = readOnly ? (canAddToCollection ? ['addToCollection'] : []) : libraryMenu(workout, mine, canAddToCollection)
  const pinned = actions.filter((action) => pinnedActions.includes(action))
  const more = actions.filter((action) => !pinnedActions.includes(action))
  const intensity = metrics?.displayed.intensityFactor ?? null
  const stress = metrics?.displayed.trainingStressScore ?? null
  const peak = metrics?.displayed.peakWatts ?? null
  // Export sits with the other ways to take the workout somewhere, above Delete.
  const menu: MenuItem[] = actionItems(more, onAction)
  if (onExport !== undefined) {
    const firstDestructive = menu.findIndex((item) => item.destructive === true)
    menu.splice(firstDestructive < 0 ? menu.length : firstDestructive, 0, { label: 'Export as FIT', onSelect: onExport })
  }
  const shownSteps = previewSteps(workout).length

  return (
    <>
      <header className="detail-head">
        <div className="detail-titles">
          <p className="detail-caption">{caption ?? detailCaption(workout)}</p>
          <h2 className="detail-title" data-large-title="">
            {workout.name}
          </h2>
          {workout.detail !== '' && <p className="detail-about">{workout.detail}</p>}
          {workout.test !== null && !readOnly && <p className="muted small">FTP tests can&apos;t be edited: a copy would no longer be a test.</p>}
        </div>
        {menu.length > 0 && (
          <Toolbar>
            <ToolbarMenu label={`More for ${workout.name}`} items={menu} />
          </Toolbar>
        )}
      </header>

      {(pinned.length > 0 || extraActions !== undefined || rideable) && (
        <div className="pinned-actions" data-testid="pinned-actions">
          {rideable && (
            <button type="button" className="btn btn-primary" onClick={() => launch(workout, planEntryId)} data-testid="ride-button">
              Ride
            </button>
          )}
          {extraActions}
          {pinned.map((action) => (
            <button key={action} type="button" className={rideable ? 'btn btn-soft' : 'btn btn-primary'} onClick={() => onAction(action)}>
              {actionLabels[action]}
            </button>
          ))}
        </div>
      )}

      <section className="card chart-card" aria-label="Profile">
        <ProfileChart
          segments={segments}
          label={`Workout profile. Duration ${durationLabel(workout)}`}
          height={180}
          ftpWatts={ftpWatts}
          showFtpLine={scale.knowsFTP}
          showAxis={!workout.openEnded}
        />
        {scale.knowsFTP && <ZoneLegend />}
      </section>

      <div className="stats stat-tiles" role="group" aria-label="Planned load">
        <div className="stat">
          <span>Duration</span>
          <b className="t">{durationLabel(workout)}</b>
        </div>
        <div className="stat">
          <span>IF</span>
          <b className="t">{intensity === null ? '—' : intensityText(intensity)}</b>
        </div>
        <div className="stat">
          <span>TSS</span>
          <b className="t">{stress === null ? '—' : stress}</b>
        </div>
        <div className="stat">
          <span>Peak</span>
          <b className="t">{peak === null ? '—' : `${peak} W`}</b>
        </div>
      </div>
      {ftpWatts === null && <p className="muted ftp-note">No FTP set: watts and the FTP line appear once you enter one on Profile.</p>}
      {workout.openEnded && (
        <p className="muted ftp-note">This test lasts until you can&apos;t hold the step, so its length and load depend on how long you last. The chart shows its first {shownSteps} steps.</p>
      )}

      <section className="grouped" aria-labelledby="structure-title">
        <h3 id="structure-title" className="grouped-header">
          Structure
        </h3>
        {rows === null ? (
          <p className="muted grouped-footer">This workout&apos;s steps can&apos;t be shown.</p>
        ) : (
          <ol className="inset-list structure-list">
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

      {phases.length > 0 && (
        <section className="grouped" aria-labelledby="phases-title">
          <h3 id="phases-title" className="grouped-header">
            Where the time goes
          </h3>
          <ul className="inset-list phase-split">
            {phases.map((phase) => (
              <li key={phase.kind}>
                <span className="step-text">
                  <b>{phaseTitle(phase.kind)}</b>
                  {phaseZonesText(phase) !== null && <span>{phaseZonesText(phase)}</span>}
                </span>
                <span className="step-time t">{clock(phase.seconds)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
