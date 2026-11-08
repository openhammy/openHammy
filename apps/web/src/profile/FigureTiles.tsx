import { currentFtp, currentWeight, defaultUnit, figures, unitOf } from '@openhammy/domain'
import { useProfileState } from './profile-context'

/** FTP, weight and W/kg side by side: "—" for what wasn't entered, and W/kg only from both. */
export function FigureTiles() {
  const { details, ftp } = useProfileState()
  const shown = figures(currentFtp(ftp)?.watts ?? null, currentWeight(details)?.kilograms ?? null, unitOf(details, defaultUnit()))
  const tiles = [
    { label: 'FTP', value: shown.ftp, unit: shown.ftp === null ? null : 'W', id: 'ftp' },
    { label: 'Weight', value: shown.weight, unit: shown.weightUnit, id: 'weight' },
    { label: 'W/kg', value: shown.wattsPerKilogram, unit: null, id: 'wkg' },
  ]
  return (
    <ul className="figures" aria-label="Your figures">
      {tiles.map((tile) => (
        <li key={tile.id} data-testid={`figure-${tile.id}`}>
          <span className="figure-label">{tile.label}</span>
          <b className="figure-value">
            {tile.value ?? '—'}
            {tile.value !== null && tile.unit !== null && <small> {tile.unit}</small>}
          </b>
        </li>
      ))}
    </ul>
  )
}
