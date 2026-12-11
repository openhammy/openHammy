// A workout the Library offers: a curated one, an FTP test, or a rider's own, with the lists, chips,
// cards and chart blocks built from it. A port of `LibraryWorkout.swift`, `WorkoutLibrary.swift`,
// `LibraryPresentation.swift`, the Library parts of `WorkoutPresentation.swift`, and the
// open-ended-test details of `FTPTest.swift`.

import { clock, intensityText, roundHalfAway } from './format'
import { type OutlineRow, buildOutline, rowDepth } from './outline'
import { type PlannedMetrics, plannedMetricsOf } from './plannedMetrics'
import { cogganUpperPercents, zoneCount, zoneForRatio } from './powerZones'
import {
  type FlatStep,
  type FlattenedWorkout,
  type Step,
  type Workout,
  flatten,
  isFreeStep,
  laidOut,
  makeWorkout,
  steady,
  targetEnds,
} from './workout'

export const customFocus = 'Custom'
export const newWorkoutName = 'New workout'
export const newWorkoutDetail = 'A workout built by you.'

/** The step a new workout starts with: one steady block of 5:00 at 50% of FTP. */
export const newWorkoutSteps: readonly Step[] = [steady(300, 0.5)]

export type FtpTestKind = 'ramp' | 'ftpRamp' | 'twentyMinute'

// The FTP-based ramp has no planned top: its list of one-minute steps runs to 4× FTP, which is never
// shown as a target or a length.
export const ftpRampStartShare = 0.5
export const ftpRampStepShare = 0.04
export const ftpRampCeilingShare = 4
/** How many one-minute steps the FTP-based ramp lists, up to the ceiling. */
export const ftpRampStepCount = Math.floor((ftpRampCeilingShare - ftpRampStartShare) / ftpRampStepShare) + 1
/** How many of the ramp's first steps a preview draws: 50% to 126% of FTP, past where a rider typically fails. */
export const ftpRampPreviewStepCount = 20

/** The open-ended effort's rising steps (flattened indices); step 0 is the warm-up. */
export const effortStart = 1
export const effortEnd = 1 + ftpRampStepCount
/** What the open-ended test's steps do, for a row in Structure and for VoiceOver. */
export const riseDescription = `+${roundHalfAway(ftpRampStepShare * 100)}% of FTP every minute`

export const freeRideId = 'free-ride'
export const freeRideName = 'Free ride'
/** The clock under a free ride: long enough that nobody reaches its end; the rider ends it. */
const freeRideSeconds = 12 * 3600

/**
 * An open-ended ride with no targets, FTP or structure: the rider sets the resistance with virtual
 * gears until they end it. It is one free effort, so it uses the same release from ERG as the
 * 20-minute test's effort.
 */
export const freeRideWorkout: LibraryWorkout = {
  id: freeRideId,
  name: freeRideName,
  focus: 'Free ride',
  detail: 'Ride as long as you like and shift the gears yourself.',
  // Absolute watts, so the clock needs no FTP; the target is never shown or recorded.
  document: makeWorkout([steady(freeRideSeconds, 1)], 'absolute'),
  test: null,
  openEnded: true,
  curated: true,
}

export const isFreeRide = (workout: Pick<LibraryWorkout, 'id'>): boolean => workout.id === freeRideId

export interface LibraryWorkout {
  readonly id: string
  readonly name: string
  readonly focus: string
  readonly detail: string
  /** The whole workout document the steps belong to. */
  readonly document: Workout
  /** Set for the built-in FTP tests; a rider's copy of one is an ordinary workout. */
  readonly test: FtpTestKind | null
  /** The FTP-based Ramp Test lasts until the rider ends it, so no screen shows its length. */
  readonly openEnded: boolean
  readonly curated: boolean
  /** 'ai' for a workout an AI app created through the AI connection; the screens label it. Absent for every other. */
  readonly madeBy?: 'ai'
}

const profiles = new WeakMap<Workout, FlattenedWorkout>()

/** The workout's blocks, flattened once per document. Throws for a document that can't be ridden. */
export function profileOf(workout: LibraryWorkout): FlattenedWorkout {
  return flattenCached(workout.document)
}

export function flattenCached(document: Workout): FlattenedWorkout {
  let flat = profiles.get(document)
  if (flat === undefined) {
    flat = flatten(document)
    profiles.set(document, flat)
  }
  return flat
}

export const workoutSteps = (workout: LibraryWorkout): readonly Step[] => workout.document.structure.steps

export function durationOf(workout: LibraryWorkout): number {
  return profileOf(workout).totalSeconds
}

/** The length as screens show it: the clock, or "Open-ended" when there is no planned length. */
export function durationLabel(workout: LibraryWorkout): string {
  return workout.openEnded ? 'Open-ended' : clock(durationOf(workout))
}

/** The steps a preview draws, laid end to end: every step, or for the open-ended test only its warm-up and first steps. */
export function previewSteps(workout: LibraryWorkout): readonly FlatStep[] {
  const flat = profileOf(workout)
  if (!workout.openEnded) return flat.steps
  return laidOut(flat, Array.from({ length: effortStart + ftpRampPreviewStepCount }, (_, index) => index))
}

/** The planned load at `ftpWatts`, or null if the workout can't be worked out, as for an open-ended test. */
export function metricsOf(workout: LibraryWorkout, ftpWatts: number | null): PlannedMetrics | null {
  if (workout.openEnded) return null
  try {
    return plannedMetricsOf(profileOf(workout), ftpWatts)
  } catch {
    return null
  }
}

/** The workout the editor starts from for "New workout". */
export function newWorkoutDraft(id: string): LibraryWorkout {
  return {
    id,
    name: newWorkoutName,
    focus: customFocus,
    detail: newWorkoutDetail,
    document: makeWorkout(newWorkoutSteps),
    test: null,
    openEnded: false,
    curated: false,
  }
}

/** "Threshold · IF 0.86 · TSS 87"; figures that need an FTP are left out until there is one. */
export function cardSummary(workout: LibraryWorkout, ftpWatts: number | null, locale?: string): string {
  const metrics = metricsOf(workout, ftpWatts)
  const parts = [workout.focus]
  if (metrics?.displayed.intensityFactor != null) parts.push(`IF ${intensityText(metrics.displayed.intensityFactor, locale)}`)
  if (metrics?.displayed.trainingStressScore != null) parts.push(`TSS ${metrics.displayed.trainingStressScore}`)
  return parts.join(' · ')
}

/** The workout's minutes, rounded, as the quick picks say them. */
export const roundedMinutes = (workout: LibraryWorkout): number => roundHalfAway(durationOf(workout) / 60)

// MARK: Chart

/** One block of a profile chart. */
export interface ProfileSegment {
  readonly start: number
  readonly duration: number
  readonly startIntensity: number
  readonly endIntensity: number
  /** Null where the zone isn't known (fixed watts without an FTP). */
  readonly zone: number | null
  /** A free ride block: drawn hatched, since the rider sets the resistance. */
  readonly free?: true
}

/** How the chart turns targets into its intensities, where 1 is the FTP line. */
export interface ChartScale {
  /** The value a target is divided by: 1 for relative targets, the FTP for fixed-watt ones, or the tallest target for fixed watts without an FTP. */
  readonly divisor: number
  /** False only for fixed watts without an FTP: no zones and no FTP line. */
  readonly knowsFTP: boolean
  /** The watts at intensity 1, or null for relative targets without an FTP. */
  readonly wattsPerUnit: number | null
}

export function chartScale(workout: LibraryWorkout, ftpWatts: number | null): ChartScale {
  if (profileOf(workout).mode === 'relative') return { divisor: 1, knowsFTP: true, wattsPerUnit: ftpWatts }
  if (ftpWatts !== null) return { divisor: ftpWatts, knowsFTP: true, wattsPerUnit: ftpWatts }
  const tallest = previewSteps(workout).reduce((highest, step) => Math.max(highest, ...targetEnds(step)), -Infinity)
  const divisor = Math.max(Number.isFinite(tallest) ? tallest : 1, 1)
  return { divisor, knowsFTP: false, wattsPerUnit: divisor }
}

/** The profile's blocks for the charts, coloured by zone where the zone is known. */
export function chartSegments(workout: LibraryWorkout, ftpWatts: number | null): ProfileSegment[] {
  const scale = chartScale(workout, ftpWatts)
  return previewSteps(workout).map((step) => {
    const [from, to] = targetEnds(step)
    const start = from / scale.divisor
    const end = to / scale.divisor
    return {
      start: step.startSeconds,
      duration: step.seconds,
      startIntensity: start,
      endIntensity: end,
      zone: scale.knowsFTP ? zoneForRatio((start + end) / 2) : null,
      ...(step.free === true ? { free: true as const } : {}),
    }
  })
}

/** The editor chart's blocks: relative targets, so a block's intensity is its share of FTP. */
export function relativeSegments(flat: FlattenedWorkout): ProfileSegment[] {
  return flat.steps.map((step) => {
    const [from, to] = targetEnds(step)
    return {
      start: step.startSeconds,
      duration: step.seconds,
      startIntensity: from,
      endIntensity: to,
      zone: zoneForRatio((from + to) / 2),
      ...(step.free === true ? { free: true as const } : {}),
    }
  })
}

/**
 * The planned seconds in each power zone, Z1 first: what the workout asks for, not what was ridden. A
 * ramp's time is split between the zones it passes through, by how much of its rise lies in each. A
 * test's free effort is left out: its resistance is the rider's, so it has no zone. Null where the zones aren't known (fixed watts without an FTP), for the open-ended test, which has no planned
 * length, and for a document that can't be ridden.
 */
export function plannedZoneSeconds(workout: LibraryWorkout, ftpWatts: number | null): number[] | null {
  if (workout.openEnded) return null
  try {
    const scale = chartScale(workout, ftpWatts)
    if (!scale.knowsFTP) return null
    const seconds: number[] = Array.from({ length: zoneCount }, () => 0)
    const free = freeEffortSteps(workout)
    for (const [index, step] of profileOf(workout).steps.entries()) {
      if (free.has(index)) continue
      const [from, to] = targetEnds(step)
      const low = Math.min(from, to) / scale.divisor
      const high = Math.max(from, to) / scale.divisor
      if (high - low < 1e-9) {
        seconds[zoneForRatio(low) - 1]! += step.seconds
        continue
      }
      for (let zone = 1; zone <= zoneCount; zone += 1) {
        const floor = zone === 1 ? 0 : cogganUpperPercents[zone - 2]! / 100
        const top = zone === zoneCount ? Infinity : cogganUpperPercents[zone - 1]! / 100
        const share = Math.max(0, Math.min(high, top) - Math.max(low, floor)) / (high - low)
        seconds[zone - 1]! += step.seconds * share
      }
    }
    return seconds
  } catch {
    return null
  }
}

// MARK: Detail

export type StructureItem = { readonly kind: 'step'; readonly row: OutlineRow } | { readonly kind: 'openEnded' }

/** The rows Structure lists. An open-ended test lists its warm-up, its first steps, one line for the rest of the rise and its cool-down. */
export function structureItems(workout: LibraryWorkout, rows: readonly OutlineRow[]): StructureItem[] {
  if (!workout.openEnded) return rows.map((row) => ({ kind: 'step', row }))
  const lastShown = effortStart + 2
  const items: StructureItem[] = []
  for (const row of rows) {
    if (rowDepth(row) !== 0) continue
    const step = row.path[0]!
    if (step <= lastShown) items.push({ kind: 'step', row })
    else if (step === lastShown + 1) items.push({ kind: 'openEnded' })
    else if (step === effortEnd) items.push({ kind: 'step', row })
  }
  return items
}

/** "Then +4% of FTP every minute": the open-ended test's line for the rest of its rise. */
export const openEndedTitle = `Then ${riseDescription}`

/** Whether the row is a free effort, where the resistance is the rider's: a free ride block, or the 20-minute test's effort. */
export function isFreeEffort(workout: LibraryWorkout, row: OutlineRow): boolean {
  return row.free === true || isTestEffort(workout, row)
}

function isTestEffort(workout: LibraryWorkout, row: OutlineRow): boolean {
  return rowDepth(row) === 0 && workout.test === 'twentyMinute' && row.path[0] === 3
}

/**
 * The flattened steps whose resistance is the rider's (`LibraryWorkout.freeEffortSteps`): the
 * 20-minute test's effort, which is the top-level step 3, the whole free ride, and every free ride
 * block of a structured workout. Empty for a workout with none.
 */
export function freeEffortSteps(workout: LibraryWorkout): ReadonlySet<number> {
  if (isFreeRide(workout)) return new Set([0])
  // A document with no free block and no test effort is not flattened here: a workout that cannot be ridden is refused elsewhere.
  if (workout.test !== 'twentyMinute' && !hasFreeBlock(workout.document.structure.steps)) return new Set()
  const steps = profileOf(workout).steps
  const testEffort = (step: FlatStep): boolean => workout.test === 'twentyMinute' && step.sourcePath.length === 1 && step.sourcePath[0] === 3
  return new Set(steps.flatMap((step, index) => (step.free === true || testEffort(step) ? [index] : [])))
}

const hasFreeBlock = (steps: readonly Step[]): boolean => steps.some((step) => (step.type === 'repeat' ? hasFreeBlock(step.steps) : isFreeStep(step)))

/** A free ride block's title in a structure list: "Free ride", or "Free effort" for the 20-minute test's effort. */
export const freeRowTitle = (row: OutlineRow): string => (row.free === true ? 'Free ride' : 'Free effort')

/** What a free row says beside its title: "aim 150 W" (or "aim 82%" without an FTP) for a free ride block, "Resistance is yours" for a test's effort. */
export function freeRowDetail(row: OutlineRow): string {
  if (row.free !== true) return 'Resistance is yours'
  const t = row.target
  if (t?.startWatts != null) return `aim ${t.startWatts} W`
  return t?.startPercent != null ? `aim ${t.startPercent}%` : 'Resistance is yours'
}

/**
 * The cool-down to jump to when the rider ends the open-ended test's effort during the flattened
 * step at `index` (`FTPTest.coolDownStep(endingEffortAt:)`); undefined in the warm-up, the
 * cool-down and every other workout.
 */
export function coolDownStep(workout: LibraryWorkout, index: number): number | undefined {
  return workout.test === 'ftpRamp' && index >= effortStart && index < effortEnd ? effortEnd : undefined
}

/** The structure outline of a workout at `ftpWatts`; null for a document that can't be ridden. */
export function outlineOf(workout: LibraryWorkout, ftpWatts: number | null): OutlineRow[] | null {
  try {
    return buildOutline(workout.document, ftpWatts)
  } catch {
    return null
  }
}

/** "Endurance · Curated" or "Custom · Mine". */
export const detailCaption = (workout: LibraryWorkout): string => `${workout.focus} · ${workout.curated ? 'Curated' : 'Mine'}`

// MARK: Library lists

/** One workout as the Library lists it: what the search, the filter chips and the sort read. */
export interface WorkoutListing {
  readonly id: string
  readonly name: string
  readonly focus: string
  /** Null for an open-ended test, which lasts until the rider ends it and so fits no Duration chip. */
  readonly durationSeconds: number | null
  /** The planned TSS as shown, or null when it can't be worked out. */
  readonly plannedTSS: number | null
}

export function listingOf(workout: LibraryWorkout, ftpWatts: number | null): WorkoutListing {
  return {
    id: workout.id,
    name: workout.name,
    focus: workout.focus,
    durationSeconds: workout.openEnded ? null : durationOf(workout),
    plannedTSS: metricsOf(workout, ftpWatts)?.displayed.trainingStressScore ?? null,
  }
}

/** The Duration chip: under 45, 45 to 75, or over 75 minutes. A boundary belongs to the middle band. */
export type DurationFilter = 'under45' | 'from45To75' | 'over75'
export const durationFilters: readonly DurationFilter[] = ['under45', 'from45To75', 'over75']

export function durationFilterContains(filter: DurationFilter, seconds: number): boolean {
  switch (filter) {
    case 'under45':
      return seconds < 45 * 60
    case 'from45To75':
      return seconds >= 45 * 60 && seconds <= 75 * 60
    case 'over75':
      return seconds > 75 * 60
  }
}

export const durationFilterTitle: Record<DurationFilter, string> = {
  under45: 'Under 45 min',
  from45To75: '45–75 min',
  over75: 'Over 75 min',
}

/** The TSS chip: under 50, 50 to 80, or over 80, on the TSS as shown. A workout whose TSS can't be worked out matches none. */
export type StressFilter = 'under50' | 'from50To80' | 'over80'
export const stressFilters: readonly StressFilter[] = ['under50', 'from50To80', 'over80']

export function stressFilterContains(filter: StressFilter, tss: number | null): boolean {
  if (tss === null) return false
  switch (filter) {
    case 'under50':
      return tss < 50
    case 'from50To80':
      return tss >= 50 && tss <= 80
    case 'over80':
      return tss > 80
  }
}

export const stressFilterTitle: Record<StressFilter, string> = {
  under50: 'TSS under 50',
  from50To80: 'TSS 50–80',
  over80: 'TSS over 80',
}

/** What the rider narrowed the Library to: the search text and the three chips. */
export interface LibraryQuery {
  readonly search: string
  readonly focus: string | null
  readonly duration: DurationFilter | null
  readonly stress: StressFilter | null
}

export const emptyQuery: LibraryQuery = { search: '', focus: null, duration: null, stress: null }

/** True when any chip is set; the search alone doesn't count. */
export const hasFilters = (query: LibraryQuery): boolean => query.focus !== null || query.duration !== null || query.stress !== null

const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** The search matches a workout's name or focus, ignoring case and diacritics; blank matches everything. The chips stack. */
export function matches(query: LibraryQuery, listing: WorkoutListing): boolean {
  const text = fold(query.search.trim())
  const found = text === '' || [listing.name, listing.focus].some((field) => fold(field).includes(text))
  return (
    found &&
    (query.focus === null || query.focus === listing.focus) &&
    (query.duration === null || (listing.durationSeconds !== null && durationFilterContains(query.duration, listing.durationSeconds))) &&
    (query.stress === null || stressFilterContains(query.stress, listing.plannedTSS))
  )
}

/** Curated focuses from easiest to hardest, then the FTP tests. Any other focus (a rider's "Custom") follows these, alphabetically. */
export const focusOrder: readonly string[] = ['Recovery', 'Endurance', 'Tempo', 'Sweet Spot', 'Threshold', 'VO₂ Max', 'Anaerobic', 'Tests']

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

function focusPrecedes(a: string, b: string): number {
  const x = focusOrder.indexOf(a)
  const y = focusOrder.indexOf(b)
  if (x >= 0 && y >= 0) return x - y
  if (x >= 0) return -1
  if (y >= 0) return 1
  return collator.compare(a, b)
}

/** The focuses present in `listings`, in the order above. */
export function focusesIn(listings: readonly WorkoutListing[]): string[] {
  return [...new Set(listings.map((listing) => listing.focus))].sort(focusPrecedes)
}

/** Curated workouts: grouped by focus in the order above, by name within a focus. */
export function orderCurated(listings: readonly WorkoutListing[], query: LibraryQuery): WorkoutListing[] {
  return listings
    .filter((listing) => matches(query, listing))
    .sort((a, b) => (a.focus === b.focus ? collator.compare(a.name, b.name) : focusPrecedes(a.focus, b.focus)))
}

/** The rider's own workouts, newest first. `listings` is in the order they were saved (an edit keeps a workout's place; a copy goes last). */
export function orderMine(listings: readonly WorkoutListing[], query: LibraryQuery): WorkoutListing[] {
  return [...listings].reverse().filter((listing) => matches(query, listing))
}

// MARK: Menu and editing

export type LibraryMenuAction = 'edit' | 'duplicate' | 'delete' | 'editCopy' | 'addToCollection'

/**
 * The actions on a card: Edit, Duplicate and Delete for the rider's own workouts, Edit a copy for a curated one,
 * and nothing for a test, since a copy would no longer be one. With `canAddToCollection`, Add to collection comes
 * first on every one of them, a test included: a collection keeps the test itself, so its Plan entry is still the test.
 */
export function libraryMenu(workout: LibraryWorkout, inMyWorkouts: boolean, canAddToCollection = false): LibraryMenuAction[] {
  const add: LibraryMenuAction[] = canAddToCollection ? ['addToCollection'] : []
  if (inMyWorkouts) return [...add, 'edit', 'duplicate', 'delete']
  return [...add, ...(workout.test === null ? (['editCopy'] as const) : [])]
}

/** "Delete 'Endurance 60 Copy'?", the Delete confirmation's title. */
export const deletionTitle = (workout: LibraryWorkout | null): string => (workout === null ? 'Delete workout?' : `Delete '${workout.name}'?`)

/** How the editor opens a workout, which decides its name and what Save does. */
export type EditMode = 'new' | 'copy' | 'edit'

/** The name field as the editor opens: empty for a new workout, "<name> Copy" for a copy. */
export function initialEditorName(mode: EditMode, workoutName: string): string {
  switch (mode) {
    case 'new':
      return ''
    case 'copy':
      return `${workoutName} Copy`
    case 'edit':
      return workoutName
  }
}

/** Whether Save changes the workout itself rather than adding one to My workouts. */
export const savesInPlace = (mode: EditMode): boolean => mode === 'edit'

export type SaveGate = 'invalidSteps' | 'needsName' | 'ready'

/** What Save does. A workout never reaches the library without a name, and an unnamed one is told so instead of being refused silently. */
export function saveGate(name: string, canSave: boolean): SaveGate {
  if (!canSave) return 'invalidSteps'
  return name.trim() === '' ? 'needsName' : 'ready'
}
