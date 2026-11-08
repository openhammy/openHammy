import { useEffect, useRef } from 'react'
import { useAccountState, useStore } from '../app-context'
import { RiderChoices } from './RiderPages'

/** "Who's riding?" over the app, opened from the shell's rider switcher. */
export function SwitchRiderDialog() {
  const store = useStore()
  const { riders, preselectedRiderId } = useAccountState()
  const dialog = useRef<HTMLDivElement>(null)

  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>('button')?.focus()
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') store.cancelSwitch()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [store])

  return (
    <div className="scrim" onClick={() => store.cancelSwitch()}>
      <div
        ref={dialog}
        className="dialog dialog-stacked"
        role="dialog"
        aria-modal="true"
        aria-labelledby="switch-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="switch-title">Who&apos;s riding?</h2>
        <RiderChoices riders={riders} preselected={preselectedRiderId} onChoose={(id) => store.chooseRider(id)} />
        <button type="button" className="btn btn-ghost btn-small" onClick={() => store.cancelSwitch()}>
          Cancel
        </button>
      </div>
    </div>
  )
}
