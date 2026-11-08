import { type Rider, sortedBySlot } from './riders'

/** Who is signed in: the household. It has one login, a password; the riders in it have none of their own. */
export interface AccountIdentity {
  readonly id: string
}

/** What happens to a signed-in account's riders next. */
export type RiderSelection =
  /** The account has no rider: ask for the first one. */
  | { readonly kind: 'createFirst' }
  /** Two riders and no valid choice remembered: ask "Who's riding?". */
  | { readonly kind: 'choose'; readonly riders: Rider[]; readonly preselected: string | null }
  /** One rider, or a remembered choice that is still valid. */
  | { readonly kind: 'ready'; readonly riders: Rider[]; readonly active: Rider }

/**
 * Decides who is riding. `remembered` is the id this browser last used for the account.
 * `askWithTwo` asks "Who's riding?" even when a choice is remembered, as after a fresh sign-in.
 */
export function selectRider(
  riders: readonly Rider[],
  remembered: string | null,
  askWithTwo = false,
): RiderSelection {
  const sorted = sortedBySlot(riders)
  const first = sorted[0]
  if (first === undefined) return { kind: 'createFirst' }
  const rememberedRider = sorted.find((rider) => rider.id === remembered)
  if (sorted.length === 1) return { kind: 'ready', riders: sorted, active: first }
  if (rememberedRider !== undefined && !askWithTwo) {
    return { kind: 'ready', riders: sorted, active: rememberedRider }
  }
  return { kind: 'choose', riders: sorted, preselected: rememberedRider?.id ?? null }
}

/** The letter an avatar shows for a rider. */
export function initial(name: string): string {
  const first = Array.from(name.trim())[0]
  return first === undefined ? '?' : first.toLocaleUpperCase()
}
