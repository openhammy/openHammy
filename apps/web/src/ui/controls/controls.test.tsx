// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Button } from './Button'
import { FilterMenu } from './FilterMenu'
import { InsetSection, Row } from './InsetList'
import { SegmentedControl } from './SegmentedControl'
import { Switch } from './Switch'
import { TextField } from './TextField'
import { restsOpen, rowOffset } from './swipe'

afterEach(() => {
  cleanup()
  delete document.documentElement.dataset['platform']
})

describe('swipe rules', () => {
  const width = 152

  it('follow the finger, and resist past either end', () => {
    expect(rowOffset(-60, false, width)).toBe(-60)
    expect(rowOffset(40, false, width)).toBe(10)
    expect(rowOffset(-232, false, width)).toBe(-172)
    expect(rowOffset(60, true, width)).toBe(-92)
  })

  it('rest open past half the actions, or on a flick left', () => {
    expect(restsOpen(-80, 0, width)).toBe(true)
    expect(restsOpen(-70, 0, width)).toBe(false)
    expect(restsOpen(-20, -0.6, width)).toBe(true)
    expect(restsOpen(-140, 0.6, width)).toBe(false)
  })
})

describe('SegmentedControl as tabs', () => {
  it('is a tab list whose tabs say which is selected, and the arrow keys move the choice', () => {
    const onChange = vi.fn()
    render(
      <SegmentedControl
        kind="tabs"
        wide
        label="Library sections"
        segments={[
          { value: 'curated', label: 'Curated' },
          { value: 'mine', label: 'My workouts · 2' },
        ]}
        value="curated"
        onChange={onChange}
      />,
    )
    const list = screen.getByRole('tablist', { name: 'Library sections' })
    const tabs = within(list).getAllByRole('tab')
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false'])
    expect(tabs[0]!.hasAttribute('aria-checked')).toBe(false)
    fireEvent.keyDown(list, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenCalledWith('mine')
    fireEvent.click(screen.getByRole('tab', { name: 'My workouts · 2' }))
    expect(onChange).toHaveBeenCalledTimes(2)
  })
})

describe('InsetSection and Row', () => {
  it('lists rows under a header, with links and buttons that open something', () => {
    const onSelect = vi.fn()
    render(
      <InsetSection header="Training" footer="Used for zones.">
        <Row title="FTP" detail="250 W" href="/profile/ftp" />
        <Row title="Heart rate" onSelect={onSelect} />
        <Row title="Units" trailing={<Switch label="Metric" checked onChange={() => undefined} />} />
      </InsetSection>,
    )
    const section = screen.getByRole('region', { name: 'Training' })
    expect(within(section).getAllByRole('listitem')).toHaveLength(3)
    expect(within(section).getByRole('link', { name: /FTP\s*250 W/u }).getAttribute('href')).toBe('/profile/ftp')
    fireEvent.click(within(section).getByRole('button', { name: 'Heart rate' }))
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(within(section).getByRole('switch', { name: 'Metric' })).toBeTruthy()
    expect(within(section).getByText('Used for zones.')).toBeTruthy()
  })

  function Day({ onDelete }: { onDelete: () => void }) {
    return (
      <InsetSection>
        <Row
          title="2×20 Threshold"
          subtitle="Monday"
          actions={[
            { label: 'Move', onSelect: () => undefined },
            { label: 'Delete', destructive: true, onSelect: onDelete },
          ]}
        />
      </InsetSection>
    )
  }

  it('draws a destructive row without a chevron, its title in the destructive colour', () => {
    const onSelect = vi.fn()
    render(
      <InsetSection>
        <Row title="Units" href="/profile/units" />
        <Row title="Sign out" destructive onSelect={onSelect} />
      </InsetSection>,
    )
    const signOut = screen.getByRole('button', { name: 'Sign out' })
    expect(signOut.querySelector('svg')).toBeNull()
    expect(screen.getByRole('link', { name: 'Units' }).querySelector('svg')).not.toBeNull()
    expect(signOut.querySelector('span span')?.className).toMatch(/titleDanger/u)
    fireEvent.click(signOut)
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  it('shows its swipe actions after a swipe left, and closes them on a tap', () => {
    const onDelete = vi.fn()
    render(<Day onDelete={onDelete} />)
    const row = screen.getByRole('listitem')
    const content = row.lastElementChild as HTMLElement
    const tray = row.firstElementChild as HTMLElement
    Object.defineProperty(tray, 'offsetWidth', { configurable: true, value: 152 })
    fireEvent.touchStart(content, { touches: [{ clientX: 300, clientY: 20 }] })
    fireEvent.touchMove(content, { touches: [{ clientX: 260, clientY: 22 }] })
    expect(content.style.transform).toBe('translateX(-40px)')
    fireEvent.touchMove(content, { touches: [{ clientX: 190, clientY: 22 }] })
    fireEvent.touchEnd(content, { touches: [] })
    expect(row.hasAttribute('data-open')).toBe(true)
    expect(content.style.transform).toBe('translateX(-152px)')
    expect(within(row).getByRole('button', { name: 'Delete: 2×20 Threshold' }).tabIndex).toBe(0)

    fireEvent.click(within(row).getByText('2×20 Threshold'))
    expect(row.hasAttribute('data-open')).toBe(false)
    expect(onDelete).not.toHaveBeenCalled()
  })

  it('leaves a vertical scroll alone', () => {
    render(<Day onDelete={() => undefined} />)
    const row = screen.getByRole('listitem')
    const content = row.lastElementChild as HTMLElement
    fireEvent.touchStart(content, { touches: [{ clientX: 300, clientY: 20 }] })
    fireEvent.touchMove(content, { touches: [{ clientX: 290, clientY: 90 }] })
    fireEvent.touchEnd(content, { touches: [] })
    expect(content.style.transform).toBe('')
    expect(row.hasAttribute('data-open')).toBe(false)
  })

  it('reaches the same actions without a swipe, for the keyboard and screen readers', () => {
    const onDelete = vi.fn()
    render(<Day onDelete={onDelete} />)
    const more = screen.getByRole('button', { name: 'Actions for 2×20 Threshold' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(more)
    expect(more.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Delete: 2×20 Threshold' }))
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(more.getAttribute('aria-expanded')).toBe('false')
  })
})

describe('SegmentedControl', () => {
  function View() {
    const [mode, setMode] = useState<'week' | 'month' | 'year'>('week')
    return (
      <SegmentedControl
        label="View"
        segments={[
          { value: 'week', label: 'Week' },
          { value: 'month', label: 'Month' },
          { value: 'year', label: 'Year', disabled: true },
        ]}
        value={mode}
        onChange={setMode}
      />
    )
  }

  it('is a radio group with one stop for Tab', () => {
    render(<View />)
    const group = screen.getByRole('radiogroup', { name: 'View' })
    const radios = within(group).getAllByRole('radio')
    expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false'])
    expect(radios.map((radio) => radio.tabIndex)).toEqual([0, -1, -1])
    fireEvent.click(radios[1]!)
    expect(screen.getByRole('radio', { name: 'Month' }).getAttribute('aria-checked')).toBe('true')
    expect(group.style.getPropertyValue('--chosen')).toBe('1')
  })

  it('moves the choice with the arrow keys, past a disabled segment', () => {
    render(<View />)
    const group = screen.getByRole('radiogroup', { name: 'View' })
    fireEvent.keyDown(group, { key: 'ArrowRight' })
    expect(screen.getByRole('radio', { name: 'Month' }).getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Month' }))
    fireEvent.keyDown(group, { key: 'ArrowRight' })
    expect(screen.getByRole('radio', { name: 'Week' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.keyDown(group, { key: 'ArrowLeft' })
    expect(screen.getByRole('radio', { name: 'Month' }).getAttribute('aria-checked')).toBe('true')
  })
})

describe('Switch', () => {
  it('is a switch named by its label, and turns', () => {
    function Saving() {
      const [on, setOn] = useState(false)
      return (
        <>
          <label htmlFor="save">Save heart rate</label>
          <Switch id="save" checked={on} onChange={setOn} />
        </>
      )
    }
    render(<Saving />)
    const toggle = screen.getByRole('switch', { name: 'Save heart rate' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('true')
  })
})

describe('Button', () => {
  it('draws each kind with the app’s button classes, and is not a submit button unless asked', () => {
    render(
      <>
        <Button>Save</Button>
        <Button variant="tinted" size="small">
          Copy
        </Button>
        <Button variant="destructive" type="submit">
          Delete
        </Button>
      </>,
    )
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
    expect(save.className).toBe('btn btn-primary')
    expect(save.type).toBe('button')
    expect(screen.getByRole('button', { name: 'Copy' }).className).toBe('btn btn-soft btn-small')
    expect((screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement).type).toBe('submit')
  })

  it('taps the motor on Android when a filled button commits', () => {
    document.documentElement.dataset['platform'] = 'android'
    const vibrate = vi.fn()
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate })
    const onClick = vi.fn()
    render(<Button onClick={onClick}>Save</Button>)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(vibrate).toHaveBeenCalledTimes(1)
  })
})

describe('TextField', () => {
  it('ties its label and its problem to the field', () => {
    render(<TextField label="Age (optional)" problem="An age has to be between 13 and 100." value="9" onChange={() => undefined} />)
    const field = screen.getByLabelText('Age (optional)')
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(field.getAttribute('aria-describedby')!)?.textContent).toBe('An age has to be between 13 and 100.')
  })

  it('has no problem until there is one', () => {
    render(<TextField label="Name" hint="As the household calls them." value="" onChange={() => undefined} />)
    const field = screen.getByLabelText('Name')
    expect(field.hasAttribute('aria-invalid')).toBe(false)
    expect(document.getElementById(field.getAttribute('aria-describedby')!)?.textContent).toBe('As the household calls them.')
  })
})

describe('FilterMenu', () => {
  it('names the filter until a value is chosen, then shows it with a check in the menu', () => {
    function Focus() {
      const [focus, setFocus] = useState<'all' | 'endurance' | 'threshold'>('all')
      return (
        <FilterMenu
          label="Focus"
          options={[
            { value: 'all', label: 'All' },
            { value: 'endurance', label: 'Endurance' },
            { value: 'threshold', label: 'Threshold' },
          ]}
          value={focus}
          onChange={setFocus}
        />
      )
    }
    render(<Focus />)
    const button = screen.getByRole('button', { name: 'Focus: All' })
    expect(button.textContent).toBe('Focus')
    fireEvent.click(button)
    fireEvent.click(within(screen.getByRole('menu', { name: 'Focus' })).getByRole('menuitemradio', { name: 'Threshold' }))
    const chosen = screen.getByRole('button', { name: 'Focus: Threshold' })
    expect(chosen.textContent).toBe('Threshold')
    fireEvent.click(chosen)
    expect(screen.getByRole('menuitemradio', { name: 'Threshold' }).getAttribute('aria-checked')).toBe('true')
  })
})
