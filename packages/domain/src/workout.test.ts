import { describe, expect, it } from 'vitest'
import { plannedMetrics } from './plannedMetrics'
import { swiftFixture } from './swiftFixtures'
import {
  type Step,
  WorkoutError,
  flatten,
  isEditable,
  makeWorkout,
  named,
  parseWorkout,
  ramp,
  repeat,
  steady,
  workoutToJSON,
} from './workout'

// The fixtures Swift's WorkoutTests and the planned-metrics tests already use, read by the port.

const fixture = (name: string) => parseWorkout(swiftFixture(`${name}.json`))
const kind = (work: () => unknown): string | undefined => {
  try {
    work()
  } catch (error) {
    return error instanceof WorkoutError ? error.kind : 'other'
  }
  return undefined
}

describe('flattening', () => {
  it('expands the nested fixture the way Swift does', () => {
    const flat = flatten(fixture('relative-nested'))
    expect(flat.totalSeconds).toBe(35)
    expect(flat.steps.map((step) => step.sourcePath)).toEqual([[0], [1, 0], [1, 1, 0], [1, 1, 0], [1, 0], [1, 1, 0], [1, 1, 0], [2]])
    expect(flat.steps.map((step) => step.startSeconds)).toEqual([0, 10, 15, 17.5, 20, 25, 27.5, 30])
    expect(flat.steps.map((step) => step.seconds)).toEqual([10, 5, 2.5, 2.5, 5, 2.5, 2.5, 5])
  })

  it('matches the golden leaves at FTP 200', () => {
    const golden = swiftFixture('workout-domain-v1.json') as {
      cases: { workout: string; ftpWatts: number; totalSeconds: number; flattened: Record<string, unknown>[] }[]
    }
    for (const example of golden.cases) {
      const flat = flatten(fixture(example.workout.replace(/\.json$/u, '')))
      expect(flat.totalSeconds).toBe(example.totalSeconds)
      expect(flat.steps).toHaveLength(example.flattened.length)
      flat.steps.forEach((step, index) => {
        const want = example.flattened[index]!
        const scale = flat.mode === 'relative' ? example.ftpWatts : 1
        expect(step.sourcePath).toEqual(want.sourcePath)
        expect(step.startSeconds).toBe(want.startSeconds)
        expect(step.seconds).toBe(want.seconds)
        if (step.target.kind === 'steady') expect(step.target.value * scale).toBe(want.targetWatts)
        else {
          expect(step.target.from * scale).toBe(want.fromWatts)
          expect(step.target.to * scale).toBe(want.toWatts)
        }
      })
    }
  })

  it('keeps the absolute fixture in watts, cadence and all', () => {
    const workout = fixture('absolute-ramp')
    expect(flatten(workout).totalSeconds).toBe(20)
    expect(workout.structure.steps[1]).toMatchObject({ type: 'ramp', cadence: { min: 80, max: 90 } })
    // `"cadence": null` reads as no cadence, as in Swift.
    expect((workout.structure.steps[2] as { cadence?: unknown }).cadence).toBeUndefined()
  })

  it('refuses what cannot be ridden', () => {
    expect(kind(() => flatten(makeWorkout([])))).toBe('invalidStructure')
    expect(kind(() => flatten(makeWorkout([steady(0, 1)])))).toBe('invalidDuration')
    expect(kind(() => flatten(makeWorkout([ramp(5, -1, 1)])))).toBe('invalidTarget')
    expect(kind(() => flatten(makeWorkout([repeat(0, [steady(1, 1)])])))).toBe('invalidStructure')
    expect(kind(() => flatten(makeWorkout([repeat(2, [])])))).toBe('invalidStructure')
    expect(kind(() => flatten(makeWorkout([steady(1, 1, { cadence: { min: 95, max: 80 } })])))).toBe('invalidCadence')
    expect(kind(() => flatten(makeWorkout([steady(1e308, 1), steady(1e308, 1)])))).toBe('arithmeticOverflow')
    expect(kind(() => flatten(makeWorkout([steady(1, Number.POSITIVE_INFINITY)])))).toBe('invalidTarget')
  })
})

describe('the document', () => {
  it('reads and writes the same JSON, names and cadence included', () => {
    const json = {
      schemaVersion: 1,
      structure: {
        targetMode: 'relative',
        tolerance: 0.05,
        steps: [
          { type: 'ramp', seconds: 600, from: 0.5, to: 0.75, name: 'Warm-up' },
          { type: 'repeat', times: 3, steps: [{ type: 'steady', seconds: 60, target: 1.2, cadence: { min: 90, max: 100 } }, { type: 'steady', seconds: 30, target: 0.5, cadence: 85 }] },
        ],
      },
    }
    expect(workoutToJSON(parseWorkout(json))).toEqual(json)
  })

  it('refuses what the app refuses to decode', () => {
    for (const bad of [
      { schemaVersion: 2, structure: { targetMode: 'relative', tolerance: 0.05, steps: [] } },
      { schemaVersion: 1, structure: { targetMode: 'relative', steps: [] } },
      { schemaVersion: 1, structure: { targetMode: 'relative', tolerance: 0.05, steps: [{ type: 'free' }] } },
      { schemaVersion: 1, structure: { targetMode: 'sideways', tolerance: 0.05, steps: [] } },
      { schemaVersion: 1, structure: { targetMode: 'relative', tolerance: 0.05, steps: [{ type: 'repeat', times: 1.5, steps: [] }] } },
      { schemaVersion: 1, structure: { targetMode: 'relative', tolerance: 0.05, steps: [{ type: 'steady', seconds: '5', target: 1 }] } },
      null,
      'text',
      [],
    ]) {
      expect(kind(() => parseWorkout(bad))).toBeDefined()
    }
    expect(kind(() => parseWorkout({ schemaVersion: 2, structure: {} }))).toBe('unsupportedVersion')
  })

  it('names a step trimmed, and a blank name takes it away', () => {
    const step = steady(60, 0.5)
    expect(named(step, '  Hard  ')).toEqual({ ...step, name: 'Hard' })
    expect(named({ ...step, name: 'Hard' }, '   ')).toEqual(step)
    const repeated = repeat(2, [step])
    expect(named(repeated, 'x')).toBe(repeated)
  })
})

describe('what the editor allows', () => {
  const deep = (levels: number): Step[] => {
    let steps: Step[] = [steady(60, 0.5)]
    for (let level = 0; level < levels; level += 1) steps = [repeat(2, steps)]
    return steps
  }

  it('limits nesting to eight levels, repeats to 50 and the expansion to 10,000 blocks', () => {
    expect(isEditable(deep(8))).toBe(true)
    expect(isEditable(deep(9))).toBe(false)
    expect(isEditable([repeat(50, [steady(1, 1)])])).toBe(true)
    expect(isEditable([repeat(51, [steady(1, 1)])])).toBe(false)
    expect(isEditable([repeat(50, [repeat(50, [repeat(5, [steady(1, 1)])])])])).toBe(false)
    expect(isEditable([repeat(50, [repeat(50, [repeat(4, [steady(1, 1)])])])])).toBe(true)
    expect(isEditable([])).toBe(false)
    expect(isEditable([steady(0, 1)])).toBe(false)
  })
})

describe('planned metrics from the Swift fixture', () => {
  const golden = swiftFixture('planned-metrics-v1.json') as {
    cases: {
      name: string
      ftpWatts: number
      durationSeconds: number
      intensityFactor: number
      trainingStressScore: number
      peakWatts: number
      displayed: { duration: number; intensityFactor: number; trainingStressScore: number; peakWatts: number }
      workout: unknown
    }[]
  }

  it.each(golden.cases)('$name at $ftpWatts W', (example) => {
    const metrics = plannedMetrics(parseWorkout(example.workout), example.ftpWatts)
    expect(metrics.duration).toBe(example.durationSeconds)
    expect(metrics.intensityFactor).toBeCloseTo(example.intensityFactor, 12)
    expect(metrics.trainingStressScore).toBeCloseTo(example.trainingStressScore, 9)
    expect(metrics.peakWatts).toBeCloseTo(example.peakWatts, 9)
    expect(metrics.displayed).toEqual(example.displayed)
  })

  it('leaves out what needs an FTP, never showing 0', () => {
    const relative = plannedMetrics(makeWorkout([steady(3600, 0.8)]), null)
    expect(relative.intensityFactor).toBeCloseTo(0.8, 12)
    expect(relative.trainingStressScore).toBeCloseTo(64, 9)
    expect(relative.peakWatts).toBeNull()
    const absolute = plannedMetrics(makeWorkout([steady(3600, 200)], 'absolute'), null)
    expect(absolute.intensityFactor).toBeNull()
    expect(absolute.trainingStressScore).toBeNull()
    expect(absolute.peakWatts).toBe(200)
    expect(kind(() => plannedMetrics(makeWorkout([steady(60, 1)]), 0))).toBe('invalidFTP')
    expect(kind(() => plannedMetrics(makeWorkout([steady(60, 1)]), Number.NaN))).toBe('invalidFTP')
  })
})
