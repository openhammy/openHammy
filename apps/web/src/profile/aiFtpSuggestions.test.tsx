// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Rider } from '@openhammy/domain'
import { AppContext } from '../app-context'
import { AccountStore } from '../auth/accountStore'
import { FakeBackend } from '../auth/fakeBackend'
import { FakeHistory } from '../history/fakeHistory'
import { inMemoryRiderMemory } from '../riders/memory'
import { FakeIntervals } from '../intervals/fakeIntervals'
import { FakeStrava } from '../strava/fakeStrava'
import { FtpSection } from './FtpSection'
import { ProfileBackendError } from './backend'
import { ProfileProvider } from './profile-context'
import { type TestProfileServices, testProfileServices } from './testServices'

// An FTP an AI app suggested: shown on Profile with its reason, answered like an FTP test's suggestion, and no
// FTP changes until the rider accepts.

const anna: Rider = { id: 'rider-a', slot: 1, name: 'Anna' }
const suggestion = { id: 'ai-0001', watts: 262, reason: 'Your best 20 minutes this month was 276 W.', createdAt: '2026-11-08T09:00:00.000000Z' }
let server: TestProfileServices

function mount(): void {
  const store = new AccountStore({ backend: new FakeBackend(), memory: inMemoryRiderMemory({}) })
  render(
    <AppContext.Provider value={{ store, history: new FakeHistory(), profile: server.services, strava: new FakeStrava(), intervals: new FakeIntervals() }}>
      <ProfileProvider rider={anna}>
        <FtpSection />
      </ProfileProvider>
    </AppContext.Provider>,
  )
}

beforeEach(() => {
  server = testProfileServices()
  server.backend.ftp.set('rider-a', [{ id: 'e1', date: '2026-01-05T09:00:00.000000Z', watts: 250 }])
  server.backend.aiSuggestions.set('rider-a', [suggestion])
  localStorage.clear()
})

afterEach(() => {
  cleanup()
})

describe('Profile’s FTP section with an FTP suggested by an AI', () => {
  it('shows the suggestion with the AI’s reason and what the FTP is now, and changes nothing by itself', async () => {
    mount()
    const card = await screen.findByTestId('ai-ftp-suggestion')
    expect(card.textContent).toContain('Suggested by an AI app')
    expect(within(card).getByLabelText('Suggested FTP 262 watts').textContent).toBe('262W suggested')
    expect(within(card).getByTestId('ai-ftp-reason').textContent).toBe('Your best 20 minutes this month was 276 W.')
    expect(card.textContent).toContain('Your FTP now: 250 W')
    expect(card.textContent).toContain('Your FTP changes only if you use this')
    expect(screen.getByTestId('current-ftp').textContent).toBe('250 W')
    expect(server.backend.ftp.get('rider-a')).toHaveLength(1)
    expect(server.backend.decisions.get('rider-a')).toBeUndefined()
  })

  it('shows what the AI wrote as text, never as markup', async () => {
    server.backend.aiSuggestions.set('rider-a', [{ ...suggestion, reason: '<img src=x onerror=alert(1)> **bold**' }])
    mount()
    const reason = await screen.findByTestId('ai-ftp-reason')
    expect(reason.textContent).toBe('<img src=x onerror=alert(1)> **bold**')
    expect(reason.querySelector('img')).toBeNull()
  })

  it('accepting adds the dated entry, makes it the current FTP and takes the offer away', async () => {
    mount()
    const card = await screen.findByTestId('ai-ftp-suggestion')
    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: 'Use 262 W as my FTP' }))
    })
    await waitFor(() => expect(screen.getByTestId('current-ftp').textContent).toBe('262 W'))
    await waitFor(() => expect(screen.queryByTestId('ai-ftp-suggestion')).toBeNull())
    // Answered like a test ride's: under the suggestion's id, with the entry it made.
    expect(server.backend.decisions.get('rider-a')?.get('ai-0001')).toMatchObject({ choice: 'accepted', watts: 262, entryId: 'ai-0001' })
    expect(server.backend.ftp.get('rider-a')).toHaveLength(2)
  })

  it('dismissing takes the offer away and leaves the FTP', async () => {
    mount()
    const card = await screen.findByTestId('ai-ftp-suggestion')
    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: 'Dismiss' }))
    })
    await waitFor(() => expect(screen.queryByTestId('ai-ftp-suggestion')).toBeNull())
    expect(screen.getByTestId('current-ftp').textContent).toBe('250 W')
    expect(server.backend.ftp.get('rider-a')).toHaveLength(1)
    expect(server.backend.decisions.get('rider-a')?.get('ai-0001')).toMatchObject({ choice: 'dismissed', watts: 262 })
  })

  it('does not offer a suggestion the rider already answered on another device', async () => {
    server.backend.decisions.set('rider-a', new Map([['ai-0001', { rideId: 'ai-0001', choice: 'dismissed', watts: 262, decidedAt: '2026-11-09T09:00:00.000000Z', entryId: null }]]))
    mount()
    await screen.findByLabelText('Enter measured FTP')
    await waitFor(() => expect(server.backend.calls).toContain('fetchAiSuggestions rider-a'))
    expect(screen.queryByTestId('ai-ftp-suggestion')).toBeNull()
  })

  it('says why an answer was not saved, and keeps the offer', async () => {
    mount()
    const card = await screen.findByTestId('ai-ftp-suggestion')
    server.backend.failNext.set('pushDecision', new ProfileBackendError('network'))
    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: 'Dismiss' }))
    })
    expect((await within(card).findByRole('alert')).textContent).toMatch(/wasn't saved/u)
    expect(screen.getByTestId('ai-ftp-suggestion')).toBeTruthy()
    expect(server.backend.decisions.get('rider-a')?.get('ai-0001')).toBeUndefined()
  })

  it('shows no offer when there is none, or when the server cannot say', async () => {
    server.backend.aiSuggestions.set('rider-a', [])
    mount()
    await screen.findByLabelText('Enter measured FTP')
    expect(screen.queryByTestId('ai-ftp-suggestion')).toBeNull()
    cleanup()
    server = testProfileServices()
    server.backend.failNext.set('fetchAiSuggestions', new ProfileBackendError('network'))
    mount()
    await screen.findByLabelText('Enter measured FTP')
    await waitFor(() => expect(server.backend.calls).toContain('fetchAiSuggestions rider-a'))
    expect(screen.queryByTestId('ai-ftp-suggestion')).toBeNull()
  })
})
