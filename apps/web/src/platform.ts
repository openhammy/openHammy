// Which look the app wears: Hammy's iOS look on iPhone and iPad, Material 3 on Android, and the sidebar
// layout everywhere else. It is picked once, at start-up, from the browser; there is no switch in the
// app, as the HIG asks (no app-specific appearance setting). Light or dark follows the system on all three.

export type Platform = 'ios' | 'android' | 'web'

/** What the detection reads from `navigator`, so a test can pass any browser. */
export interface BrowserInfo {
  readonly userAgent: string
  /** `navigator.platform`: "MacIntel" on a Mac and also on an iPad that asks for the desktop site. */
  readonly platform?: string
  readonly maxTouchPoints?: number
}

/**
 * The platform a browser runs on. iPadOS asks for desktop sites by default and then calls itself a
 * Mac; a Mac has no touch screen, so a "Mac" with more than one touch point is an iPad. Bluefy, the
 * only iOS browser with Web Bluetooth, is WebKit with an iPhone or iPad user agent and is caught here too.
 */
export function detectPlatform(info: BrowserInfo): Platform {
  const agent = info.userAgent
  if (/\bAndroid\b/iu.test(agent)) return 'android'
  if (/\b(iPhone|iPad|iPod)\b/u.test(agent)) return 'ios'
  const touches = info.maxTouchPoints ?? 0
  if (touches > 1 && (info.platform === 'MacIntel' || /\bMacintosh\b/u.test(agent))) return 'ios'
  return 'web'
}

/**
 * The browser bar's colour (theme-color) in each appearance: the page behind the top of each look,
 * so the bar and the app read as one surface. iOS and the web use the grouped background; Android the
 * Material surface.
 */
export const themeColors: Record<Platform, { light: string; dark: string }> = {
  ios: { light: '#f2f2f7', dark: '#000000' },
  web: { light: '#f2f2f7', dark: '#000000' },
  android: { light: '#f9f9ff', dark: '#10131a' },
}

/** Marks `<html>` with the platform (`data-platform`) and sets the browser bar's colours to match it. */
export function applyPlatform(doc: Document, info: BrowserInfo): Platform {
  const platform = detectPlatform(info)
  doc.documentElement.dataset['platform'] = platform
  const colors = themeColors[platform]
  for (const meta of doc.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = (meta.getAttribute('media') ?? '').includes('dark') ? colors.dark : colors.light
  }
  return platform
}

/** The platform `<html>` is marked with, or "web" before start-up has marked it. */
export function currentPlatform(doc: Document = document): Platform {
  const value = doc.documentElement.dataset['platform']
  return value === 'ios' || value === 'android' ? value : 'web'
}

/**
 * A short tap of the vibration motor when something is committed (a confirm, a save). Android only:
 * iOS has no Vibration API, and a desktop has no motor. Never required: it does nothing where it can't.
 */
export function commitHaptic(doc: Document = document, nav: Pick<Navigator, 'vibrate'> | undefined = globalThis.navigator): void {
  if (currentPlatform(doc) !== 'android' || typeof nav?.vibrate !== 'function') return
  try {
    nav.vibrate(12)
  } catch {
    // A browser may refuse without a user gesture; the commit itself has happened.
  }
}
