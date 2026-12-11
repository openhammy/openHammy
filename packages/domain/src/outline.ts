// A workout's structure as Workout detail lists it: one row per step in workout order, repeats
// followed by their own steps one level deeper, each target as a share of FTP and in watts at the
// rider's FTP. A port of `WorkoutOutline.swift`, `WorkoutPhases.swift` and the row wording of
// `WorkoutPresentation.swift`. Nothing is guessed: a figure that needs an FTP the rider hasn't entered
// is null.

import { clock, roundHalfAway } from './format'
import { zoneForRatio } from './powerZones'
import { type FlattenedWorkout, type Step, type Workout, WorkoutError, flatten, stepName } from './workout'

export type RowRole =
  | { readonly kind: 'warmUp' }
  | { readonly kind: 'coolDown' }
  | { readonly kind: 'recovery' }
  | { readonly kind: 'interval' }
  | { readonly kind: 'steady' }
  | { readonly kind: 'ramp' }
  | { readonly kind: 'repeat'; readonly times: number }

/** A step's target, from its start to its end (equal for a steady step). */
export interface OutlineTarget {
  /** Whole percent of FTP; null for a fixed-watt step without an FTP. */
  readonly startPercent: number | null
  readonly endPercent: number | null
  /** Whole watts; null for a relative step without an FTP. */
  readonly startWatts: number | null
  readonly endWatts: number | null
  /** Zone 1...7; null without a share of FTP. */
  readonly startZone: number | null
  readonly endZone: number | null
}

export interface OutlineRow {
  /** The step's path in the workout, as `FlatStep.sourcePath` names it. */
  readonly path: readonly number[]
  readonly role: RowRole
  /** The step's seconds; a repeat's are every pass of its steps. */
  readonly seconds: number
  /** Null for a repeat. */
  readonly target: OutlineTarget | null
  readonly isRamp: boolean
  /** The name the rider gave the step, if any; null for a repeat. */
  readonly name: string | null
  /** A free ride block: the rider sets the resistance, and `target` is the aim shown. */
  readonly free?: true
}

/** 0 for a top-level step, 1 inside a repeat, and so on. */
export const rowDepth = (row: OutlineRow): number => row.path.length - 1

function topOf(step: Step): number {
  switch (step.type) {
    case 'steady':
      return step.target
    case 'ramp':
      return Math.max(step.from, step.to)
    case 'repeat':
      return step.steps.reduce((highest, child) => Math.max(highest, topOf(child)), 0)
  }
}

function secondsOf(steps: readonly Step[]): number {
  return steps.reduce((total, step) => {
    if (step.type === 'repeat') return total + secondsOf(step.steps) * step.times
    return total + step.seconds
  }, 0)
}

/**
 * `ftpWatts` is the rider's entered FTP, or null when none is set. Throws for a workout that can't be
 * ridden, as `flatten` does.
 */
export function buildOutline(workout: Workout, ftpWatts: number | null): OutlineRow[] {
  if (ftpWatts !== null && !(Number.isFinite(ftpWatts) && ftpWatts > 0)) throw new WorkoutError('invalidFTP')
  // Validates the workout as riding it would.
  flatten(workout)
  const mode = workout.structure.targetMode

  const target = (value: number): { percent: number | null; watts: number | null; zone: number | null } => {
    const ratio = mode === 'relative' ? value : ftpWatts === null ? null : value / ftpWatts
    const watts = mode === 'relative' ? (ftpWatts === null ? null : value * ftpWatts) : value
    return {
      percent: ratio === null ? null : roundHalfAway(ratio * 100),
      watts: watts === null ? null : roundHalfAway(watts),
      zone: ratio === null ? null : zoneForRatio(ratio),
    }
  }

  const row = (step: Step, path: readonly number[], role: RowRole): OutlineRow => {
    switch (step.type) {
      case 'steady': {
        const t = target(step.target)
        return {
          path,
          role,
          seconds: step.seconds,
          target: {
            startPercent: t.percent,
            endPercent: t.percent,
            startWatts: t.watts,
            endWatts: t.watts,
            startZone: t.zone,
            endZone: t.zone,
          },
          isRamp: false,
          name: stepName(step) ?? null,
          ...(step.free === true ? { free: true as const } : {}),
        }
      }
      case 'ramp': {
        const a = target(step.from)
        const b = target(step.to)
        return {
          path,
          role,
          seconds: step.seconds,
          target: {
            startPercent: a.percent,
            endPercent: b.percent,
            startWatts: a.watts,
            endWatts: b.watts,
            startZone: a.zone,
            endZone: b.zone,
          },
          isRamp: true,
          name: stepName(step) ?? null,
        }
      }
      case 'repeat':
        return {
          path,
          role: { kind: 'repeat', times: step.times },
          seconds: secondsOf(step.steps) * step.times,
          target: null,
          isRamp: false,
          name: null,
        }
    }
  }

  const rows: OutlineRow[] = []
  const visit = (steps: readonly Step[], parent: readonly number[]): void => {
    const tops = steps.map(topOf)
    steps.forEach((step, index) => {
      const path = [...parent, index]
      let role: RowRole
      const lowest = Math.min(...tops)
      const highest = Math.max(...tops)
      if (step.type === 'repeat') {
        role = { kind: 'repeat', times: step.times }
      } else if (parent.length === 0 && steps.length > 1 && index === 0 && tops[0]! < tops[1]!) {
        role = { kind: 'warmUp' }
      } else if (parent.length === 0 && steps.length > 1 && index === steps.length - 1 && tops[index]! < tops[index - 1]!) {
        role = { kind: 'coolDown' }
      } else if (parent.length > 0 && steps.length > 1 && lowest < highest) {
        // Only an easy step is a recovery: the "under" of an over-under is an interval too.
        const zone = target(tops[index]!).zone
        const easy = zone === null ? false : zone <= 2
        role = tops[index] === lowest && easy ? { kind: 'recovery' } : { kind: 'interval' }
      } else if (step.type === 'ramp') {
        role = { kind: 'ramp' }
      } else {
        role = { kind: 'steady' }
      }
      rows.push(row(step, path, role))
      if (step.type === 'repeat') visit(step.steps, path)
    })
  }
  visit(workout.structure.steps, [])
  return rows
}

/** The title of a row the rider didn't name, from its place: "Warm-up ramp", "Steady · Z2", "Recovery · Z1", "Repeat ×6". */
export function roleTitle(row: OutlineRow): string {
  if (row.free === true) return 'Free ride'
  const zone = row.target?.endZone ?? null
  const withZone = (label: string): string => (zone === null ? label : `${label} · Z${zone}`)
  switch (row.role.kind) {
    case 'repeat':
      return `Repeat ×${row.role.times}`
    case 'warmUp':
      return row.isRamp ? 'Warm-up ramp' : withZone('Warm-up')
    case 'coolDown':
      return row.isRamp ? 'Cool-down ramp' : withZone('Cool-down')
    case 'recovery':
      return withZone('Recovery')
    case 'interval':
      return withZone('Interval')
    case 'ramp':
      return 'Ramp'
    case 'steady':
      return withZone('Steady')
  }
}

/** The row's title: the rider's name for the step, or one from its place. */
export const rowTitle = (row: OutlineRow): string => row.name ?? roleTitle(row)

/** The target as a share of FTP: "68%", or "Z1 → Z2 · 45 → 70%" for a ramp; null for a repeat and where no share is known. */
export function targetShareText(row: OutlineRow): string | null {
  const t = row.target
  if (t === null) return null
  if (!row.isRamp) return t.startPercent === null ? null : `${t.startPercent}%`
  const zones = t.startZone !== null && t.endZone !== null ? `Z${t.startZone} → Z${t.endZone}` : null
  const percents = t.startPercent !== null && t.endPercent !== null ? `${t.startPercent} → ${t.endPercent}%` : null
  const parts = [zones, percents].filter((part) => part !== null)
  return parts.length === 0 ? null : parts.join(' · ')
}

/** The target in watts: "178 W", or "131 → 197 W" for a ramp; null for a repeat and where the watts aren't known. */
export function targetWattsText(row: OutlineRow): string | null {
  const t = row.target
  if (t === null) return null
  if (!row.isRamp) return t.startWatts === null ? null : `${t.startWatts} W`
  return t.startWatts !== null && t.endWatts !== null ? `${t.startWatts} → ${t.endWatts} W` : null
}

/** "68% · 178 W", "Z1 → Z2 · 45 → 70% · 131 → 197 W", or what is known without an FTP; null for a repeat. */
export function targetLine(row: OutlineRow): string | null {
  if (row.target === null) return null
  return [targetShareText(row), targetWattsText(row)].filter((part) => part !== null).join(' · ')
}

/**
 * What one pass of a repeat holds, for the repeat's own row: "20:00 Z4 + 5:00 Z1". A step is its length
 * and, where it is known, the zone it ends in; a repeat inside it is "×3". Null for a row that isn't a repeat.
 */
export function repeatSummary(rows: readonly OutlineRow[], row: OutlineRow): string | null {
  if (row.role.kind !== 'repeat') return null
  const inside = rows.filter((other) => other.path.length === row.path.length + 1 && row.path.every((index, at) => other.path[at] === index))
  return inside
    .map((step) => {
      if (step.role.kind === 'repeat') return `×${step.role.times}`
      const zone = step.target?.endZone ?? null
      return zone === null ? clock(step.seconds) : `${clock(step.seconds)} Z${zone}`
    })
    .join(' + ')
}

// MARK: Phases

export type PhaseKind = 'warmUp' | 'work' | 'easy'

export interface Phase {
  readonly kind: PhaseKind
  readonly seconds: number
  /** The lowest and highest zone of the part's steps; null without a share of FTP. */
  readonly zones: { readonly low: number; readonly high: number } | null
}

/**
 * A workout's time split into the warm-up, the work and the easy riding (recovery between intervals
 * and the cool-down), each with the zones it spans. Time counts every repetition of a repeat, so the
 * parts add up to the workout's length. A part with no time is left out.
 */
export function workoutPhases(flat: FlattenedWorkout, rows: readonly OutlineRow[]): Phase[] {
  const roles = new Map<string, OutlineRow>()
  for (const row of rows) {
    const key = row.path.join(',')
    if (!roles.has(key)) roles.set(key, row)
  }
  const seconds: Record<PhaseKind, number> = { warmUp: 0, work: 0, easy: 0 }
  const zones: Partial<Record<PhaseKind, { low: number; high: number }>> = {}
  for (const step of flat.steps) {
    const row = roles.get(step.sourcePath.join(','))
    if (row === undefined) continue
    const kind: PhaseKind =
      row.role.kind === 'warmUp' ? 'warmUp' : row.role.kind === 'recovery' || row.role.kind === 'coolDown' ? 'easy' : 'work'
    seconds[kind] += step.seconds
    const start = row.target?.startZone
    const end = row.target?.endZone
    if (start != null && end != null) {
      const span = { low: Math.min(start, end), high: Math.max(start, end) }
      const known = zones[kind]
      zones[kind] = known === undefined ? span : { low: Math.min(known.low, span.low), high: Math.max(known.high, span.high) }
    }
  }
  return (['warmUp', 'work', 'easy'] as const).flatMap((kind) =>
    seconds[kind] > 0 ? [{ kind, seconds: seconds[kind], zones: zones[kind] ?? null }] : [],
  )
}

/** "Z2", or "Z1 → Z4" for a phase across zones; null without zones. */
export function phaseZonesText(phase: Phase): string | null {
  if (phase.zones === null) return null
  return phase.zones.low === phase.zones.high ? `Z${phase.zones.low}` : `Z${phase.zones.low} → Z${phase.zones.high}`
}

export const phaseTitle = (kind: PhaseKind): string => (kind === 'warmUp' ? 'Warm-up' : kind === 'work' ? 'Work' : 'Easy')
