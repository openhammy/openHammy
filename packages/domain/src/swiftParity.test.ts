import { describe, expect, it } from 'vitest'
import { editorContent, summaryLabel, zoneLine, contentDuration, contentIntensity, contentPeak, contentStress } from './editorContent'
import { clock, roundHalfAway } from './format'
import {
  type LibraryQuery,
  cardSummary,
  chartScale,
  chartSegments,
  detailCaption,
  durationLabel,
  durationOf,
  focusesIn,
  isFreeEffort,
  libraryMenu,
  listingOf,
  metricsOf,
  openEndedTitle,
  orderCurated,
  orderMine,
  outlineOf,
  previewSteps,
  relativeSegments,
  structureItems,
  profileOf,
} from './libraryWorkout'
import { phaseZonesText, rowTitle, targetLine, workoutPhases } from './outline'
import { WorkoutDraft } from './workoutDraft'
import { catalog, expected, libraryWorkout } from './swiftFixtures'
import {
  goalsText,
  phaseLabel,
  phaseRuns,
  ridesFigure,
  ridesText,
  slotSubtitle,
  stripLevels,
  summaryParts,
  weekHasTest,
  weekHeading,
  weekHours,
  weekStress,
  weekTitle,
  workoutsInWeek,
  slotDurationText,
} from './catalog'

// Every number and sentence below is compared with what the Swift domain computed (see
// Tests/WorkoutDomainTests/WebLibraryExport.swift). The web must show what the iPhone shows.

const locale = 'en-US'
const close = (actual: number | null | undefined, wanted: number | null | undefined) => {
  if (wanted == null) expect(actual ?? null).toBeNull()
  else expect(actual).toBeCloseTo(wanted, 9)
}

describe('the catalog file', () => {
  it('holds the same workouts the Swift catalog does', () => {
    expect(catalog.library.map((workout) => workout.id)).toEqual(expected.library.map((workout) => workout.id))
    expect(catalog.collections.map((collection) => collection.id)).toEqual(expected.collections.map((collection) => collection.id))
  })
})

describe.each(expected.library)('library workout $id', (want) => {
  const workout = libraryWorkout(want.id)

  it('has the length, caption and menu Swift gives it', () => {
    expect(durationOf(workout)).toBe(want.duration)
    expect(durationLabel(workout)).toBe(want.durationText)
    expect(workout.openEnded).toBe(want.isOpenEnded)
    expect(previewSteps(workout)).toHaveLength(want.previewStepCount)
    expect(detailCaption(workout)).toBe(want.detailCaption)
    expect(libraryMenu(workout, false)).toEqual(want.menu)
  })

  describe.each(want.byFTP)('at FTP $ftpWatts', (figures) => {
    const ftp = figures.ftpWatts ?? null

    it('works out the same planned load', () => {
      const metrics = metricsOf(workout, ftp)
      if (figures.metrics == null) {
        expect(metrics).toBeNull()
        return
      }
      expect(metrics).not.toBeNull()
      close(metrics!.duration, figures.metrics.duration)
      close(metrics!.intensityFactor, figures.metrics.intensityFactor)
      close(metrics!.trainingStressScore, figures.metrics.trainingStressScore)
      close(metrics!.peakWatts, figures.metrics.peakWatts)
      expect(metrics!.displayed.duration).toBe(figures.metrics.displayedDuration)
      expect(metrics!.displayed.intensityFactor ?? null).toBe(figures.metrics.displayedIntensityFactor ?? null)
      expect(metrics!.displayed.trainingStressScore ?? null).toBe(figures.metrics.displayedTrainingStressScore ?? null)
      expect(metrics!.displayed.peakWatts ?? null).toBe(figures.metrics.displayedPeakWatts ?? null)
    })

    it('words the card and the listing the same', () => {
      expect(cardSummary(workout, ftp, locale)).toBe(figures.summary)
      const listing = listingOf(workout, ftp)
      expect(listing.name).toBe(figures.listing.name)
      expect(listing.focus).toBe(figures.listing.focus)
      expect(listing.durationSeconds).toBe(figures.listing.durationSeconds ?? null)
      expect(listing.plannedTSS).toBe(figures.listing.plannedTSS ?? null)
    })

    it('lists the same structure rows', () => {
      const rows = outlineOf(workout, ftp) ?? []
      expect(rows).toHaveLength(figures.outline.length)
      rows.forEach((row, index) => {
        const want = figures.outline[index]!
        expect(row.path).toEqual(want.path)
        expect(row.role.kind).toBe(want.role)
        if (row.role.kind === 'repeat') expect(row.role.times).toBe(want.times)
        expect(row.seconds).toBe(want.seconds)
        expect(row.isRamp).toBe(want.isRamp)
        expect(row.name ?? undefined).toBe(want.name)
        expect(`${index} ${rowTitle({ ...row, name: null })}`).toBe(`${index} ${want.roleTitle}`)
        expect(targetLine(row) ?? undefined).toBe(want.targetText)
        expect(row.target?.startPercent ?? undefined).toBe(want.startPercent)
        expect(row.target?.endPercent ?? undefined).toBe(want.endPercent)
        expect(row.target?.startWatts ?? undefined).toBe(want.startWatts)
        expect(row.target?.endWatts ?? undefined).toBe(want.endWatts)
        expect(row.target?.startZone ?? undefined).toBe(want.startZone)
        expect(row.target?.endZone ?? undefined).toBe(want.endZone)
      })
    })

    it('splits the time into the same warm-up, work and easy parts', () => {
      const rows = outlineOf(workout, ftp) ?? []
      const phases = workoutPhases(profileOf(workout), rows)
      expect(phases.map((phase) => ({ kind: phase.kind, seconds: phase.seconds, zones: phaseZonesText(phase) ?? undefined }))).toEqual(
        figures.phases.map((phase) => ({ kind: phase.kind, seconds: phase.seconds, zones: phase.zones })),
      )
    })

    it('draws the same blocks', () => {
      const scale = chartScale(workout, ftp)
      expect(scale.divisor).toBe(figures.chartScale.divisor)
      expect(scale.knowsFTP).toBe(figures.chartScale.knowsFTP)
      expect(scale.wattsPerUnit ?? undefined).toBe(figures.chartScale.wattsPerUnit)
      const segments = chartSegments(workout, ftp)
      expect(segments).toHaveLength(figures.chartSegments.length)
      segments.forEach((segment, index) => {
        const want = figures.chartSegments[index]!
        expect(segment.start).toBe(want.start)
        expect(segment.duration).toBe(want.duration)
        close(segment.startIntensity, want.startIntensity)
        close(segment.endIntensity, want.endIntensity)
        expect(segment.zone ?? undefined).toBe(want.zone)
      })
      const relative = relativeSegments(profileOf(workout))
      expect(relative).toHaveLength(figures.relativeSegments.length)
      relative.forEach((segment, index) => {
        const want = figures.relativeSegments[index]!
        close(segment.startIntensity, want.startIntensity)
        close(segment.endIntensity, want.endIntensity)
        expect(segment.zone ?? undefined).toBe(want.zone)
      })
    })

    it('lists the same Structure items', () => {
      const rows = outlineOf(workout, ftp) ?? []
      const items = structureItems(workout, rows)
      expect(items).toHaveLength(figures.structure.length)
      items.forEach((item, index) => {
        const want = figures.structure[index]!
        expect(item.kind).toBe(want.kind)
        if (item.kind === 'openEnded') {
          expect(openEndedTitle).toBe(want.title)
          return
        }
        expect(item.row.path).toEqual(want.path)
        expect(isFreeEffort(workout, item.row)).toBe(want.isFreeEffort)
        const title = isFreeEffort(workout, item.row) ? 'Free effort' : rowTitle(item.row)
        expect(title).toBe(want.title)
      })
    })

    it('shows the editor the same summary', () => {
      const content = editorContent(workout.document.structure.steps, ftp)
      expect(summaryLabel(content, locale)).toBe(figures.editor.summaryLabel)
      expect(contentDuration(content)).toBe(figures.editor.durationText)
      expect(contentIntensity(content, locale) ?? undefined).toBe(figures.editor.intensity)
      expect(contentStress(content) ?? undefined).toBe(figures.editor.stress)
      expect(contentPeak(content) ?? undefined).toBe(figures.editor.peak)
      const draft = new WorkoutDraft(workout.document.structure.steps)
      const first = draft.stepPaths[0]
      expect(first === undefined ? undefined : `${zoneLine(content, first)} · or drag the handles on the chart`).toBe(figures.editor.zoneLine)
      expect(first === undefined ? undefined : draft.placeText(first)).toBe(figures.editor.placeText)
    })
  })
})

describe('the Library order, search and chips', () => {
  const listings = (ftp: number | null) => catalog.library.map((workout) => listingOf(workout, ftp))

  it.each(expected.queries.map((query, index) => ({ ...query, index })))(
    'answers query #$index (search "$search", focus $focus, $duration, $stress) at FTP $ftpWatts',
    (query) => {
      const q: LibraryQuery = {
        search: query.search,
        focus: query.focus ?? null,
        duration: (query.duration as LibraryQuery['duration']) ?? null,
        stress: (query.stress as LibraryQuery['stress']) ?? null,
      }
      const all = listings(query.ftpWatts ?? null)
      expect(orderCurated(all, q).map((listing) => listing.id)).toEqual(query.curated)
      expect(orderMine(all, q).map((listing) => listing.id)).toEqual(query.mine)
      expect(focusesIn(all)).toEqual(query.focuses)
    },
  )
})

describe.each(expected.collections)('collection $id', (want) => {
  const collection = catalog.collections.find((candidate) => candidate.id === want.id)!

  it('says the same things about itself', () => {
    expect(ridesText(collection)).toBe(want.ridesText)
    expect(ridesFigure(collection)).toBe(want.ridesFigure)
    expect(goalsText(collection)).toBe(want.goalsText)
    const levels = stripLevels(collection)
    levels.forEach((level, index) => close(level, want.stripLevels[index]))
    expect(levels).toHaveLength(want.stripLevels.length)
    expect(
      phaseRuns(collection).map((run) => ({ phase: run.phase, from: run.from, to: run.to, focus: run.focus ?? undefined, label: phaseLabel(run) })),
    ).toEqual(want.phaseRuns)
    expect(collection.startTest.id).toBe(want.startTest)
    expect(workoutsInWeek(collection, 1, false).map((item) => item.id)).toEqual(want.firstWeekWithoutFTP)
  })

  it('lists the same weeks and workouts with the same figures', () => {
    expect(collection.weeks).toHaveLength(want.weeks.length)
    collection.weeks.forEach((week, index) => {
      const wantWeek = want.weeks[index]!
      expect(week.phase).toBe(wantWeek.phase)
      expect(weekTitle(collection, index + 1)).toBe(wantWeek.title)
      expect(weekHeading(collection, index + 1)).toBe(wantWeek.heading)
      close(weekHours(week), wantWeek.hours)
      expect(weekHasTest(week)).toBe(wantWeek.hasTest)
      expect(week.workouts.map((item) => item.id)).toEqual(wantWeek.workouts.map((item) => item.id))
      week.workouts.forEach((item, slot) => {
        const wantSlot = wantWeek.workouts[slot]!
        expect(slotDurationText(item)).toBe(wantSlot.durationText)
        expect(item.isLongRide).toBe(wantSlot.isLongRide)
        expect(item.test !== null).toBe(wantSlot.isTest)
        for (const subtitle of wantSlot.subtitles) expect(slotSubtitle(item, subtitle.ftpWatts ?? null)).toBe(subtitle.text)
      })
      for (const figures of wantWeek.byFTP) {
        expect(weekStress(week, figures.ftpWatts ?? null) ?? undefined).toBe(figures.stress)
        expect(summaryParts(week.workouts, figures.ftpWatts ?? null)).toEqual(figures.summaryParts)
      }
    })
  })
})

describe('formatting', () => {
  it('rounds halves away from zero like Swift', () => {
    expect([0.5, 1.5, 2.5, -0.5, -1.5, 2.4999].map(roundHalfAway)).toEqual([1, 2, 3, -1, -2, 2])
  })
  it.each(expected.editorValues.durationText)('shows $seconds s as $clock on the clock', ({ seconds, clock: want }) => {
    expect(clock(seconds)).toBe(want)
  })
})
