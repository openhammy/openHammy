// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyPlatform, commitHaptic, currentPlatform, detectPlatform } from './platform'

const agents = {
  iPhoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1',
  iPhoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/138.0.7204.156 Mobile/15E148 Safari/604.1',
  iPadMobileSite: 'Mozilla/5.0 (iPad; CPU OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1',
  bluefy: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Bluefy/3.6',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15',
  pixelChrome: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36',
  galaxyTab: 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 15; Mobile; rv:141.0) Gecko/141.0 Firefox/141.0',
  windowsChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36',
  linuxFirefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:141.0) Gecko/20100101 Firefox/141.0',
} as const

describe('detectPlatform', () => {
  it('is iOS on an iPhone, whichever browser, Bluefy included', () => {
    expect(detectPlatform({ userAgent: agents.iPhoneSafari, platform: 'iPhone', maxTouchPoints: 5 })).toBe('ios')
    expect(detectPlatform({ userAgent: agents.iPhoneChrome, platform: 'iPhone', maxTouchPoints: 5 })).toBe('ios')
    expect(detectPlatform({ userAgent: agents.bluefy, platform: 'iPhone', maxTouchPoints: 5 })).toBe('ios')
  })

  it('is iOS on an iPad, also when iPadOS asks for the desktop site and calls itself a Mac', () => {
    expect(detectPlatform({ userAgent: agents.iPadMobileSite, platform: 'iPad', maxTouchPoints: 5 })).toBe('ios')
    expect(detectPlatform({ userAgent: agents.macSafari, platform: 'MacIntel', maxTouchPoints: 5 })).toBe('ios')
  })

  it('is the web on a Mac, which has no touch screen', () => {
    expect(detectPlatform({ userAgent: agents.macSafari, platform: 'MacIntel', maxTouchPoints: 0 })).toBe('web')
    expect(detectPlatform({ userAgent: agents.macSafari, platform: 'MacIntel' })).toBe('web')
  })

  it('is Android on Android phones and tablets, in Chrome and in Firefox', () => {
    expect(detectPlatform({ userAgent: agents.pixelChrome, platform: 'Linux armv8l', maxTouchPoints: 5 })).toBe('android')
    expect(detectPlatform({ userAgent: agents.galaxyTab, platform: 'Linux armv8l', maxTouchPoints: 10 })).toBe('android')
    expect(detectPlatform({ userAgent: agents.androidFirefox, platform: 'Linux aarch64', maxTouchPoints: 5 })).toBe('android')
  })

  it('is the web on Windows and Linux, a touch screen too', () => {
    expect(detectPlatform({ userAgent: agents.windowsChrome, platform: 'Win32', maxTouchPoints: 10 })).toBe('web')
    expect(detectPlatform({ userAgent: agents.linuxFirefox, platform: 'Linux x86_64', maxTouchPoints: 0 })).toBe('web')
    expect(detectPlatform({ userAgent: '' })).toBe('web')
  })
})

describe('applyPlatform', () => {
  afterEach(() => {
    delete document.documentElement.dataset['platform']
    document.head.innerHTML = ''
  })

  function themeMetas(): [HTMLMetaElement, HTMLMetaElement] {
    document.head.innerHTML =
      '<meta name="theme-color" media="(prefers-color-scheme: light)" content="#ffffff" />' +
      '<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#ffffff" />'
    const [light, dark] = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
    return [light!, dark!]
  }

  it('marks <html> with the platform and colours the browser bar for each appearance', () => {
    const [light, dark] = themeMetas()
    expect(applyPlatform(document, { userAgent: agents.pixelChrome, maxTouchPoints: 5 })).toBe('android')
    expect(document.documentElement.getAttribute('data-platform')).toBe('android')
    expect(currentPlatform()).toBe('android')
    expect(light.content).toBe('#fff7fe')
    expect(dark.content).toBe('#17111c')

    applyPlatform(document, { userAgent: agents.iPhoneSafari, maxTouchPoints: 5 })
    expect(document.documentElement.getAttribute('data-platform')).toBe('ios')
    expect(light.content).toBe('#f2f2f7')
    expect(dark.content).toBe('#000000')
  })

  it('reads as the web before start-up has marked the page', () => {
    expect(currentPlatform()).toBe('web')
  })
})

describe('commitHaptic', () => {
  afterEach(() => {
    delete document.documentElement.dataset['platform']
  })

  it('taps the motor on Android only', () => {
    const vibrate = vi.fn(() => true)
    document.documentElement.dataset['platform'] = 'android'
    commitHaptic(document, { vibrate })
    expect(vibrate).toHaveBeenCalledTimes(1)

    for (const platform of ['ios', 'web']) {
      document.documentElement.dataset['platform'] = platform
      commitHaptic(document, { vibrate })
    }
    expect(vibrate).toHaveBeenCalledTimes(1)
  })

  it('does nothing where there is no Vibration API, and never throws', () => {
    document.documentElement.dataset['platform'] = 'android'
    expect(() => commitHaptic(document, {} as Pick<Navigator, 'vibrate'>)).not.toThrow()
    expect(() =>
      commitHaptic(document, {
        vibrate: () => {
          throw new Error('refused')
        },
      }),
    ).not.toThrow()
  })
})
