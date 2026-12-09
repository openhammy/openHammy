// The screens Profile pushes on a phone: each of the household's settings rows opens one. At regular
// widths the same sections sit on Profile itself, in two columns, and these paths show Profile whole.

export const profilePages = ['ftp', 'weight', 'riders', 'units', 'goals', 'strava', 'intervals', 'account', 'backups', 'updates', 'ai', 'about', 'licences'] as const
export type ProfilePageId = (typeof profilePages)[number]

export function profilePath(page: ProfilePageId): string {
  return `/profile/${page}`
}

/** The pushed screen a path names, or null for Profile itself (and for a path that names nothing). */
export function profilePageFor(path: string): ProfilePageId | null {
  const match = /^\/profile\/([^/]+)\/?$/u.exec(path)
  return profilePages.find((page) => page === match?.[1]) ?? null
}

// On a computer Profile has two tabs: Training (`/profile`) and Settings (`/profile/settings`), whose
// sections each have a path of their own so a link, a reload and Back land on the same one.

export type ProfileTab = 'training' | 'settings'

export const settingsPath = '/profile/settings'

/** Settings' sections in the order its list shows them. `page` is the screen a phone pushes for the same section. */
export const settingsSections = [
  { id: 'riders', title: 'Riders', page: 'riders' },
  { id: 'units', title: 'Units', page: 'units' },
  { id: 'heart-rate', title: 'Heart rate', page: null },
  { id: 'strava', title: 'Strava', page: 'strava' },
  { id: 'intervals', title: 'intervals.icu', page: 'intervals' },
  { id: 'ai', title: 'AI connection', page: 'ai' },
  { id: 'backups', title: 'Backups', page: 'backups' },
  { id: 'updates', title: 'Updates', page: 'updates' },
  { id: 'device', title: 'This device', page: null },
  { id: 'about', title: 'About openHammy', page: 'about' },
  { id: 'household', title: 'Household', page: 'account' },
] as const satisfies readonly { id: string; title: string; page: ProfilePageId | null }[]

export type SettingsSectionId = (typeof settingsSections)[number]['id']

export function settingsSectionPath(id: SettingsSectionId): string {
  return `${settingsPath}/${id}`
}

/**
 * The section of Settings a path names: `/profile/settings/<section>`, or the path of the screen a phone
 * pushes for it (`/profile/riders`), so a link made on a phone opens the same section on a computer.
 * Null for Settings itself and for every other path.
 */
export function settingsSectionFor(path: string): SettingsSectionId | null {
  if (licencesShownAt(path)) return 'about'
  const own = /^\/profile\/settings\/([^/]+)\/?$/u.exec(path)
  if (own !== null) return settingsSections.find((section) => section.id === own[1])?.id ?? null
  const pushed = profilePageFor(path)
  return settingsSections.find((section) => section.page !== null && section.page === pushed)?.id ?? null
}

/** Where About's Licences open on a computer: under About in Settings. */
export const settingsLicencesPath = `${settingsPath}/about/licences`

/**
 * Whether a path opens the Licences: the screen a phone pushes from About (`/profile/licences`), or its
 * place under About in a computer's Settings. At regular widths either shows the list under About.
 */
export function licencesShownAt(path: string): boolean {
  return profilePageFor(path) === 'licences' || /^\/profile\/settings\/about\/licences\/?$/u.test(path)
}

/** The tab a path shows on a computer: Settings for its own paths and its sections', Training for everything else. */
export function profileTabFor(path: string): ProfileTab {
  return /^\/profile\/settings(\/|$)/u.test(path) || settingsSectionFor(path) !== null ? 'settings' : 'training'
}
