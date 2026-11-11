// Which sensor tiles the phone's ride board draws. Hammy's board has a row for each of cadence, heart
// rate, W/kg and calories; on the web a row with nothing to show and nothing on the way (no cadence
// source, no strap, no weight) only says so, and the board has no height to spare, so it is left out.
// Presentation only: what each tile reads comes from the ride model, and nothing here touches the ride.

import type { RideModel, SensorTile } from './rideModel'

export type SensorTileKey = 'cadence' | 'heartRate' | 'wattsPerKilogram' | 'calories'

/** The notes (`RideBoard.cadenceNote`, `heartRateNote`, `weightNote`) that say a source is missing altogether, as against a reading that has not come yet. */
const missingNotes = { cadence: 'No sensor', heartRate: 'No strap', wattsPerKilogram: 'No weight' } as const

/** A tile with a reading is drawn; so is one whose source is there but silent ("No reading", or a weight without power yet). */
function drawn(tile: SensorTile, missing: string | undefined): boolean {
  return tile.value !== null || (missing !== undefined && tile.note !== missing)
}

/**
 * The tiles to draw, in the board's order. Calories is drawn once the ride has carried power, as the other
 * tiles are once they have something: the board never shows a placeholder where a figure should be.
 */
export function visibleSensorTiles(model: Pick<RideModel, SensorTileKey>): readonly SensorTileKey[] {
  const keys: SensorTileKey[] = []
  if (drawn(model.cadence, missingNotes.cadence)) keys.push('cadence')
  if (drawn(model.heartRate, missingNotes.heartRate)) keys.push('heartRate')
  if (drawn(model.wattsPerKilogram, missingNotes.wattsPerKilogram)) keys.push('wattsPerKilogram')
  if (drawn(model.calories, undefined)) keys.push('calories')
  return keys
}

/** The state card's "next" line split into the step's name and the rest ("0:30 · 175 W"), so the board can stack them rather than let the line wrap in the middle of a figure. */
export function splitNext(next: string): { readonly name: string; readonly detail: string | null } {
  const [name = '', ...rest] = next.split(' · ')
  return { name, detail: rest.length === 0 ? null : rest.join(' · ') }
}
