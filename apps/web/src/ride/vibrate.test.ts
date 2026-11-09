// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { vibrateForHold, vibrateForMoment } from './vibrate'

afterEach(() => {
  delete document.documentElement.dataset['platform']
})

describe('the ride vibrates on Android only', () => {
  it('vibrates when a hold completes on Android', () => {
    document.documentElement.dataset['platform'] = 'android'
    const vibrate = vi.fn(() => true)
    vibrateForHold(document, { vibrate })
    expect(vibrate).toHaveBeenCalledWith(35)
  })

  it('vibrates for the ride’s moments on Android', () => {
    document.documentElement.dataset['platform'] = 'android'
    const vibrate = vi.fn(() => true)
    vibrateForMoment('workoutStarted', document, { vibrate })
    vibrateForMoment('intervalCompleted', document, { vibrate })
    expect(vibrate.mock.calls).toStrictEqual([[40], [[60, 50, 60]]])
  })

  it('does nothing on iOS, which has no Vibration API, or on the web', () => {
    const vibrate = vi.fn(() => true)
    for (const platform of ['ios', 'web']) {
      document.documentElement.dataset['platform'] = platform
      vibrateForHold(document, { vibrate })
      vibrateForMoment('ergReleased', document, { vibrate })
    }
    expect(vibrate).not.toHaveBeenCalled()
  })

  it('does nothing where the browser has no vibrate, and survives one that refuses', () => {
    document.documentElement.dataset['platform'] = 'android'
    expect(() => vibrateForHold(document, undefined)).not.toThrow()
    const refusing = vi.fn(() => {
      throw new Error('blocked')
    })
    expect(() => vibrateForHold(document, { vibrate: refusing })).not.toThrow()
  })
})
