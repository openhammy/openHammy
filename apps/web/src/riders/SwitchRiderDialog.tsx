import { useAccountState, useStore } from '../app-context'
import { ActionSheet } from '../ui/sheet/ActionSheet'

/**
 * "Who's riding?" over the app, opened from the rider switcher: an action sheet of the household's
 * riders (iOS's from the bottom of the screen, Material's list in a bottom sheet, a small card on a
 * computer). The rider riding now is marked, and choosing them again changes nothing.
 */
export function SwitchRiderDialog() {
  const store = useStore()
  const { riders, activeRiderId } = useAccountState()

  return (
    <ActionSheet
      title="Who's riding?"
      actions={riders.map((rider) => ({
        label: rider.name,
        current: rider.id === activeRiderId,
        onSelect: () => store.chooseRider(rider.id),
      }))}
      onCancel={() => store.cancelSwitch()}
    />
  )
}
