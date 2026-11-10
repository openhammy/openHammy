import { type UnitSystem, defaultUnit, unitOf, unitSystems, unitTitle } from '@openhammy/domain'
import { rowTint } from '../ui/colors'
import { SegmentedControl } from '../ui/controls/SegmentedControl'
import { TileIcon } from '../ui/TileIcon'
import { Footnote, Status } from './parts'
import { useProfileState, useProfileStore } from './profile-context'
import { useDesktop } from '../ui/useMediaQuery'

/** Metric or imperial for weight and watts per kilo. Each rider chooses their own; until they do, the browser's region decides. */
export function UnitsSection({ riderName }: { riderName: string }) {
  const store = useProfileStore()
  const { details, saving } = useProfileState()
  const unit = unitOf(details, defaultUnit())
  const desktop = useDesktop()
  return (
    <section className="card" aria-labelledby="units-title">
      <div className="card-title">
        <TileIcon glyph="ruler" color={rowTint.units} />
        <h2 id="units-title">Units</h2>
      </div>
      <div className="entry-row">
      {/* On a computer the control sits at the end of a row, so the row says what it sets. */}
      {desktop && <span className="entry-label">Weight and watts per kilo</span>}
      <SegmentedControl
        labelledBy="units-title"
        segments={unitSystems.map((option: UnitSystem) => ({ value: option, label: unitTitle(option) }))}
        value={unit}
        disabled={saving}
        onChange={(option) => void store.setUnit(option)}
      />
      <Status source="units" />
      <Footnote>
        {desktop
          ? `Kept with ${riderName}’s profile and synced to the account, so each rider chooses their own.`
          : `Used for weight and watts per kilo. Kept with ${riderName}’s profile and synced to the account, so each rider chooses their own.`}
      </Footnote>
      </div>
    </section>
  )
}
