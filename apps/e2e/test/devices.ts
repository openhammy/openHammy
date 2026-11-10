import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserContextOptions } from 'playwright-core'

// The devices the screenshot passes run on: Hammy's iOS look on an iPhone and an iPad, Material 3 on an
// Android phone, the flat desktop look on a computer.

const agents = {
  iPhone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1',
  iPad: 'Mozilla/5.0 (iPad; CPU OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1',
  pixel: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36',
} as const

export interface Device {
  readonly name: string
  readonly platform: 'ios' | 'android' | 'web'
  /** Compact devices show the tab bar at the bottom; regular ones the sidebar. */
  readonly compact: boolean
  readonly options: BrowserContextOptions
}

/** The desktop look (apps/web/src/styles/desktop.css): a computer's browser, where a mouse points and the controls are denser. */
export const isDesktop = (device: Device): boolean => device.platform === 'web' && !device.compact

/**
 * The smallest a control may be: 44 px where a finger points (Apple's and Material's minimum), and `desktop`
 * px in the desktop look, whose controls are 30 px and its sidebar rows 32.
 */
export const hitSize = (device: Device, desktop = 30): number => (isDesktop(device) ? desktop : 44)

export const devices: readonly Device[] = [
  { name: 'iphone', platform: 'ios', compact: true, options: { viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: agents.iPhone } },
  { name: 'pixel', platform: 'android', compact: true, options: { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, userAgent: agents.pixel } },
  { name: 'ipad-portrait', platform: 'ios', compact: true, options: { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: agents.iPad } },
  { name: 'ipad-landscape', platform: 'ios', compact: false, options: { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: agents.iPad } },
  { name: 'desktop', platform: 'web', compact: false, options: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 } },
]

/** Where screenshots go, for a person to look at: E2E_SCREENSHOT_DIR, or a folder in the system's temporary directory. */
export const screenshots = process.env['E2E_SCREENSHOT_DIR'] ?? join(tmpdir(), 'openhammy-screens')
