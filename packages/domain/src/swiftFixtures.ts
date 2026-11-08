// Test support: the files the Swift domain computed, frozen here as openHammy's own regression
// baseline. The web client and the domain are compared with them, so a change that drifts from the
// numbers and wording the iPhone app produced fails a test. Nothing regenerates them any more.

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Catalog, parseCatalog } from './catalog'
import type { FtpTestKind } from './libraryWorkout'

const here = dirname(fileURLToPath(import.meta.url))

function readJSON(path: string): unknown {
  return JSON.parse(readFileSync(resolve(here, path), 'utf8')) as unknown
}

export const catalog: Catalog = parseCatalog(readJSON('../../catalog/catalog.json'))

/** The frozen workout-domain fixtures (`fixtures/swift`). */
export const swiftFixture = (name: string): unknown => readJSON(`fixtures/swift/${name}`)

// What the Swift domain computed (fixtures/swift/web-library-v1.json). Typed loosely:
// the tests read only the parts they compare.
export interface ExpectedFigures {
  ftpWatts?: number
  summary: string
  listing: { name: string; focus: string; durationSeconds: number | null; plannedTSS: number | null }
  metrics: {
    duration: number
    intensityFactor: number | null
    trainingStressScore: number | null
    peakWatts: number | null
    displayedDuration: number
    displayedIntensityFactor: number | null
    displayedTrainingStressScore: number | null
    displayedPeakWatts: number | null
  } | undefined
  outline: {
    path: number[]
    role: string
    times?: number
    seconds: number
    isRamp: boolean
    name?: string
    roleTitle: string
    targetText?: string
    startPercent?: number
    endPercent?: number
    startWatts?: number
    endWatts?: number
    startZone?: number
    endZone?: number
  }[]
  phases: { kind: string; seconds: number; zones?: string }[]
  chartSegments: { start: number; duration: number; startIntensity: number; endIntensity: number; zone?: number }[]
  chartScale: { divisor: number; knowsFTP: boolean; wattsPerUnit?: number }
  relativeSegments: { start: number; duration: number; startIntensity: number; endIntensity: number; zone?: number }[]
  structure: { kind: string; path?: number[]; title?: string; detail?: string; isFreeEffort?: boolean }[]
  editor: {
    summaryLabel: string
    durationText: string
    intensity?: string
    stress?: string
    peak?: string
    zoneLine?: string
    placeText?: string
  }
}

export interface ExpectedWorkout {
  id: string
  duration: number
  durationText: string
  isOpenEnded: boolean
  previewStepCount: number
  detailCaption: string
  menu: string[]
  byFTP: ExpectedFigures[]
}

export interface ExpectedCollection {
  id: string
  ridesText: string
  ridesFigure: string
  goalsText: string
  stripLevels: number[]
  phaseRuns: { phase: string; from: number; to: number; focus?: string; label: string }[]
  weeks: {
    phase: string
    title: string
    heading: string
    hours: number
    hasTest: boolean
    workouts: {
      id: string
      durationText: string
      isLongRide: boolean
      isTest: boolean
      subtitles: { ftpWatts?: number; text: string }[]
    }[]
    byFTP: { ftpWatts?: number; stress?: number; summaryParts: string[] }[]
  }[]
  startTest: string
  firstWeekWithoutFTP: string[]
}

export interface ExpectedScenario {
  name: string
  steps: unknown[]
  ops: {
    op: string
    path?: number[]
    source?: number[]
    target?: number[]
    gap?: number
    offset?: number
    times?: number
    step?: unknown
    name?: string
  }[]
  results: {
    applied?: boolean
    steps: string
    selection?: number[]
    canUndo: boolean
    canRedo: boolean
    rows: string[]
    canSave: boolean
  }[]
}

export interface ExpectedWeb {
  library: ExpectedWorkout[]
  queries: {
    search: string
    focus?: string
    duration?: string
    stress?: string
    ftpWatts?: number
    curated: string[]
    mine: string[]
    focuses: string[]
  }[]
  collections: ExpectedCollection[]
  editorValues: {
    durationSeconds: { input: string; seconds?: number }[]
    durationText: { seconds: number; text: string; clock: string }[]
    target: { input: string; unit: 'percent' | 'watts'; ftpWatts?: number; target?: number }[]
    nudgeDuration: { seconds: number; steps: number; result: number }[]
    nudgeTarget: { target: number; steps: number; result: number }[]
    switchKind: { step: unknown; toRamp: boolean; result?: unknown }[]
  }
  scenarios: ExpectedScenario[]
}

export const expected = swiftFixture('web-library-v1.json') as ExpectedWeb

export const libraryWorkout = (id: string) => {
  const found = catalog.library.find((workout) => workout.id === id)
  if (found === undefined) throw new Error(`The catalog has no workout ${id}.`)
  return found
}

export type { FtpTestKind }

/**
 * What the Swift domain computed for the Plan and Today (fixtures/swift/web-plan-v1.json):
 * days, weeks, months, edits, collections on the Plan, merges. Typed loosely: the tests read only the parts
 * they compare.
 */
export const planFixture: any = readJSON('fixtures/swift/web-plan-v1.json')
