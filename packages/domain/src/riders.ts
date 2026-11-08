// The riders on an account, ported from the app's ProfileRegistry
// (Sources/WorkoutDomain/Profile.swift). The database stores them as `profiles` rows: a slot of 1
// or 2 that is unique per account, and a name of 1 to 40 characters. The two-rider limit lives
// here as well as in the database, so no screen can offer a third.

export const MAXIMUM_RIDERS = 2
/** Counted in Unicode code points, as the database counts it, so a name accepted here is never refused there. */
export const MAXIMUM_NAME_LENGTH = 40

export type Slot = 1 | 2

export interface Rider {
  readonly id: string
  readonly slot: Slot
  readonly name: string
}

export type RiderErrorKind = 'emptyName' | 'nameTooLong' | 'nameTaken' | 'limitReached'

export class RiderError extends Error {
  readonly kind: RiderErrorKind

  constructor(kind: RiderErrorKind) {
    super(riderMessage(kind))
    this.name = 'RiderError'
    this.kind = kind
  }
}

export function riderMessage(kind: RiderErrorKind): string {
  switch (kind) {
    case 'emptyName':
      return 'A rider needs a name.'
    case 'nameTooLong':
      return `A rider name can have at most ${MAXIMUM_NAME_LENGTH} characters. An emoji or accented letter can count as more than one.`
    case 'nameTaken':
      return 'Another rider already has that name.'
    case 'limitReached':
      return `A household has room for ${MAXIMUM_RIDERS} riders, and both are in use.`
  }
}

/** Trimmed, non-empty and at most `MAXIMUM_NAME_LENGTH` code points. */
export function validatedName(name: string): string {
  const trimmed = name.trim()
  if (trimmed === '') throw new RiderError('emptyName')
  if (Array.from(trimmed).length > MAXIMUM_NAME_LENGTH) throw new RiderError('nameTooLong')
  return trimmed
}

/** Two names are the same rider when they differ only by case or accents. */
export function nameKey(name: string): string {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/**
 * `name` as it would be stored for the rider `exceptId` (a new one when absent), or the reason it
 * would be refused: blank, too long, or another rider's name. Lets a form explain a name before
 * anything is saved.
 */
export function checkedName(name: string, riders: readonly Rider[], exceptId?: string): string {
  const valid = validatedName(name)
  const key = nameKey(valid)
  if (riders.some((rider) => rider.id !== exceptId && nameKey(rider.name) === key)) {
    throw new RiderError('nameTaken')
  }
  return valid
}

export function sortedBySlot(riders: readonly Rider[]): Rider[] {
  return [...riders].sort((a, b) => a.slot - b.slot)
}

export function canAddRider(riders: readonly Rider[]): boolean {
  return riders.length < MAXIMUM_RIDERS
}

/** The lowest free slot, the one a new rider takes, or null when both are in use. */
export function freeSlot(riders: readonly Rider[]): Slot | null {
  const used = new Set(riders.map((rider) => rider.slot))
  if (!used.has(1)) return 1
  if (!used.has(2)) return 2
  return null
}

/** A new rider for `riders`, with its name checked and the free slot taken. */
export function newRider(name: string, riders: readonly Rider[], id: string): Rider {
  const slot = freeSlot(riders)
  if (slot === null) throw new RiderError('limitReached')
  return { id, slot, name: checkedName(name, riders) }
}

/** Reads a `profiles` row; null when it is not a rider this app understands. */
export function riderFromRow(row: unknown): Rider | null {
  if (typeof row !== 'object' || row === null) return null
  const { id, slot, name } = row as Record<string, unknown>
  if (typeof id !== 'string' || typeof name !== 'string') return null
  if (slot !== 1 && slot !== 2) return null
  return { id, slot, name }
}
