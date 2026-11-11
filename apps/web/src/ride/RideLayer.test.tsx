// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ActiveRide, RecoveryOffer, RideHost, RideHostState } from './rideHost'
import { RideLayer } from './RideLayer'

vi.mock('./RecoverySheet', () => {
  throw new Error('offline')
})

const completionFetched = vi.hoisted(() => ({ count: 0 }))
vi.mock('./CompletionScreen', () => {
  completionFetched.count += 1
  return { CompletionScreen: () => null }
})
vi.mock('./RideScreen', () => ({ RideScreen: () => <div data-testid="ride-screen" /> }))

afterEach(cleanup)

it('fetches Completion as soon as the ride screen opens, so the end of the ride does not wait on the network', async () => {
  const ride = { engine: { snapshot: null, waitingForPedalling: false }, minimised: false } as unknown as ActiveRide
  const state = { preflight: null, ride, completion: null, recovery: null } as unknown as RideHostState
  const figures = { weightKg: null, unit: 'metric' } as never
  await act(async () => {
    render(<RideLayer host={{} as RideHost} state={state} ftp={null} figures={figures} ftpLoading={false} riderName={null} />)
  })
  expect(screen.getByTestId('ride-screen')).toBeTruthy()
  expect(completionFetched.count).toBe(1)
})

it('keeps the strip of a running ride when another ride screen cannot be fetched', async () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const ride = { engine: { snapshot: null, waitingForPedalling: false }, minimised: true } as unknown as ActiveRide
  const state = { preflight: null, ride, completion: null, recovery: {} as RecoveryOffer } as unknown as RideHostState
  const host = {} as RideHost
  const figures = { weightKg: null, unit: 'metric' } as never
  await act(async () => {
    render(<RideLayer host={host} state={state} ftp={null} figures={figures} ftpLoading={false} riderName={null} />)
  })
  expect(screen.getByRole('alert').textContent).toContain('could not be loaded')
  expect(screen.getByTestId('ride-strip')).toBeTruthy()
  expect(screen.getByTestId('ride-resume')).toBeTruthy()
  quiet.mockRestore()
})
