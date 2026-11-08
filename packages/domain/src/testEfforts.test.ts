// Not a Swift port: `LibraryWorkout.freeEffortSteps` and `FTPTest.coolDownStep(endingEffortAt:)` are
// read by the ride engine, and Swift tests them only through the engine (RideEngineTests).
import catalogFile from '@openhammy/catalog/catalog.json'
import { describe, expect, it } from 'vitest'
import { parseCatalog } from './catalog'
import { coolDownStep, freeEffortSteps, profileOf } from './libraryWorkout'

const library = parseCatalog(catalogFile).library
const testNamed = (kind: string) => {
  const found = library.find((workout) => workout.test === kind)
  if (found === undefined) throw new Error(`The catalog has no ${kind} test`)
  return found
}

describe('the FTP tests as the ride reads them', () => {
  it('the 20-minute test leaves the effort step to the rider', () => {
    const workout = testNamed('twentyMinute')
    const steps = profileOf(workout).steps
    const effort = freeEffortSteps(workout)
    expect([...effort]).toHaveLength(1)
    const index = [...effort][0] as number
    expect(steps[index]?.sourcePath).toStrictEqual([3])
    expect(steps[index]?.seconds).toBe(1200)
  })

  it('no other workout has a free effort', () => {
    for (const workout of library.filter((candidate) => candidate.test !== 'twentyMinute')) {
      expect(freeEffortSteps(workout).size).toBe(0)
    }
  })

  it('ending the Ramp Test effort goes to the cool-down, from any rising step only', () => {
    const workout = testNamed('ftpRamp')
    const lastStep = profileOf(workout).steps.length - 1
    expect(coolDownStep(workout, 0)).toBeUndefined()
    expect(coolDownStep(workout, 1)).toBe(lastStep)
    expect(coolDownStep(workout, lastStep - 1)).toBe(lastStep)
    expect(coolDownStep(workout, lastStep)).toBeUndefined()
  })

  it('no other test has a cool-down to end the effort into', () => {
    expect(coolDownStep(testNamed('twentyMinute'), 3)).toBeUndefined()
    expect(coolDownStep(testNamed('ramp'), 3)).toBeUndefined()
  })
})
