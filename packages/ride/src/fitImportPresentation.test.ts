// Ported one to one from the Swift suite FITImportPresentationTests: each case keeps its Swift name,
// its fixture file and its figures. The messages that named the app say openHammy.
import { steady, workoutSteps } from '@openhammy/domain'
import { describe, expect, it } from 'vitest'
import { FitWorkoutImport, fitImportErrorText } from './fitWorkoutImport'
import {
  type FitImportStage,
  type FitImportSummary,
  canPresentFitImport,
  importedLibraryWorkout,
  importedWorkoutName,
  readFitImport,
  routeIncomingLink,
  unreadableFitImport,
} from './fitImportPresentation'
import { activityFile, intervalsFile, stepSpec, time, workoutFile } from './fitWorkoutFixtures'

const ready = (stage: FitImportStage): FitImportSummary => {
  if (stage.kind !== 'ready') throw new Error(`not ready: ${stage.kind}`)
  return stage.summary
}

describe('FITImportPresentationTests', () => {
  // MARK: Summary

  it('theSummaryCountsStepsOncePlayedOutAndGivesTheLength', () => {
    const summary = ready(readFitImport(intervalsFile(), 'intervals.fit', 250))
    // Warm-up, 2 × (4 min, 2 min), cool-down: 6 steps, 10 + 12 + 5 minutes.
    expect(summary.headline).toBe('Imported 6 steps · 27:00')
    expect(summary.workoutName).toBe('Two hard')
    expect(summary.detail).toBe('Imported from intervals.fit')
    expect(summary.changes).toEqual([])
    expect(summary.changesHeading).toBeNull()
  })

  it('oneStepIsNotPlural', () => {
    const stage = readFitImport(workoutFile([time(300, { low: 90, high: 90 })]), 'one.fit', null)
    expect(ready(stage).headline).toBe('Imported 1 step · 5:00')
  })

  it('aFileWithoutAWorkoutNameTakesTheFileName', () => {
    const stage = readFitImport(workoutFile([time(300, { low: 90, high: 90 })], { name: null }), 'Tuesday VO2.fit', null)
    expect(ready(stage).workoutName).toBe('Tuesday VO2')
  })

  it('aFileNamedOnlyByItsExtensionStillGetsAName', () => {
    expect(importedWorkoutName(null, '.fit')).toBe('Imported workout')
    expect(importedWorkoutName('', 'ride.FIT')).toBe('ride')
    expect(importedWorkoutName('Climbs', 'ride.fit')).toBe('Climbs')
  })

  it('aLongNameIsCutToWhatTheEditorTakes', () => {
    expect(importedWorkoutName(`  ${'w'.repeat(130)}  `, 'ride.fit')).toBe('w'.repeat(120))
    expect(importedWorkoutName(`${'a'.repeat(119)}🚴🚴`, 'ride.fit')).toBe('a'.repeat(119))
    const stage = readFitImport(workoutFile([time(300, { low: 90, high: 90 })], { name: null }), `${'Long ride '.repeat(21)}.fit`, null)
    expect(ready(stage).workoutName).toBe('Long ride '.repeat(12).trimEnd())
  })

  it('everyChangeTheImporterMadeIsListedInTheSummary', () => {
    const stage = readFitImport(
      workoutFile([
        stepSpec({ duration: 5, durationValue: null, target: 4, targetValue: 0, low: 1_200, high: 1_200 }),
        stepSpec({ duration: 0, durationValue: 60_000, target: 1, targetValue: 2 }),
        stepSpec({ duration: 0, durationValue: 60_000, target: 2, targetValue: null }),
      ]),
      'mixed.fit',
      200,
    )
    const summary = ready(stage)
    expect(summary.changesHeading).toBe('What openHammy changed')
    expect(summary.changes).toEqual([
      'Watts converted to % FTP at 200 W (step 1)',
      '1 open step given fixed lengths (step 1)',
      'Heart-rate target replaced by power (step 2)',
      '1 step without a target set to 50% FTP, free ride (step 3)',
    ])
  })

  it('theWorkoutForTheEditorIsACustomOneWithTheImportDetail', () => {
    const summary = ready(readFitImport(intervalsFile(), 'intervals.fit', null))
    const workout = importedLibraryWorkout(summary, 'fixed')
    expect(workout.id).toBe('fixed')
    expect(workout.name).toBe('Two hard')
    expect(workout.focus).toBe('Custom')
    expect(workout.detail).toBe('Imported from intervals.fit')
    expect(workoutSteps(workout)).toEqual(summary.steps)
  })

  // MARK: Stages

  it('aWattsWorkoutWithoutAnFTPAsksForOne', () => {
    const data = workoutFile([time(300, { low: 1_200, high: 1_250 })])
    expect(readFitImport(data, 'w.fit', null)).toEqual({ kind: 'needsFTP', message: 'This workout uses watts. Enter your FTP to turn them into a share of it.' })
  })

  it('theSameWattsWorkoutIsReadOnceAnFTPIsGiven', () => {
    const data = workoutFile([time(300, { low: 1_200, high: 1_200 })])
    const summary = ready(readFitImport(data, 'w.fit', 200))
    expect(summary.changes).toEqual(['Watts converted to % FTP at 200 W (step 1)'])
    expect(summary.steps).toEqual([steady(300, 1)])
  })

  it('aRefusalIsTheDecodersSentence', () => {
    expect(readFitImport(activityFile(), 'ride.fit', 250)).toEqual({ kind: 'refused', message: fitImportErrorText({ kind: 'recordedRide' }) })
    expect(readFitImport(Uint8Array.from([1, 2, 3]), 'x.fit', null)).toEqual({ kind: 'refused', message: "This isn't a FIT file, or it is damaged." })
    const distance = workoutFile([stepSpec({ duration: 1, durationValue: 5_000 })])
    expect(readFitImport(distance, 'd.fit', 250)).toEqual({
      kind: 'refused',
      message: "Step 1 ends on a distance, which openHammy can't ride. Change it to a time in the source app and export again.",
    })
  })

  it('aFileOverTheSizeLimitIsRefusedWithoutBeingRead', () => {
    const big = new Uint8Array(FitWorkoutImport.maximumBytes + 1)
    expect(readFitImport(big, 'big.fit', null)).toEqual({ kind: 'refused', message: fitImportErrorText({ kind: 'fileTooLarge' }) })
  })

  it('anUnreadableFileHasItsOwnSentence', () => {
    expect(unreadableFitImport).toEqual({ kind: 'refused', message: "openHammy couldn't open this file. Try choosing it again." })
  })

  // MARK: Routing

  it('aFitFileOpensTheImport', () => {
    const url = new URL('file:///private/var/mobile/Inbox/Workout.fit')
    expect(routeIncomingLink(url)).toEqual({ kind: 'fitFile', url })
    const upper = new URL('file:///tmp/WORKOUT.FIT')
    expect(routeIncomingLink(upper)).toEqual({ kind: 'fitFile', url: upper })
  })

  it('otherFilesAndLinksAreIgnored', () => {
    expect(routeIncomingLink(new URL('file:///tmp/workout.zwo'))).toEqual({ kind: 'ignored' })
    expect(routeIncomingLink(new URL('file:///tmp/fit'))).toEqual({ kind: 'ignored' })
    expect(routeIncomingLink(new URL('example-strava://example.org/strava?code=x'))).toEqual({ kind: 'ignored' })
    expect(routeIncomingLink(new URL('https://example.com/workout.fit'))).toEqual({ kind: 'ignored' })
  })

  it('theSummaryWaitsForTheTabsAndAClearScreen', () => {
    expect(canPresentFitImport(true, false)).toBe(true)
    expect(canPresentFitImport(false, false)).toBe(false)
    expect(canPresentFitImport(true, true)).toBe(false)
  })
})
