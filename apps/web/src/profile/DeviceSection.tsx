import { rowTint } from '../ui/colors'
import { InsetSection, Row } from '../ui/controls/InsetList'
import { Switch } from '../ui/controls/Switch'
import { TileIcon } from '../ui/TileIcon'
import { useKeepScreenAwake } from '../system/deviceSettings'

/**
 * This device: what belongs to this browser alone (kept in its own storage, not with the household or a
 * rider). Keep screen awake is on unless it is turned off: the page asks the browser's Screen Wake Lock for
 * the screen while the app is open. A ride keeps the screen on whatever this says.
 */
export function DeviceSection() {
  const [on, setOn] = useKeepScreenAwake()
  return (
    <InsetSection header="This device" footer="The ride screen always stays awake.">
      <Row
        title="Keep screen awake"
        subtitle="Asks the browser not to dim or lock the screen while openHammy is open. Browsers without a Screen Wake Lock ignore it."
        leading={<TileIcon glyph="bolt" color={rowTint.power} />}
        trailing={<Switch label="Keep screen awake" checked={on} onChange={setOn} />}
      />
    </InsetSection>
  )
}
