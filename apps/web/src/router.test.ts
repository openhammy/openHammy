import { describe, expect, it } from 'vitest'
import { pageForPath, rideIdForPath, ridePath } from './router'

describe('pageForPath', () => {
  it('finds each page', () => {
    expect(pageForPath('/').id).toBe('today')
    expect(pageForPath('/plan').id).toBe('plan')
    expect(pageForPath('/library').id).toBe('library')
    expect(pageForPath('/history').id).toBe('history')
    expect(pageForPath('/profile').id).toBe('profile')
  })

  it('ignores a trailing slash', () => {
    expect(pageForPath('/plan/').id).toBe('plan')
  })

  it('gives a page the paths under it', () => {
    expect(pageForPath('/library/workout/abc').id).toBe('library')
    expect(pageForPath('/library/collections/').id).toBe('library')
    expect(pageForPath('/libraryx').id).toBe('today')
    expect(pageForPath('/profile/x/y').id).toBe('profile')
  })

  it('sends an unknown path to Today', () => {
    expect(pageForPath('/nope').id).toBe('today')
  })
})

describe('a ride’s page', () => {
  it('belongs to History', () => {
    expect(pageForPath('/history/8d6c1f0e').id).toBe('history')
    expect(pageForPath('/history/8d6c1f0e/').id).toBe('history')
  })

  it('names the ride in the path', () => {
    expect(rideIdForPath('/history/8d6c1f0e')).toBe('8d6c1f0e')
    expect(rideIdForPath('/history/8d6c1f0e/')).toBe('8d6c1f0e')
    expect(rideIdForPath(ridePath('a b/c'))).toBe('a b/c')
  })

  it('is not the list, another page or a deeper path', () => {
    for (const path of ['/history', '/history/', '/plan/abc', '/history/a/b', '/', '/history/%E0%A4%A']) {
      expect(rideIdForPath(path), path).toBeNull()
    }
  })
})
