// The rider's seven power zones: the fixed Coggan shares of FTP. A port of `PowerZones.swift`. Zones
// are never edited by the rider, so they always follow the current FTP. Zone `n` runs up to and
// including its upper boundary, and zone 7 has no upper limit.

export const zoneCount = 7
/** Percent of FTP at the top of zones 1 to 6. */
export const cogganUpperPercents: readonly number[] = [55, 75, 90, 105, 120, 150]
export const zoneNames: readonly string[] = [
  'Active recovery',
  'Endurance',
  'Tempo',
  'Threshold',
  'VO₂ max',
  'Anaerobic',
  'Neuromuscular',
]

/** The zone colours, Z1 first: the app's Zone1…Zone7 colour set (light appearance). */
export const zoneColors: readonly string[] = ['#8e8e93', '#007aff', '#34c759', '#ffcc00', '#ff9500', '#ff3b30', '#af52de']

/** Zone 1...7 for a power relative to FTP (1.0 is FTP). A boundary belongs to the zone below it. */
export function zoneForRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return ratio > 0 ? zoneCount : 1
  const percent = ratio * 100
  const index = cogganUpperPercents.findIndex((upper) => percent <= upper + 1e-9)
  return index < 0 ? zoneCount : index + 1
}

/** Zone for a measured or target power, or null without a usable FTP. */
export function zoneForWatts(watts: number, ftpWatts: number): number | null {
  if (!Number.isFinite(watts) || watts < 0 || !Number.isFinite(ftpWatts) || ftpWatts <= 0) return null
  return zoneForRatio(watts / ftpWatts)
}

export function zoneName(zone: number): string {
  return zoneNames[zone - 1] ?? `Zone ${zone}`
}

/** First and last whole percent of FTP in `zone`; the last of zone 7 is null (no upper limit). */
export function zonePercentRange(zone: number): { first: number; last: number | null } {
  if (!Number.isInteger(zone) || zone < 1 || zone > zoneCount) throw new RangeError('zone out of range')
  const first = zone === 1 ? 0 : cogganUpperPercents[zone - 2]! + 1
  return { first, last: zone === zoneCount ? null : cogganUpperPercents[zone - 1]! }
}

/** "56–75%", "0–55%" or "above 150%". */
export function zonePercentText(zone: number): string {
  const { first, last } = zonePercentRange(zone)
  return last === null ? `above ${cogganUpperPercents[cogganUpperPercents.length - 1]}%` : `${first}–${last}%`
}

/** "138–187 W", "0–137 W" or "above 375 W" for an FTP in watts. */
export function zoneWattsText(zone: number, ftpWatts: number): string {
  const { first, last } = zonePercentRange(zone)
  const watts = (percent: number): number => Math.floor((ftpWatts * percent) / 100)
  if (last === null) return `above ${watts(cogganUpperPercents[cogganUpperPercents.length - 1]!)} W`
  const from = zone === 1 ? 0 : watts(first - 1) + 1
  return `${from}–${watts(last)} W`
}

/** "Z2 · Endurance". */
export const zoneRowTitle = (zone: number): string => `Z${zone} · ${zoneName(zone)}`
