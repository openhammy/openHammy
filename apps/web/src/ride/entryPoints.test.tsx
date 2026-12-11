// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { PlanEntry } from '@openhammy/domain'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkoutDetail } from '../library/WorkoutDetail'
import { type EntryActions, entryActions } from '../plan/PlanRows'
import { RideLauncherProvider } from './RideProvider'
import { shortWorkout } from './testRide'

afterEach(() => {
  cleanup()
})

describe('Ride on a workout’s page', () => {
  it('is the main action pinned at the bottom, with Edit beside it, and opens Preflight for the workout', () => {
    const launch = vi.fn()
    render(
      <RideLauncherProvider launch={launch}>
        <WorkoutDetail workout={shortWorkout} ftpWatts={250} mine onAction={() => undefined} />
      </RideLauncherProvider>,
    )
    const pinned = screen.getByTestId('pinned-actions')
    const buttons = within(pinned).getAllByRole('button')
    expect(buttons.map((button) => button.textContent)).toStrictEqual(['Ride', 'Edit'])
    expect(buttons[0]!.className).toContain('btn-primary')
    expect(buttons[1]!.className).toContain('btn-soft')
    fireEvent.click(buttons[0]!)
    expect(launch).toHaveBeenCalledWith(shortWorkout, undefined)
  })

  it('carries the plan entry of a planned workout, so the ride is recorded against it', () => {
    const launch = vi.fn()
    render(
      <RideLauncherProvider launch={launch}>
        <WorkoutDetail workout={shortWorkout} ftpWatts={250} mine={false} readOnly planEntryId="entry-1" onAction={() => undefined} />
      </RideLauncherProvider>,
    )
    fireEvent.click(screen.getByTestId('ride-button'))
    expect(launch).toHaveBeenCalledWith(shortWorkout, 'entry-1')
  })

  it('is not offered for a planned workout that has been ridden, or where riding isn’t offered', () => {
    const { unmount } = render(
      <RideLauncherProvider launch={vi.fn()}>
        <WorkoutDetail workout={shortWorkout} ftpWatts={250} mine={false} readOnly canRide={false} onAction={() => undefined} />
      </RideLauncherProvider>,
    )
    expect(screen.queryByTestId('ride-button')).toBeNull()
    unmount()
    render(<WorkoutDetail workout={shortWorkout} ftpWatts={250} mine onAction={() => undefined} />)
    expect(screen.queryByTestId('ride-button')).toBeNull()
    // Edit is then the main action again.
    expect(within(screen.getByTestId('pinned-actions')).getByRole('button', { name: 'Edit' }).className).toContain('btn-primary')
  })
})

describe('Ride on a Plan row', () => {
  const entry = { id: 'entry-1', workout: { name: 'Short Spin' } } as unknown as PlanEntry
  const noop = () => undefined

  it('is the first action of a workout still to ride, in its swipe and its ⋯ menu', () => {
    const ride = vi.fn()
    const actions: EntryActions = { ride, move: noop, remove: noop }
    const labels = entryActions(entry, { canRide: true, canMove: true }, actions).map((action) => action.label)
    expect(labels).toStrictEqual(['Ride', 'Move', 'Delete'])
    entryActions(entry, { canRide: true, canMove: true }, actions)[0]!.onSelect()
    expect(ride).toHaveBeenCalledWith(entry)
  })

  it('is not an action of a workout that has been ridden, or where riding isn’t offered', () => {
    expect(entryActions(entry, { canRide: false, canMove: false }, { ride: vi.fn(), move: noop, remove: noop }).map((action) => action.label)).toStrictEqual(['Delete'])
    expect(entryActions(entry, { canRide: true, canMove: true }, { move: noop, remove: noop }).map((action) => action.label)).toStrictEqual(['Move', 'Delete'])
  })
})
