import { describe, expect, it } from 'vitest'
import { libraryPath, parseLibraryPath } from './routes'

describe('library routes', () => {
  it('reads back the addresses it writes', () => {
    expect(parseLibraryPath(libraryPath({ kind: 'workout', id: 'a b/c' }))).toEqual({ kind: 'workout', id: 'a b/c' })
  })

  it('keeps a malformed segment as written instead of failing', () => {
    expect(parseLibraryPath('/library/workout/%E0')).toEqual({ kind: 'workout', id: '%E0' })
  })
})
