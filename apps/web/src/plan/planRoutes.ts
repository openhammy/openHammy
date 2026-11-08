// The Plan's addresses. The Plan page owns every path under /plan:
//   /plan                        the week or month (the rider's last choice)
//   /plan?day=2026-10-12         the week or month holding that day
//   /plan/workout/<entry id>     a planned workout

import { type PlanDay, parsePlanDay } from '@openhammy/domain'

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

export const plannedWorkoutPath = (entryId: string): string => `/plan/workout/${encodeURIComponent(entryId)}`
