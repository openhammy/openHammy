import { describe, expect, it } from 'vitest'
import { licencesShownAt, profilePageFor, profilePages, profilePath, profileTabFor, settingsLicencesPath, settingsSectionFor, settingsSectionPath, settingsSections } from './routes'

describe('Profile’s pushed screens', () => {
  it('names a pushed screen by its path, with or without a trailing slash', () => {
    for (const page of profilePages) {
      expect(profilePath(page)).toBe(`/profile/${page}`)
      expect(profilePageFor(profilePath(page))).toBe(page)
      expect(profilePageFor(`${profilePath(page)}/`)).toBe(page)
    }
  })

  it('knows Profile itself and unknown paths as no pushed screen', () => {
    expect(profilePageFor('/profile')).toBeNull()
    expect(profilePageFor('/profile/')).toBeNull()
    expect(profilePageFor('/profile/nothing')).toBeNull()
    expect(profilePageFor('/profile/units/more')).toBeNull()
    expect(profilePageFor('/library')).toBeNull()
  })
})

describe('Profile’s tabs on a computer', () => {
  it('shows Training for Profile itself and for a phone’s Goals screen', () => {
    for (const path of ['/profile', '/profile/', '/profile/goals', '/profile/nothing']) expect(profileTabFor(path)).toBe('training')
  })

  it('shows Settings for its own paths and for the screens a phone pushes for its sections', () => {
    for (const path of ['/profile/settings', '/profile/settings/', '/profile/settings/backups', '/profile/settings/nothing', '/profile/riders', '/profile/account', '/profile/units']) {
      expect(profileTabFor(path)).toBe('settings')
    }
  })

  it('names a section of Settings by its own path, with or without a trailing slash', () => {
    for (const section of settingsSections) {
      expect(settingsSectionPath(section.id)).toBe(`/profile/settings/${section.id}`)
      expect(settingsSectionFor(settingsSectionPath(section.id))).toBe(section.id)
      expect(settingsSectionFor(`${settingsSectionPath(section.id)}/`)).toBe(section.id)
    }
  })

  it('names a section by the path of the phone’s screen for it', () => {
    expect(settingsSectionFor('/profile/riders')).toBe('riders')
    expect(settingsSectionFor('/profile/account')).toBe('household')
    expect(settingsSectionFor('/profile/strava')).toBe('strava')
    expect(settingsSectionFor('/profile/intervals')).toBe('intervals')
  })

  it('names no section for Settings itself, Training’s paths and unknown ones', () => {
    for (const path of ['/profile/settings', '/profile', '/profile/goals', '/profile/settings/nothing', '/profile/settings/riders/more', '/library']) {
      expect(settingsSectionFor(path)).toBeNull()
    }
  })

  it('lists every section once, each phone screen but Goals, FTP and zones, Weight (Profile’s own rows) and Licences (About’s) among them', () => {
    expect(new Set(settingsSections.map((section) => section.id)).size).toBe(settingsSections.length)
    const pages = settingsSections.flatMap((section) => (section.page === null ? [] : [section.page]))
    expect([...pages].sort()).toEqual(profilePages.filter((page) => page !== 'goals' && page !== 'ftp' && page !== 'weight' && page !== 'licences').sort())
  })

  it('opens the Licences under About from its own path and from the phone’s Licences screen', () => {
    for (const path of [settingsLicencesPath, `${settingsLicencesPath}/`, profilePath('licences')]) {
      expect(licencesShownAt(path)).toBe(true)
      expect(settingsSectionFor(path)).toBe('about')
      expect(profileTabFor(path)).toBe('settings')
    }
    for (const path of ['/profile/about', settingsSectionPath('about'), '/profile/settings/licences', '/profile/settings/about/licences/more']) expect(licencesShownAt(path)).toBe(false)
  })
})
