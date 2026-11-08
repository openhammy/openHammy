import { useAccountState, useStore } from '../app-context'
import { Sheet } from '../ui/sheet/Sheet'
import { RiderChoices } from './RiderPages'

/** "Who's riding?" over the app, opened from the rider switcher: a sheet of the household's riders. */
export function SwitchRiderDialog() {
  const store = useStore()
  const { riders, preselectedRiderId } = useAccountState()
  const cancel = (): void => store.cancelSwitch()

  return (
    <Sheet title="Who's riding?" onClose={cancel} closeButton={false} initialFocus="first" bodyClassName="dialog-stacked">
      <RiderChoices riders={riders} preselected={preselectedRiderId} onChoose={(id) => store.chooseRider(id)} />
      <button type="button" className="btn btn-ghost btn-small" onClick={cancel}>
        Cancel
      </button>
    </Sheet>
  )
}
