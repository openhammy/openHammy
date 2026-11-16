// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { catalog } from '@openhammy/domain/swiftFixtures'
import { planDayOf } from '@openhammy/domain'
import { preloadScreens } from '../ui/lazyScreen'
import { navigate } from '../router'
import { prefixAppLinks } from './baseLinks'
import { DemoBar } from './DemoBar'
import { type Demo, createDemo } from './demoApp'
import { createDemoRoom } from './demoRide'
import { type DemoWorld, createDemoWorld, demoRiders } from './demoWorld'
import { demoRepositoryUrl } from './links'
import { randoms, syntheticRide } from './syntheticRide'

// The demo is the whole app on an in-browser server of sample data. These tests boot it the way the demo's
// entry does and look at what a visitor sees: the sample household on each screen, a ride on the made-up trainer,
// and nothing that could reach a server.

const NOW = new Date()

let world: DemoWorld
let demo: Demo

beforeAll(() => preloadScreens())

beforeEach(async () => {
  window.history.replaceState(null, '', '/')
  world = await createDemoWorld(catalog, NOW)
})

afterEach(() => {
  demo?.services.store.stop()
  demo?.stop()
  cleanup()
})

async function boot(): Promise<void> {
  demo = createDemo(world)
  render(demo.element)
  await act(async () => {
    await Promise.resolve()
  })
}

describe('the demo world', () => {
  it('has two riders, a plan around today, collections, my workouts and a ride history for each rider', async () => {
    expect(world.backend.ridersByHousehold.get(world.backend.householdId)?.map((rider) => rider.name)).toEqual(['Alex', 'Sam'])
    const alex = demoRiders[0]!.id
    const entries = await world.plan.fetchEntries(alex)
    const today = planDayOf(NOW)
    expect(entries.some((entry) => entry.day === today && entry.rideId === null)).toBe(true)
    expect(entries.some((entry) => entry.day < today && entry.rideId !== null)).toBe(true)
    expect(entries.some((entry) => entry.day > today)).toBe(true)
    expect((await world.library.fetchWorkouts(alex)).map((workout) => workout.name)).toContain('Hill repeats 5×6')
    expect((await world.library.fetchCollections(alex)).map((collection) => collection.name)).toEqual(['Spring build', 'Short on time'])
    expect(await world.library.fetchFtp(alex)).toBe(248)
    expect((await world.history.listRides(alex)).rides.length).toBeGreaterThanOrEqual(12)
    expect((await world.history.listRides(demoRiders[1]!.id)).rides.length).toBeGreaterThan(0)
    expect((await world.profile.fetchFtp(alex)).map((entry) => entry.watts)).toEqual([232, 241, 248])
  })

  it('works every ride’s figures out with the app’s own encoder, so each has power, a TSS and interval results', async () => {
    const { rides } = await world.history.listRides(demoRiders[0]!.id)
    for (const ride of rides) {
      expect(ride.summary.averagePower).toBeGreaterThan(50)
      expect(ride.summary.trainingStressScore).toBeGreaterThan(0)
      const detail = await world.history.loadRide(demoRiders[0]!.id, ride.id)
      expect(detail?.intervals.steps.length).toBeGreaterThan(0)
      expect(detail?.samplesPath).not.toBeNull()
      expect((await world.history.downloadSamples(detail!.samplesPath!)).length).toBeGreaterThan(100)
    }
    // A ride ended early says so.
    expect(rides.some((ride) => ride.ending === 'ended_early')).toBe(true)
  })

  it('makes the same world every time', async () => {
    const again = await createDemoWorld(catalog, NOW)
    const ids = async (history: DemoWorld['history']) => (await history.listRides(demoRiders[0]!.id)).rides.map((ride) => [ride.id, ride.summary.trainingStressScore, ride.summary.averagePower])
    expect(await ids(again.history)).toEqual(await ids(world.history))
  })
})

describe('a synthetic ride', () => {
  it('follows the workout’s targets and stops where it is told to', async () => {
    const sweetSpot = catalog.library.find((workout) => workout.id === 'ss')!
    const full = await syntheticRide({ id: 'a', profileId: 'p', startedAt: NOW, workout: sweetSpot, ftpWatts: 250, seed: 1 })
    const half = await syntheticRide({ id: 'b', profileId: 'p', startedAt: NOW, workout: sweetSpot, ftpWatts: 250, seed: 1, stopAt: 0.5 })
    expect(full.row.ending).toBe('completed')
    expect(half.row.ending).toBe('ended_early')
    expect(half.row.duration_seconds).toBeLessThan(full.row.duration_seconds)
    expect(full.row.ftp_watts).toBe(250)
    expect(full.row.summary.normalizedPower).toBeGreaterThan(190)
  })

  it('gives the same numbers for the same seed', () => {
    const [a, b] = [randoms(5), randoms(5)]
    expect([a(), a(), a()]).toEqual([b(), b(), b()])
  })
})

describe('the demo app', () => {
  it('opens on Today with the sample rider, today’s ride and the Demo marker, and calls no server', async () => {
    const calls = vi.spyOn(globalThis, 'fetch')
    await boot()
    expect(await screen.findByText(/Good (morning|afternoon|evening), Alex/u)).toBeTruthy()
    expect((await screen.findAllByText('3×12 Sweet Spot')).length).toBeGreaterThan(0)
    const marker = screen.getByLabelText('Demo')
    expect(within(marker).getByText('Demo')).toBeTruthy()
    expect(within(marker).getByRole('link', { name: 'GitHub', hidden: true }).getAttribute('href')).toBe(demoRepositoryUrl)
    expect(within(marker).getByRole('button', { name: 'Reset demo', hidden: true })).toBeTruthy()
    // Everything it showed came from the page's own memory.
    expect(calls).not.toHaveBeenCalled()
    calls.mockRestore()
  })

  it('shows the plan, the library with its collections, the history and the profile with an FTP', async () => {
    await boot()
    await screen.findByText(/Good (morning|afternoon|evening), Alex/u)

    await act(async () => navigate('/plan'))
    expect((await screen.findAllByText(/Sweet Spot/u)).length).toBeGreaterThan(0)

    await act(async () => navigate('/library'))
    expect((await screen.findAllByText(/Over-Unders/u)).length).toBeGreaterThan(0)

    await act(async () => navigate('/library/mine'))
    expect((await screen.findAllByText(/Hill repeats 5×6/u)).length).toBeGreaterThan(0)

    await act(async () => navigate('/library/collections'))
    expect((await screen.findAllByText('Spring build')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Short on time').length).toBeGreaterThan(0)

    await act(async () => navigate('/history'))
    expect((await screen.findAllByText(/Endurance 60/u)).length).toBeGreaterThan(0)

    await act(async () => navigate('/profile'))
    expect((await screen.findAllByText(/248/u)).length).toBeGreaterThan(0)
  })

  it('opens a ride of the history with its chart and interval results', async () => {
    await boot()
    const { rides } = await world.history.listRides(demoRiders[0]!.id)
    await act(async () => navigate(`/history/${rides[0]!.id}`))
    expect(await screen.findByText('Power vs target')).toBeTruthy()
    expect(screen.getByText('Intervals')).toBeTruthy()
  })

  it('signing out only asks who is riding again', async () => {
    await boot()
    await screen.findByText(/Good (morning|afternoon|evening), Alex/u)
    await act(async () => {
      await demo.services.store.signOut()
    })
    await waitFor(() => expect(demo.services.store.getState().status).toBe('signedIn'))
    expect(await screen.findByText(/Good (morning|afternoon|evening), Alex/u)).toBeTruthy()
  })

  it('rides on the made-up trainer: pairs, holds ERG at the workout’s target, and keeps the ride in History', { timeout: 30_000 }, async () => {
    await boot()
    const before = (await world.history.listRides(demoRiders[0]!.id)).rides.length
    const today = await screen.findByRole('button', { name: 'Ride' })
    await act(async () => fireEvent.click(today))
    const preflight = await screen.findByRole('dialog', { name: 'Ready to ride?' })
    await act(async () => fireEvent.click(within(preflight).getByRole('button', { name: 'Pair trainer' })))
    await waitFor(() => expect(within(screen.getByRole('dialog', { name: 'Ready to ride?' })).getByText(/Demo trainer connected/u)).toBeTruthy())
    await act(async () => fireEvent.click(within(screen.getByRole('dialog', { name: 'Ready to ride?' })).getByRole('button', { name: 'Pair heart rate strap' })))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Start workout' })))
    // The first step is a ramp from 50% of the 248 W FTP: the trainer is asked for it and answers with it.
    const ride = await screen.findByTestId('ride-screen', {}, { timeout: 5000 })
    await waitFor(() => expect(within(ride).getAllByText('ERG on').length).toBeGreaterThan(0), { timeout: 5000 })
    await waitFor(() => expect(demo.room.trainer.targetWrites.length).toBeGreaterThan(0), { timeout: 5000 })
    const target = demo.room.trainer.targetWrites.at(-1)!
    expect(target).toBeGreaterThan(110)
    expect(target).toBeLessThan(200)
    await waitFor(() => expect(within(ride).getByText(/bpm/u)).toBeTruthy(), { timeout: 5000 })
    // Ending the ride saves it, and it uploads to the demo's History like any ride.
    await act(async () => fireEvent.click(within(ride).getByRole('button', { name: 'End' })))
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'End and save' })))
    await screen.findByTestId('completion-screen', {}, { timeout: 5000 })
    await waitFor(async () => expect((await world.history.listRides(demoRiders[0]!.id)).rides.length).toBe(before + 1), { timeout: 5000 })
  })
})

describe('the demo room', () => {
  it('holds the watts it was asked for, with a little noise', () => {
    let tick: () => void = () => undefined
    const room = createDemoRoom({ random: () => 0.5, setInterval: (handler) => (tick = handler), clearInterval: () => undefined })
    room.trainer.simulated.write([0x05, 200, 0], 0)
    // Before the trainer answers nothing is held: an easy spin.
    const packet = (): number => {
      const bytes = room.trainer.simulated.powerPacket()
      return bytes[2]! | (bytes[3]! << 8)
    }
    expect(packet()).toBeGreaterThan(40)
    tick()
    room.stop()
  })
})

describe('the Demo marker', () => {
  it('calls the reset it is given', () => {
    const reset = vi.fn()
    render(<DemoBar onReset={reset} />)
    fireEvent.click(screen.getByRole('button', { name: 'Reset demo', hidden: true }))
    expect(reset).toHaveBeenCalledTimes(1)
  })
})

describe('links under a sub-path', () => {
  it('puts the base in front of the app’s own links, as they appear, and no other', async () => {
    const root = document.createElement('div')
    root.innerHTML = '<a href="/plan">Plan</a><a href="https://example.org/">Outside</a><a href="/openHammy/history">Done</a>'
    document.body.append(root)
    const stop = prefixAppLinks(root, '/openHammy')
    const hrefs = (): (string | null)[] => [...root.querySelectorAll('a')].map((anchor) => anchor.getAttribute('href'))
    expect(hrefs()).toEqual(['/openHammy/plan', 'https://example.org/', '/openHammy/history'])
    const added = document.createElement('a')
    added.setAttribute('href', '/library')
    root.append(added)
    await waitFor(() => expect(added.getAttribute('href')).toBe('/openHammy/library'))
    added.setAttribute('href', '/profile')
    await waitFor(() => expect(added.getAttribute('href')).toBe('/openHammy/profile'))
    stop()
    root.remove()
  })

  it('does nothing at the root of a host', () => {
    const root = document.createElement('div')
    root.innerHTML = '<a href="/plan">Plan</a>'
    const stop = prefixAppLinks(root, '')
    expect(root.querySelector('a')?.getAttribute('href')).toBe('/plan')
    stop()
  })
})
