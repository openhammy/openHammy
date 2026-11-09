import { describe, expect, it } from 'vitest'
import { profilePageFor, profilePages, profilePath } from './routes'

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
