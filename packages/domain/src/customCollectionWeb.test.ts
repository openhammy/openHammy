// Tests of custom collections that the web adds and the Swift suites have no counterpart for.

import { describe, expect, it } from 'vitest'
import { addItem, asWorkoutCollection, makeCollection, makeSources, testSource } from './index'
import { catalog } from './swiftFixtures'

describe('Custom collections on the web', () => {
  it('a test item is named for its own test, on its row and on the Plan', () => {
    const all = makeSources({ curated: catalog.library })
    let collection = makeCollection({ name: 'Base' })
    collection = addItem(collection, testSource('twentyMinute'), all).collection
    collection = addItem(collection, testSource('ftpRamp'), all).collection
    const flat = asWorkoutCollection(collection, 3, false, all).weeks.flatMap((week) => week.workouts)
    expect(flat.map((item) => item.name)).toEqual(['Ramp Test', '20-Minute Test', 'Ramp Test (FTP-based)'])
    expect(flat.map((item) => item.workout.name)).toEqual(flat.map((item) => item.testName))
  })
})
