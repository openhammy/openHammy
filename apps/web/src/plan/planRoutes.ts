// The Plan's addresses. The Plan page owns every path under /plan:
//   /plan                        the week or month (the rider's last choice)
//   /plan?day=2026-10-12         the week or month holding that day
//   /plan/workout/<entry id>     a planned workout

import { type PlanDay, type PlanViewMode, parsePlanDay, weekStartOf } from '@openhammy/domain'

export type PlanRoute = { readonly kind: 'list' } | { readonly kind: 'workout'; readonly id: string }

const decode = (part: string): string => {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

export function parsePlanPath(pathname: string): PlanRoute {
  const parts = pathname.split('/').filter((part) => part !== '').map(decode)
  if (parts[0] === 'plan' && parts[1] === 'workout' && parts[2] !== undefined) return { kind: 'workout', id: parts[2] }
  return { kind: 'list' }
}

/** The day a `?day=` query names, or null. */
export function planDayFromSearch(search: string): PlanDay | null {
  const value = new URLSearchParams(search).get('day')
  return value === null ? null : parsePlanDay(value)
}

/** The Plan on the week (or month) holding `day`; the current one without a day. */
export function planPath(day?: PlanDay): string {
  return day === undefined ? '/plan' : `/plan?day=${day}`
}

/** The address the Plan writes for the week (or month) holding `day`: plain /plan for the current week. */
export function planListPath(day: PlanDay, today: PlanDay, mode: PlanViewMode): string {
  return planPath(mode === 'week' && weekStartOf(day) === weekStartOf(today) ? undefined : day)
}

/** The phone's Plan on `day`: its week with that day chosen, which is today's own plain /plan. */
export function phonePlanPath(day: PlanDay, today: PlanDay): string {
  return day === today ? planPath() : planPath(day)
}

/**
 * Where a planned workout's Back goes: the Plan address it was opened from (`previous`) when that shows
 * the workout's week (or month), so Back is the browser's own; otherwise the Plan's address for its day.
 */
export function planBackPath(day: PlanDay, previous: string | undefined, today: PlanDay, mode: PlanViewMode): string {
  if (previous !== undefined) {
    const [pathname = '', search = ''] = previous.split('?')
    if (pathname === '/plan') {
      const shown = planDayFromSearch(search) ?? today
      if (mode === 'week' ? weekStartOf(shown) === weekStartOf(day) : shown.slice(0, 7) === day.slice(0, 7)) return previous
    }
  }
  return planListPath(day, today, mode)
}

export const plannedWorkoutPath = (entryId: string): string => `/plan/workout/${encodeURIComponent(entryId)}`
