// The screens Profile pushes on a phone: each of the household's settings rows opens one. At regular
// widths the same sections sit on Profile itself, in two columns, and these paths show Profile whole.

export const profilePages = ['riders', 'units', 'goals', 'strava', 'account', 'backups', 'updates'] as const
export type ProfilePageId = (typeof profilePages)[number]

export function profilePath(page: ProfilePageId): string {
  return `/profile/${page}`
}

/** The pushed screen a path names, or null for Profile itself (and for a path that names nothing). */
export function profilePageFor(path: string): ProfilePageId | null {
  const match = /^\/profile\/([^/]+)\/?$/u.exec(path)
  return profilePages.find((page) => page === match?.[1]) ?? null
}
