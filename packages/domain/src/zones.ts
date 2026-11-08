// Profile's wording around the power zones of `powerZones.ts`, as the app's zone table shows them.
import { zoneWattsText } from './powerZones'

/** A zone's watts at the current FTP, such as "138–187 W", or "FTP not entered". */
export function zoneRowWatts(zone: number, ftpWatts: number | null): string {
  return ftpWatts === null ? 'FTP not entered' : zoneWattsText(zone, ftpWatts)
}

/** "Coggan zones · FTP 250 W", or "Coggan zones" without an FTP. */
export function zonesHeader(ftpWatts: number | null): string {
  return ftpWatts === null ? 'Coggan zones' : `Coggan zones · FTP ${ftpWatts} W`
}
