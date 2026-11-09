// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ActionSheet } from './ActionSheet'
import { Alert } from './Alert'
import { Menu } from './Menu'
import { Sheet } from './Sheet'

const matchMedia = window.matchMedia

/** Pretends the window is a phone (the compact layout), where a sheet has a grabber to drag. */
function compactWindow(): void {
  window.matchMedia = ((query: string) => ({ matches: query.includes('max-width'), media: query })) as unknown as typeof window.matchMedia
}

beforeEach(() => {
  window.history.replaceState(null, '', '/plan')
  delete document.documentElement.dataset['platform']
})

afterEach(() => {
  cleanup()
  window.matchMedia = matchMedia
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function Opener({ dirty = false, detents }: { dirty?: boolean; detents?: readonly ('medium' | 'large')[] }) {
  const [open, setOpen] = useState(false)
  const [closed, setClosed] = useState(0)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <output data-testid="closed">{closed}</output>
      {open && (
        <Sheet
          title="Add a workout"
          subtitle="Monday 12 October"
          dirty={dirty}
          {...(detents === undefined ? {} : { detents })}
          onClose={() => {
            setOpen(false)
            setClosed((count) => count + 1)
          }}
        >
          <button type="button">Add 2×20 Threshold</button>
        </Sheet>
      )}
    </>
  )
}

const open = () => fireEvent.click(screen.getByRole('button', { name: 'Open' }))
const sheet = () => screen.getByRole('dialog', { name: 'Add a workout' })

describe('Sheet', () => {
  it('is a modal dialog named by its title, opened with showModal where the browser has it', () => {
    const showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    })
    HTMLDialogElement.prototype.showModal = showModal
    try {
      render(<Opener />)
      open()
      expect(showModal).toHaveBeenCalledTimes(1)
      expect(sheet().getAttribute('aria-modal')).toBe('true')
      expect(within(sheet()).getByText('Monday 12 October')).toBeTruthy()
      expect(within(sheet()).getByRole('button', { name: 'Add 2×20 Threshold' })).toBeTruthy()
    } finally {
      delete (HTMLDialogElement.prototype as { showModal?: unknown }).showModal
    }
  })

  it('closes with its Close button, Escape or a tap outside, and gives focus back', () => {
    render(<Opener />)
    const opener = screen.getByRole('button', { name: 'Open' })
    opener.focus()
    open()
    expect(document.activeElement).not.toBe(opener)
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)

    open()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()

    open()
    fireEvent.click(sheet().querySelector('[aria-hidden="true"]')!)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByTestId('closed').textContent).toBe('3')
  })

  it('turns the browser’s own close request (Escape, Android’s back on a dialog) into a close', () => {
    render(<Opener />)
    open()
    const cancel = new Event('cancel', { cancelable: true })
    fireEvent(sheet(), cancel)
    expect(cancel.defaultPrevented).toBe(true)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('asks before closing with unsaved changes, and stays open on Keep editing', () => {
    render(<Opener dirty />)
    open()
    fireEvent.keyDown(window, { key: 'Escape' })
    const ask = screen.getByRole('alertdialog', { name: 'Discard your changes?' })
    // Escape answers the question on top, not the sheet under it.
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(sheet()).toBeTruthy()

    fireEvent.click(sheet().querySelector('[aria-hidden="true"]')!)
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Keep editing' }))
    expect(sheet()).toBeTruthy()
    expect(ask.isConnected).toBe(false)

    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Discard changes' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('closes when its grabber is dragged down far enough on a phone', () => {
    vi.useFakeTimers()
    compactWindow()
    render(<Opener />)
    open()
    const handle = sheet().querySelector('header')!.parentElement!
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientY: 100 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 180 })
    const panel = handle.parentElement!
    expect(panel.style.transform).toBe('translateY(80px)')
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 400 })
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 400 })
    act(() => vi.advanceTimersByTime(250))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('springs back from a short drag, and asks first when dragged away with unsaved changes', () => {
    vi.useFakeTimers()
    compactWindow()
    render(<Opener dirty />)
    open()
    const handle = sheet().querySelector('header')!.parentElement!
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientY: 100 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 140 })
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 140 })
    act(() => vi.advanceTimersByTime(250))
    expect(handle.parentElement!.style.transform).toBe('')
    expect(screen.queryByRole('alertdialog')).toBeNull()

    fireEvent.pointerDown(handle, { pointerId: 2, button: 0, clientY: 100 })
    fireEvent.pointerMove(handle, { pointerId: 2, clientY: 500 })
    fireEvent.pointerUp(handle, { pointerId: 2, clientY: 500 })
    act(() => vi.advanceTimersByTime(250))
    expect(screen.getByRole('alertdialog', { name: 'Discard your changes?' })).toBeTruthy()
    expect(sheet()).toBeTruthy()
  })

  it('moves between its detents on a phone', () => {
    compactWindow()
    render(<Opener detents={['medium', 'large']} />)
    open()
    const handle = sheet().querySelector('header')!.parentElement!
    const panel = handle.parentElement!
    expect(panel.dataset['detent']).toBe('medium')
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientY: 400 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 300 })
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 300 })
    expect(panel.dataset['detent']).toBe('large')
    fireEvent.pointerDown(handle, { pointerId: 2, button: 0, clientY: 100 })
    fireEvent.pointerMove(handle, { pointerId: 2, clientY: 300 })
    fireEvent.pointerUp(handle, { pointerId: 2, clientY: 300 })
    expect(panel.dataset['detent']).toBe('medium')
    expect(sheet()).toBeTruthy()
  })

  it('has no drag at regular widths', () => {
    render(<Opener />)
    open()
    const handle = sheet().querySelector('header')!.parentElement!
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientY: 100 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 600 })
    expect(handle.parentElement!.style.transform).toBe('')
  })
})

describe('Android’s back', () => {
  beforeEach(() => {
    document.documentElement.dataset['platform'] = 'android'
  })

  it('closes the sheet through the entry it added to the history', async () => {
    render(<Opener />)
    const entries = window.history.length
    open()
    expect(window.history.length).toBe(entries + 1)
    expect(window.history.state?.openhammy?.sheet).toMatch(/^sheet-/u)
    expect(window.location.pathname).toBe('/plan')
    await act(async () => {
      window.history.back()
      await new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(window.location.pathname).toBe('/plan')
  })

  it('takes its entry back off when the sheet is closed another way', async () => {
    render(<Opener />)
    open()
    expect(window.history.state?.openhammy?.sheet).toBeDefined()
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(window.history.state?.openhammy?.sheet).toBeUndefined())
  })

  it('keeps the sheet, and its entry, when back is answered with Keep editing', async () => {
    render(<Opener dirty />)
    open()
    const key = window.history.state?.openhammy?.sheet as string
    await act(async () => {
      window.history.back()
      await new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
    })
    const ask = screen.getByRole('alertdialog', { name: 'Discard your changes?' })
    expect(sheet()).toBeTruthy()
    fireEvent.click(within(ask).getByRole('button', { name: 'Keep editing' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(window.history.state?.openhammy).toMatchObject({ index: 1, sheet: key }))
  })

  it('asks again on a second back after Keep editing, and Discard takes every entry off', async () => {
    render(<Opener dirty />)
    open()
    const key = window.history.state?.openhammy?.sheet as string
    const back = async (): Promise<void> => {
      await act(async () => {
        window.history.back()
        await new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
      })
    }
    await back()
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Keep editing' }))
    await waitFor(() => expect(window.history.state?.openhammy).toMatchObject({ index: 1, sheet: key }))
    await back()
    const ask = screen.getByRole('alertdialog', { name: 'Discard your changes?' })
    expect(window.history.state?.openhammy).toMatchObject({ index: 2 })
    fireEvent.click(within(ask).getByRole('button', { name: 'Discard changes' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(window.history.state?.openhammy).toBeUndefined())
  })

  it('takes both entries off when the sheet and its question close together', async () => {
    render(<Opener dirty />)
    open()
    fireEvent.keyDown(window, { key: 'Escape' })
    const ask = screen.getByRole('alertdialog', { name: 'Discard your changes?' })
    expect(window.history.state?.openhammy).toMatchObject({ index: 2 })
    fireEvent.click(within(ask).getByRole('button', { name: 'Discard changes' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(window.history.state?.openhammy).toBeUndefined())
    expect(window.location.pathname).toBe('/plan')
  })
})

describe('Alert', () => {
  function Ask({ onConfirm, busy = false }: { onConfirm: () => void; busy?: boolean }) {
    const [open, setOpen] = useState(true)
    return open ? (
      <Alert title="Delete this ride?" confirmLabel="Delete Ride" busyLabel="Deleting…" busy={busy} destructive onConfirm={onConfirm} onCancel={() => setOpen(false)}>
        <p>It can’t be undone.</p>
      </Alert>
    ) : null
  }

  it('is an alert dialog with its message, and the safe button has focus', () => {
    render(<Ask onConfirm={() => undefined} />)
    const alert = screen.getByRole('alertdialog', { name: 'Delete this ride?' })
    expect(alert.getAttribute('aria-describedby')).toBe(within(alert).getByText('It can’t be undone.').parentElement!.id)
    expect(document.activeElement).toBe(within(alert).getByRole('button', { name: 'Cancel' }))
  })

  it('confirms with a tap on the motor on Android', () => {
    document.documentElement.dataset['platform'] = 'android'
    const vibrate = vi.fn()
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate })
    const onConfirm = vi.fn()
    render(<Ask onConfirm={onConfirm} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete Ride' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(vibrate).toHaveBeenCalled()
  })

  it('answers no to Escape and a tap outside', () => {
    render(<Ask onConfirm={() => undefined} />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    cleanup()
    render(<Ask onConfirm={() => undefined} />)
    fireEvent.click(screen.getByRole('alertdialog').querySelector('[aria-hidden="true"]')!)
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('shows its busy label and holds its buttons while busy', () => {
    render(<Ask onConfirm={() => undefined} busy />)
    expect((screen.getByRole('button', { name: 'Deleting…' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('ActionSheet', () => {
  it('offers its actions and Cancel, and closes on Escape', () => {
    const remove = vi.fn()
    const onCancel = vi.fn()
    render(
      <ActionSheet
        title="Monday's workout"
        actions={[
          { label: 'Move to…', onSelect: () => undefined },
          { label: 'Delete', destructive: true, onSelect: remove },
        ]}
        onCancel={onCancel}
      />,
    )
    const sheet = screen.getByRole('dialog', { name: "Monday's workout" })
    expect(within(sheet).getAllByRole('button').map((button) => button.textContent)).toEqual(['Move to…', 'Delete', 'Cancel'])
    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete' }))
    expect(remove).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})

describe('ActionSheet, a current choice', () => {
  it('marks the choice that holds now and reads it out as current', () => {
    render(
      <ActionSheet
        title="Who's riding?"
        actions={[
          { label: 'Anna', current: true, onSelect: () => undefined },
          { label: 'Ben', onSelect: () => undefined },
        ]}
        onCancel={() => undefined}
      />,
    )
    const sheet = screen.getByRole('dialog', { name: "Who's riding?" })
    expect(within(sheet).getByRole('button', { name: 'Anna' }).getAttribute('aria-current')).toBe('true')
    expect(within(sheet).getByRole('button', { name: 'Anna' }).querySelector('svg')).not.toBeNull()
    expect(within(sheet).getByRole('button', { name: 'Ben' }).getAttribute('aria-current')).toBeNull()
  })
})

describe('Menu', () => {
  function Focus() {
    const [focus, setFocus] = useState('All')
    return (
      <>
        <Menu
          label="Focus"
          items={['All', 'Endurance', 'Threshold'].map((option) => ({ label: option, checked: option === focus, onSelect: () => setFocus(option) }))}
        >
          Focus: {focus}
        </Menu>
        <output data-testid="focus">{focus}</output>
      </>
    )
  }

  it('opens from its button, moves with the arrow keys and closes on a choice', () => {
    render(<Focus />)
    const button = screen.getByRole('button', { name: 'Focus: All' })
    expect(button.getAttribute('aria-haspopup')).toBe('menu')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('menu')).toBeNull()

    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    const menu = screen.getByRole('menu', { name: 'Focus' })
    const items = within(menu).getAllByRole('menuitemradio')
    expect(items.map((item) => item.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false'])
    expect(document.activeElement).toBe(items[0])
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(items[1])
    fireEvent.keyDown(menu, { key: 'ArrowUp' })
    fireEvent.keyDown(menu, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(items[2])

    fireEvent.click(items[2]!)
    expect(screen.getByTestId('focus').textContent).toBe('Threshold')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Focus: Threshold' }))
  })

  it('closes on Escape before anything under it, and gives focus back', () => {
    const onClose = vi.fn()
    render(
      <Sheet title="Filters" onClose={onClose}>
        <Focus />
      </Sheet>,
    )
    const button = screen.getByRole('button', { name: 'Focus: All' })
    fireEvent.click(button)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(button)
  })
})
