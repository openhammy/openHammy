import {
  type LibraryMenuAction,
  type LibraryWorkout,
  type PlanEntry,
  chartScale,
  clock,
  detailCaption,
  durationLabel,
  intensityText,
  libraryMenu,
  metricsOf,
  outlineOf,
  phaseTitle,
  phaseZonesText,
  plannedZoneSeconds,
  previewSteps,
  profileOf,
  workoutPhases,
} from '@openhammy/domain'
import { type ReactNode, useState } from 'react'
import { Toolbar, ToolbarMenu, ToolbarProminent } from '../nav/Toolbar'
import type { PlanView } from '../plan/usePlan'
import { useRideLauncher } from '../ride/RideProvider'
import { Inspector } from '../shell/Inspector'
import { Icon } from '../ui/Icon'
import type { MenuItem } from '../ui/sheet/Menu'
import { useDesktop, usePhone } from '../ui/useMediaQuery'
import { DayChooser } from './DayChooser'
import { ProfileChart, ZoneLegend } from './ProfileChart'
import { StructureList } from './StructureList'
import { StructureTable } from './StructureTable'
import { ZoneTimes } from './ZoneTimes'
import { actionItems, actionLabels, safeSegments } from './WorkoutCard'
import { AiBadge } from '../ui/AiBadge'

/** A workout's main action, pinned at the bottom of its page: Edit a copy of a curated one, Edit for the rider's own. */
const pinnedActions: readonly LibraryMenuAction[] = ['editCopy', 'edit']

/** What putting the workout on the Plan from its page needs: the rider's plan, and what to do once it is on a day. */
export interface DetailPlanning {
  readonly view: PlanView
  readonly onAdded: (entry: PlanEntry) => void
}

/**
 * A workout, as Hammy shows one pushed on the Library: its caption, name and description, the profile
 * with the FTP line and time axis, the planned load at the rider's FTP as tiles, every step as a grouped
 * list, and how the time splits. Its main action, Ride, is pinned at the bottom of the screen on a phone
 * (under the head at regular widths) with Edit (a copy) beside it, and the rest are in the ⋯ menu. Ride
 * opens Preflight for the workout; where riding isn't offered (no ride host) there is no Ride button.
 *
 * On a computer it is a page under a bar: the way back, the workout's name and its actions in the bar,
 * the steps as a table, and (with `planning`) the inspector beside it, which puts the workout on a day
 * of the week and says how its time splits between the zones. Add to Plan in the bar shows and hides it.
 */
export function WorkoutDetail({
  workout,
  back,
  planning,
  caption,
  ftpWatts,
  mine,
  readOnly = false,
  canAddToCollection = false,
  extraActions,
  extraMenu,
  planEntryId,
  canRide = true,
  embedded = false,
  onAction,
  onExport,
}: {
  workout: LibraryWorkout
  /** The way back to the screen under this one: over the page, and in its bar on a computer. */
  back?: ReactNode
  /** Offers Add to Plan with the days of the week (a computer's inspector). Not for a workout that is on the Plan or belongs to a collection. */
  planning?: DetailPlanning | undefined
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
  /** The same actions as menu items, for a phone, where the page has Ride in its top bar and everything else in the ⋯ menu. */
  extraMenu?: readonly MenuItem[] | undefined
  /** The plan entry this workout is on, so the ride is recorded against it. */
  planEntryId?: string | undefined
  /** False for a planned workout that has been ridden already. */
  canRide?: boolean
  /** The workout is the pane of a wide screen's list and pane (the Plan's): no bar of its own, no inspector, as on an iPad. */
  embedded?: boolean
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
  const desktop = useDesktop() && !embedded
  // A phone has no bar of buttons floating over its tab bar: Ride is the top bar's prominent button and the rest is in the ⋯ menu.
  const phone = usePhone() && !desktop
  if (phone) {
    const own = actionItems(pinned, onAction)
    const extra = extraMenu ?? []
    menu.unshift(...own, ...extra.filter((item) => item.destructive !== true))
    menu.push(...extra.filter((item) => item.destructive === true))
  }
  // The inspector is there until it is closed; Add to Plan in the bar brings it back.
  const [paneOpen, setPaneOpen] = useState(true)
  const canPlan = desktop && planning !== undefined
  const zones = canPlan ? plannedZoneSeconds(workout, ftpWatts) : null

  const titles = (
    <div className="detail-titles">
      <p className="detail-caption">
        {caption ?? detailCaption(workout)}
        {workout.madeBy === 'ai' && <AiBadge />}
      </p>
      <h2 className="detail-title" data-large-title="">
        {workout.name}
      </h2>
      {workout.detail !== '' && <p className="detail-about">{workout.detail}</p>}
      {workout.test !== null && !readOnly && <p className="muted small">FTP tests can&apos;t be edited: a copy would no longer be a test.</p>}
    </div>
  )
  const moreMenu = menu.length > 0 && (
    <Toolbar>
      {phone && rideable && <ToolbarProminent label="Ride" onClick={() => launch(workout, planEntryId)} testId="ride-button" />}
      <ToolbarMenu label={`More for ${workout.name}`} items={menu} />
    </Toolbar>
  )
  // On a phone with nothing in the ⋯ menu, Ride is still in the top bar.
  const rideOnly = phone && rideable && menu.length === 0 && (
    <Toolbar>
      <ToolbarProminent label="Ride" onClick={() => launch(workout, planEntryId)} testId="ride-button" />
    </Toolbar>
  )
  const ride = rideable && !phone && (
    <button type="button" className={desktop ? 'btn btn-primary btn-small' : 'btn btn-primary'} onClick={() => launch(workout, planEntryId)} data-testid="ride-button">
      Ride
    </button>
  )

  return (
    <>
      {desktop ? (
        <>
          {/* The page's bar: the way back, the workout's name, and what can be done with it. */}
          <header className="page-head pushed-bar">
            {back}
            <span className="bar-title" aria-hidden="true">
              {workout.name}
            </span>
            <div className="bar-actions" data-testid="pinned-actions">
              {ride}
              {extraActions}
              {pinned.map((action) => (
                <button key={action} type="button" className={rideable || canPlan ? 'btn btn-soft btn-small' : 'btn btn-primary btn-small'} onClick={() => onAction(action)}>
                  {actionLabels[action]}
                </button>
              ))}
              {canPlan && (
                <button type="button" className={rideable ? 'btn btn-soft btn-small' : 'btn btn-primary btn-small'} aria-expanded={paneOpen} onClick={() => setPaneOpen(!paneOpen)}>
                  <Icon name="plus" size={16} /> Add to Plan
                </button>
              )}
            </div>
            {moreMenu}
          </header>
          <header className="detail-head">{titles}</header>
        </>
      ) : (
        <>
          {back}
          <header className="detail-head">
            {titles}
            {moreMenu}
            {rideOnly}
          </header>

          {!phone && (pinned.length > 0 || extraActions !== undefined || rideable) && (
            <div className="pinned-actions" data-testid="pinned-actions">
              {ride}
              {extraActions}
              {pinned.map((action) => (
                <button key={action} type="button" className={rideable ? 'btn btn-soft' : 'btn btn-primary'} onClick={() => onAction(action)}>
                  {actionLabels[action]}
                </button>
              ))}
            </div>
          )}
        </>
      )}

      <section className="card chart-card" aria-label="Profile">
        <ProfileChart
          segments={segments}
          label={`Workout profile. Duration ${durationLabel(workout)}`}
          height={desktop ? 260 : 180}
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
        ) : desktop ? (
          <StructureTable workout={workout} rows={rows} ftpWatts={ftpWatts} labelledBy="structure-title" />
        ) : (
          <StructureList workout={workout} rows={rows} />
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

      {canPlan && paneOpen && (
        <Inspector label="Add to Plan" title="Add to Plan" onClose={() => setPaneOpen(false)}>
          <DayChooser view={planning.view} workout={workout} heading="Add to a day" onAdded={planning.onAdded} />
          {zones !== null && <ZoneTimes seconds={zones} />}
          {ftpWatts !== null && <p className="muted small">Watts follow your FTP, so they update when it changes.</p>}
        </Inspector>
      )}
    </>
  )
}
