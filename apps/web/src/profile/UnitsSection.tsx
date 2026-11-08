import { type UnitSystem, defaultUnit, unitOf, unitSystems, unitTitle } from '@openhammy/domain'
import { rowTint } from '../ui/colors'
import { TileIcon } from '../ui/TileIcon'
import { Footnote, Status } from './parts'
import { useProfileState, useProfileStore } from './profile-context'

/** Metric or imperial for weight and watts per kilo. Each rider chooses their own; until they do, the browser's region decides. */
export function UnitsSection({ riderName }: { riderName: string }) {
  const store = useProfileStore()
  const { details, saving } = useProfileState()
  const unit = unitOf(details, defaultUnit())
  return (
    <section className="card" aria-labelledby="units-title">
      <div className="card-title">
        <TileIcon glyph="ruler" color={rowTint.units} />
        <h2 id="units-title">Units</h2>
      </div>
      <div className="segmented" role="radiogroup" aria-labelledby="units-title">
        {unitSystems.map((option: UnitSystem) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={unit === option}
            disabled={saving}
            onClick={() => {
              if (unit !== option) void store.setUnit(option)
            }}
          >
            {unitTitle(option)}
          </button>
        ))}
      </div>
      <Status source="units" />
      <Footnote>
        Used for weight and watts per kilo. Kept with {riderName}’s profile and synced to the account, so each rider chooses their own.
      </Footnote>
    </section>
  )
}
