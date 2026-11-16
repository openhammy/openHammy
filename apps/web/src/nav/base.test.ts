import { describe, expect, it } from 'vitest'
import { appPath, basePath, browserPath } from './base'

describe('the app’s base path', () => {
  it('is empty where the app is served from the root of its host, as the normal build is', () => {
    expect(basePath).toBe('')
    expect(appPath('/plan')).toBe('/plan')
    expect(browserPath('/plan?day=2026-11-16')).toBe('/plan?day=2026-11-16')
  })

  it('takes the sub-path off an address and puts it back', () => {
    expect(appPath('/openHammy/plan', '/openHammy')).toBe('/plan')
    expect(appPath('/openHammy/history/abc', '/openHammy')).toBe('/history/abc')
    expect(appPath('/openHammy', '/openHammy')).toBe('/')
    expect(appPath('/openHammy/', '/openHammy')).toBe('/')
    expect(browserPath('/plan', '/openHammy')).toBe('/openHammy/plan')
    expect(browserPath('/', '/openHammy')).toBe('/openHammy/')
    expect(browserPath('/plan?day=2026-11-16', '/openHammy')).toBe('/openHammy/plan?day=2026-11-16')
  })

  it('leaves a path outside the base, and one that only starts like it, as it is', () => {
    expect(appPath('/other/plan', '/openHammy')).toBe('/other/plan')
    expect(appPath('/openHammyplan', '/openHammy')).toBe('/openHammyplan')
  })
})
