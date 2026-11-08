// A ride whose session ended without saving (the tab was closed or crashed mid-ride) is offered at
// the next visit, never resumed: save what was recorded as a partial ride, or discard it. Ported
// from the Swift RideRecovery.

export interface RecoveryRider {
  readonly id: string
  readonly name: string
}

/**
 * The ride offered: the rider riding now first, then the other. It is named by its rider only when
 * two riders share the device. Swift sorts with `left.id == active`, which puts the active rider
 * first and keeps the others in their order.
 */
function offer<Ride>(
  riders: readonly RecoveryRider[],
  active: string | null | undefined,
  pending: (rider: string) => Ride | undefined,
): { ride: Ride; rider: string; ownerName: string | undefined } | undefined {
  const ordered = [...riders.filter((rider) => rider.id === active), ...riders.filter((rider) => rider.id !== active)]
  for (const rider of ordered) {
    const ride = pending(rider.id)
    if (ride !== undefined) return { ride, rider: rider.id, ownerName: riders.length > 1 ? rider.name : undefined }
  }
  return undefined
}

/** "The session for Endurance 60 was interrupted. …" */
function explanation(workoutName: string): string {
  return `The session for ${workoutName} was interrupted. The workout can’t be resumed, but the ride data recorded so far can be saved.`
}

/** What saving it does, and that a simulated ride recorded no readings. */
function note(simulated: boolean): string {
  return `Saved as a partial ride.${simulated ? ' Simulated ride: no power, cadence or heart rate was recorded.' : ''}`
}

export const RideRecovery = { offer, explanation, note }
