// Which ride History's wide pane shows. The rides are the saved ones in the order the list draws them, newest first;
// the selection is the ride the rider chose, if they chose one.

/** The ride the pane shows: the chosen one while it is still saved, otherwise the most recent ride, and null only with no rides at all. */
export function shownRide<ID>(selected: ID | null, rides: readonly ID[]): ID | null {
  if (selected !== null && rides.includes(selected)) return selected
  return rides[0] ?? null
}

/**
 * The selection once the list changed from `old` to `next`. A ride that is still there stays selected. A ride that is gone is replaced by
 * the one that now sits where it was, the next older ride, or the last ride when it was the oldest; null when no rides are left. Nothing
 * chosen stays nothing chosen: the pane follows the most recent ride by itself.
 */
export function settledRide<ID>(selected: ID | null, old: readonly ID[], next: readonly ID[]): ID | null {
  if (selected === null || next.includes(selected)) return selected
  const position = old.indexOf(selected)
  if (position < 0) return null
  return next[position] ?? next[next.length - 1] ?? null
}
