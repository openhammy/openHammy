import { describe, expect, it } from 'vitest'
import {
  type AdditionChoices,
  PlanError,
  addPlacements,
  addToPlan,
  addedToPlan,
  additionButtonTitle,
  additionMessage,
  additionTitle,
  additionTotals,
  assignWeekdays,
  availableWeekdays,
  canCopyLastWeek,
  choicePlacements,
  clashNote,
  copyLastWeek,
  copyWeek,
  daysNote,
  defaultWeekdays,
  dropEntry,
  entriesOn,
  firstFreeDay,
  firstMonday,
  forYourGoals,
  pickerOrder,
  inPlan,
  liveEntries,
  mergeEntries,
  moveEntry,
  nextEntry,
  pickedText,
  reinstateEntry,
  removeEntry,
  removalTitle,
  removeUpcoming,
  requiredDays,
  settleStart,
  startingChoices,
  thisWeekAllowed,
  undoAddition,
  upcomingEntries,
  upcomingText,
  willAdd,
  addOnFreeDay,
  canUseCollections,
  fingerprintOf,
  isClash,
  requiredFor,
  type ClashResolution,
  type Plan,
  type PlanEntry,
} from './index'
import {
  addDays,
  dayDate,
  daysBetween,
  firstAddDay,
  isInSameMonth,
  monthStartAdding,
  monthStartOf,
  movingWeeks,
  planDayOf,
  weekStartOf,
  weekdayOf,
  weeksFrom,
} from './planDay'
import { fixtureId, plannedFromFixture, removedAt, worldFrom } from './planFixtures'
import {
  buildMonth,
  buildWeek,
  comingUp,
  deletedMessage,
  dayHeading,
  entryCaption,
  itemDetail,
  loadLine,
  loadTotal,
  markerWord,
  relativeWeek,
  shownEntry,
  stateWord,
  stillToRideLine,
  weekRange,
  planViewMode,
  planViewStorageKey,
  plannedStress,
} from './planWeek'
import { aheadDetail, dayBars, daysAhead, dayName, effortWord, goalWorkoutDetail, lastRideKicker, libraryWorkoutOf, nextLine, plannedDuration, plannedSummary, quickPicks, restDay, shownSuggestion, showsNoLoadYet, suggestionsFor, todayCard, weekTotal } from './todayBoard'
import { catalog, planFixture } from './swiftFixtures'

// Every number and sentence below is compared with what the Swift domain computed (see
// Tests/WorkoutDomainTests/WebPlanExport.swift). The Plan and Today must show what the iPhone shows.

/* eslint-disable @typescript-eslint/no-explicit-any */
const worlds: any[] = planFixture.worlds
const close = (actual: number | null | undefined, wanted: number | null | undefined) => {
  if (wanted == null) expect(actual ?? null).toBeNull()
  else expect(actual).toBeCloseTo(wanted, 9)
}

const statusJSON = (status: any) => (status.kind === 'done' ? { kind: 'done', rideID: status.rideId } : { kind: status.kind })
const actionJSON = (action: any) => {
  switch (action.kind) {
    case 'openRide':
      return { kind: 'openRide', id: action.rideId }
    case 'openWorkout':
      return { kind: 'openWorkout', id: action.entryId }
    default:
      return { kind: 'addWorkout', day: action.day }
  }
}

function inputsOf(world: ReturnType<typeof worldFrom>) {
  return { plan: world.plan, today: world.today, rides: world.rides, deletedRides: world.deletedRides, ftpWatts: world.ftpWatts, timeZone: world.timeZone }
}

describe('days', () => {
  it('counts weekdays, weeks and months as PlanDay does', () => {
    for (const expected of planFixture.days) {
      const day = expected.day as string
      expect(weekdayOf(day), day).toBe(expected.weekday)
      expect(weekStartOf(day), day).toBe(expected.weekStart)
      expect(monthStartOf(day), day).toBe(expected.monthStart)
      expect([-14, -1, 0, 1, 2, 13].map((months) => monthStartAdding(day, months)), day).toEqual(expected.monthStartAdding)
      expect([-366, -7, -1, 1, 7, 31, 365].map((days) => addDays(day, days)), day).toEqual(expected.adding)
      expect(['2026-10-12', '2026-12-31', '2028-02-29', '2024-01-01'].map((other) => daysBetween(day, other)), day).toEqual(expected.daysTo)
      expect(['2026-10-01', '2026-11-01', '2025-10-12'].map((other) => isInSameMonth(day, other)), day).toEqual(expected.sameMonthAs)
      expect([-2, -1, 1, 3].map((weeks) => movingWeeks(day, weeks)), day).toEqual(expected.movingWeeks)
      expect(['2026-10-14', '2026-10-11', '2027-01-01'].map((today) => weeksFrom(day, today)), day).toEqual(expected.weeksFrom)
      expect(['2026-10-14', '2026-10-26', '2026-10-05'].map((today) => firstAddDay(weekStartOf(day), today)), day).toEqual(expected.firstAddDay)
    }
  })

  it('places an instant on the day it falls on where the rider is', () => {
    for (const expected of planFixture.placement) {
      for (const [zone, day] of Object.entries<string>(expected.days)) {
        expect(planDayOf(new Date(expected.instant), zone), `${expected.instant} in ${zone}`).toBe(day)
      }
    }
  })
})

describe('weeks', () => {
  for (const json of worlds) {
    it(`reads the ${json.world.name} plan week by week`, () => {
      const world = worldFrom(json.world)
      const inputs = inputsOf(world)
      expect(json.weeks.length).toBeGreaterThan(0)
      for (const expected of json.weeks) {
        const week = buildWeek(inputs, expected.containing)
        const label = `${world.name} week of ${expected.containing}`
        expect(week.start, label).toBe(expected.start)
        expect(week.today, label).toBe(expected.today)
        expect(week.days.map((day) => day.day), label).toEqual(expected.days.map((day: any) => day.day))
        week.days.forEach((day, index) => {
          const wanted = expected.days[index]
          expect(day.isToday, `${label} ${day.day}`).toBe(wanted.isToday)
          expect(day.isRest, `${label} ${day.day}`).toBe(wanted.isRest)
          expect(day.rides, `${label} ${day.day}`).toBe(wanted.rides)
          close(day.riddenStress, wanted.riddenStress)
          expect(day.items.map((item) => item.entry.id), `${label} ${day.day}`).toEqual(wanted.items.map((item: any) => item.id))
          day.items.forEach((item, at) => {
            const entry = wanted.items[at]
            expect(statusJSON(item.status)).toEqual(entry.status)
            close(item.plannedStress, entry.plannedStress)
            close(item.riddenStress, entry.riddenStress)
            close(item.shownStress, entry.shownStress)
            expect(stateWord(item.status)).toBe(entry.badge)
            expect(itemDetail(item, plannedDuration(item.entry.workout, catalog)), `${label} ${item.entry.workout.name}`).toBe(entry.detail)
          })
        })
        const load = week.load
        for (const key of ['ridden', 'rides', 'toCome', 'missed', 'missedStress', 'unknownEntries'] as const) close(load[key], expected.load[key])
        close(load.planned, expected.load.planned)
        expect(loadTotal(load), label).toBe(expected.load.total)
        expect(loadLine(load), label).toBe(expected.load.line)
        expect(week.rows.map((row) => ({ id: row.id, day: row.day.day, item: row.item?.entry.id ?? null, isMovable: row.isMovable, action: actionJSON(row.action) })), label).toEqual(
          expected.rows.map((row: any) => ({ id: row.id, day: row.day, item: row.item, isMovable: row.isMovable, action: row.action })),
        )
        expect(week.hasEntries, label).toBe(expected.hasEntries)
        expect(week.isCurrent, label).toBe(expected.isCurrent)
        expect(weekRange(week.start), label).toBe(expected.range)
        expect(relativeWeek(weeksFrom(expected.containing, world.today)), label).toBe(expected.relative)
        expect(weeksFrom(expected.containing, world.today), label).toBe(expected.weeksFromToday)
        expect(week.days.map((day) => dayHeading(day.day, day.isToday)), label).toEqual(expected.headings)
        expect(
          week.days.flatMap((day) => day.items).map((item) => ({ id: item.entry.id, caption: entryCaption(item.entry, world.today, world.deletedRides) })),
          label,
        ).toEqual(expected.captions)
        expect(canCopyLastWeek(world.plan, week.start), label).toBe(expected.canCopyLastWeek)
        expect(firstAddDay(week.start, world.today), label).toBe(expected.firstAddDay)
        expect(
          dayBars(week).map((bar) => ({ day: bar.day, kind: bar.kind, stress: bar.stress, label: bar.label })),
          label,
        ).toEqual(expected.dayBars.map((bar: any) => ({ day: bar.day, kind: bar.kind, stress: bar.stress, label: bar.label })))
        expect(weekTotal(week.load), label).toEqual(expected.weekTotal)
        expect(showsNoLoadYet(world.rides.length > 0, week), label).toBe(expected.showsNoLoadYet)
      }
    })
  }
})

describe('months', () => {
  for (const json of worlds) {
    it(`draws the ${json.world.name} plan month by month`, () => {
      const world = worldFrom(json.world)
      for (const expected of json.months) {
        const month = buildMonth(inputsOf(world), expected.containing)
        const label = `${world.name} month of ${expected.containing}`
        expect(month.start, label).toBe(expected.start)
        expect(month.stillToRide, label).toBe(expected.stillToRide)
        expect(stillToRideLine(month.stillToRide), label).toBe(expected.stillToRideLine)
        expect(month.defaultSelection, label).toBe(expected.defaultSelection)
        expect(month.weeks.length, label).toBe(expected.weeks.length)
        month.weeks.forEach((cells, row) => {
          expect(cells.length).toBe(7)
          cells.forEach((cell, column) => {
            const wanted = expected.weeks[row][column]
            expect(cell.date, label).toBe(wanted.date)
            expect(cell.isInMonth, `${label} ${cell.date}`).toBe(wanted.isInMonth)
            expect(cell.isToday, `${label} ${cell.date}`).toBe(wanted.isToday)
            expect(cell.marker, `${label} ${cell.date}`).toBe(wanted.marker)
            expect(cell.marker === null ? null : markerWord[cell.marker], `${label} ${cell.date}`).toBe(wanted.markerWord)
            expect(cell.day.items.map((item) => item.entry.id), `${label} ${cell.date}`).toEqual(wanted.items)
          })
        })
      }
    })
  }
})

describe('the wide pane and coming up', () => {
  for (const json of worlds) {
    it(`follows the ${json.world.name} week`, () => {
      const world = worldFrom(json.world)
      const inputs = inputsOf(world)
      const week = buildWeek(inputs, world.today)
      for (const wanted of json.selection.shown) expect(shownEntry(wanted.selected, week), `${world.name} ${wanted.selected}`).toBe(wanted.shown)
      for (const wanted of json.selection.comingUp) {
        const items = comingUp(wanted.after, inputs, wanted.limit)
        expect(items.map((item) => item.entry.id), `${world.name} after ${wanted.after} limit ${wanted.limit}`).toEqual(wanted.items.map((item: any) => item.id))
        items.forEach((item, index) => {
          expect(statusJSON(item.status)).toEqual(wanted.items[index].status)
          close(item.plannedStress, wanted.items[index].plannedStress)
        })
      }
    })
  }
})

describe('Today', () => {
  for (const json of worlds) {
    it(`decides today for the ${json.world.name} plan`, () => {
      const world = worldFrom(json.world)
      const inputs = inputsOf(world)
      const week = buildWeek(inputs, world.today)
      const wanted = json.today
      const next = nextEntry(world.plan, world.today, world.deletedRides)
      expect(next?.id ?? null).toBe(wanted.next)
      for (const item of wanted.nextWithin) expect(nextEntry(world.plan, world.today, world.deletedRides, item.within)?.id ?? null, `within ${item.within}`).toBe(item.id)
      expect(next === undefined ? null : nextLine(next, world.today)).toBe(wanted.nextLine)
      const rest = restDay(week, world.plan, world.deletedRides)
      expect({ isDone: rest.isDone, title: rest.title, next: rest.next?.id ?? null }).toEqual(wanted.restDay)
      expect(
        daysAhead(world.plan, world.today, world.deletedRides).map((day) =>
          day.kind === 'planned'
            ? { kind: 'planned', id: day.entry.id, kicker: dayName(day.entry.day, world.today), detail: aheadDetail(plannedDuration(day.entry.workout, catalog), plannedStress(day.entry.workout, world.ftpWatts)) }
            : { kind: 'rest', day: day.day, kicker: dayName(day.day, world.today) },
        ),
      ).toEqual(wanted.ahead)
      for (const card of wanted.cards) {
        const actual = todayCard(week, card.goals, catalog)
        expect(actual.kind, `${world.name} ${card.goals}`).toBe(card.kind)
        if (actual.kind === 'planned') {
          expect(actual.item.entry.id).toBe(card.id)
          expect(plannedSummary(libraryWorkoutOf(actual.item.entry.workout, catalog), world.ftpWatts, 'en-GB')).toBe(card.summary)
        } else {
          expect(actual.restDay).toBe(card.restDay)
          expect(actual.suggestions.map((item) => ({ goal: item.goal, collectionIDs: item.collectionIds, workoutIDs: item.workoutIds }))).toEqual(card.suggestions)
        }
      }
      for (const item of wanted.lastRideKickers) expect(lastRideKicker(dayDate(item.day))).toBe(item.kicker)
    })
  }

  it('suggests collections and workouts for each goal, and shows the chosen goal first', () => {
    for (const wanted of planFixture.suggestions) {
      const actual = suggestionsFor(wanted.goals, catalog)
      expect(actual.map((item) => ({ goal: item.goal, collectionIDs: item.collectionIds, workoutIDs: item.workoutIds })), wanted.goals.join()).toEqual(wanted.suggestions)
      for (const shown of wanted.shown) expect(shownSuggestion(actual, shown.chosen)?.goal ?? null).toBe(shown.goal)
      expect(forYourGoals(wanted.goals, catalog.collections).map((item) => item.id), wanted.goals.join()).toEqual(wanted.forYourGoals)
      expect(pickerOrder(wanted.goals, catalog.collections).map((item) => item.id), wanted.goals.join()).toEqual(wanted.pickerOrder)
    }
  })

  it('picks the four quick picks and words each effort and goal tile', () => {
    expect(quickPicks(catalog).map((pick) => ({ id: pick.workout.id, effort: pick.effort, detail: pick.detail }))).toEqual(planFixture.quickPicks.picks)
    for (const [focus, effort] of Object.entries<string>(planFixture.quickPicks.efforts)) expect(effortWord(focus), focus).toBe(effort)
    for (const wanted of planFixture.quickPicks.goalWorkoutDetail) {
      const workout = catalog.library.find((item) => item.id === wanted.id)!
      expect(goalWorkoutDetail(workout, wanted.ftpWatts), `${wanted.id} at ${wanted.ftpWatts}`).toBe(wanted.detail)
    }
  })
})

// MARK: Editing

function runStep(plan: Plan, step: any, deleted: Set<string>, state: { next: number }): { plan: Plan; result: string } {
  try {
    switch (step.op) {
      case 'add':
        return { plan: addToPlan(plan, plannedFromFixture(step.key), step.day, step.id).plan, result: 'ok' }
      case 'move':
        return { plan: moveEntry(plan, step.id, step.day), result: 'ok' }
      case 'drop': {
        const dropped = dropEntry(plan, step.id, step.day, deleted)
        return { plan: dropped.plan, result: dropped.result.kind === 'swapped' ? `swapped:${dropped.result.with}` : dropped.result.kind }
      }
      case 'remove':
        return { plan: removeEntry(plan, step.id, removedAt), result: 'ok' }
      case 'reinstate': {
        const removed = plan.find((entry) => entry.id === step.id)!
        return { plan: reinstateEntry(plan, removed, step.newID).plan, result: 'ok' }
      }
      case 'copyLastWeek': {
        state.next = step.firstID
        const copied = copyLastWeek(plan, step.into, () => fixtureId(state.next++))
        return { plan: copied.plan, result: `copied:${copied.copies.length}` }
      }
      case 'copyWeek': {
        state.next = step.firstID
        const copied = copyWeek(plan, step.from, step.to, () => fixtureId(state.next++))
        return { plan: copied.plan, result: `copied:${copied.copies.length}` }
      }
      case 'addOnFreeDay':
        return { plan: addOnFreeDay(plan, plannedFromFixture(step.key), step.day, step.id).plan, result: 'ok' }
      default:
        throw new Error(`Unknown step ${step.op}`)
    }
  } catch (error) {
    if (error instanceof PlanError) return { plan, result: `error:${error.code}` }
    throw error
  }
}

const liveJSON = (plan: Plan, known?: Set<string>) =>
  liveEntries(plan).map((entry) => ({
    id: known !== undefined && !known.has(entry.id) ? 'restored' : entry.id,
    day: entry.day,
    workoutID: entry.workout.id,
    workoutName: entry.workout.name,
    source: entry.workout.source,
    rideID: entry.rideId,
    deleted: false,
  }))

describe('editing the plan', () => {
  planFixture.scripts.forEach((script: any, index: number) => {
    it(`applies script ${index + 1} on the ${script.world.name} plan as the app does`, () => {
      const world = worldFrom(script.world)
      let plan: Plan = world.plan
      const state = { next: 0 }
      script.steps.forEach((step: any, at: number) => {
        const outcome = runStep(plan, step, world.deletedRides, state)
        plan = outcome.plan
        const wanted = script.results[at]
        expect(outcome.result, `${JSON.stringify(step)}`).toBe(wanted.result)
        expect(liveJSON(plan), `after ${JSON.stringify(step)}`).toEqual(wanted.live)
      })
    })
  })

  it('knows the first free day and which entries a day holds', () => {
    for (const wanted of planFixture.scheduler.firstFreeDay) {
      const json = worlds.find((item) => item.world.name === wanted.world)!
      const world = worldFrom(json.world)
      expect(firstFreeDay(world.plan, world.today), wanted.world).toBe(wanted.day)
    }
    const seeded = worldFrom(worlds.find((item) => item.world.name === 'seeded').world)
    expect(entriesOn(seeded.plan, seeded.today)).toHaveLength(2)
  })
})

// MARK: Collections on the plan

describe('collections on the plan', () => {
  for (const json of worlds) {
    it(`counts the collections added in the ${json.world.name} plan`, () => {
      const world = worldFrom(json.world)
      const wanted = json.collections
      const added = addedToPlan(catalog.collections, world.plan, world.today, world.deletedRides)
      expect(added.map((item) => ({ id: item.collection.id, upcoming: item.upcoming, text: upcomingText(item.upcoming) }))).toEqual(wanted.added)
      for (const expected of wanted.collections) {
        const collection = catalog.collections.find((item) => item.id === expected.id)!
        expect(upcomingEntries(collection, world.plan, world.today, world.deletedRides).map((entry) => entry.id), expected.id).toEqual(expected.upcoming)
        expect(Object.fromEntries([...inPlan(collection, world.plan, world.today, world.deletedRides)].map(([id, entry]) => [id, entry.id])), expected.id).toEqual(expected.inPlan)
      }
      // Nothing listed is added: the other collections have no upcoming workout.
      const listed = new Set(wanted.collections.map((item: any) => item.id))
      for (const collection of catalog.collections.filter((item) => !listed.has(item.id))) {
        expect(upcomingEntries(collection, world.plan, world.today, world.deletedRides), collection.id).toEqual([])
      }
    })
  }

  planFixture.additions.forEach((wanted: any) => {
    it(`adds ${wanted.name} the way the app does, and takes it back`, () => {
      const world = worldFrom(wanted.world)
      const collection = catalog.collections.find((item) => item.id === wanted.collection)!
      let choices: AdditionChoices = startingChoices(collection, wanted.week, wanted.hasFTP)
      if (wanted.pickedInput !== null) choices = { ...choices, picked: wanted.pickedInput }
      // The case chose this week first and let the sheet settle it when the days were no longer ahead.
      choices = { ...choices, start: wanted.settle ? 'thisWeek' : wanted.start }
      if (wanted.settle) choices = settleStart(choices, world.today)
      expect(choices.start).toBe(wanted.start)
      const resolutions: Record<string, ClashResolution> = wanted.resolutions
      choices = { ...choices, resolutions }

      expect(requiredFor(choices)).toBe(wanted.required)
      expect(choices.picked).toEqual(wanted.picked)
      expect(firstMonday(choices, world.today)).toBe(wanted.firstMonday)
      expect(thisWeekAllowed(choices, world.today)).toBe(wanted.thisWeekAllowed)
      expect(additionTitle(choices)).toBe(wanted.title)
      expect(pickedText(choices)).toBe(wanted.pickedText)
      expect(daysNote(choices)).toBe(wanted.daysNote)

      const placements = choicePlacements(choices, world.plan, world.today, world.deletedRides)
      expect(additionButtonTitle(choices, placements)).toBe(wanted.buttonTitle)
      expect(placements === null ? null : willAdd(choices, placements)).toBe(wanted.willAdd)
      expect(additionTotals(choices, placements, world.ftpWatts)).toEqual(wanted.totals)
      expect(
        placements?.map((placement) => ({
          week: placement.week,
          workoutID: placement.workout.id,
          day: placement.day,
          existing: placement.existing.map((entry) => entry.id),
          isRidden: placement.isRidden,
          isClash: isClash(placement),
          canUseCollections: canUseCollections(placement),
          clashNote: isClash(placement) ? clashNote(placement) : null,
        })) ?? null,
      ).toEqual(wanted.placements)

      let counter = 1000
      const newId = () => fixtureId(counter++)
      const added = addPlacements(world.plan, placements ?? [], { resolutions, deletedRides: world.deletedRides, newId, at: removedAt })
      if (wanted.addition === null) {
        expect(placements).toBeNull()
      } else {
        expect({ added: added.addition.added, replaced: added.addition.replaced.map((entry) => entry.id), firstDay: added.addition.firstDay, message: additionMessage(added.addition) }).toEqual(wanted.addition)
      }
      expect(liveJSON(added.plan)).toEqual(wanted.afterAdd)
      const known = new Set(added.plan.map((entry) => entry.id))
      const undone = undoAddition(added.plan, added.addition, { at: removedAt, newId: () => 'unused' })
      expect(liveJSON(undone, known).map((entry) => (entry.id === 'unused' ? { ...entry, id: 'restored' } : entry))).toEqual(wanted.afterUndo)

      // Remove from Plan, on the plan after the addition, and Undo.
      const removal = wanted.removal
      const upcoming = upcomingEntries(collection, added.plan, world.today, world.deletedRides)
      expect(upcoming.map((entry) => entry.id)).toEqual(removal.upcoming)
      expect(removalTitle(upcoming.length)).toBe(removal.title)
      const removed = removeUpcoming(collection, added.plan, world.today, { deletedRides: world.deletedRides, at: removedAt })
      expect(removed.addition.replaced.map((entry) => entry.id)).toEqual(removal.removed)
      expect(additionMessage(removed.addition)).toBe(removal.message)
      expect(removed.addition.firstDay).toBe(removal.firstDay)
      expect(liveJSON(removed.plan)).toEqual(removal.afterRemoval)
      const known2 = new Set(removed.plan.map((entry) => entry.id))
      const back = undoAddition(removed.plan, removed.addition, { at: removedAt, newId: () => 'restored' })
      expect(liveJSON(back, known2)).toEqual(removal.afterUndo)
    })
  })

  it('schedules the rides of a week on the days as the app does', () => {
    const scheduler = planFixture.scheduler
    for (const wanted of scheduler.defaultWeekdays) expect(defaultWeekdays(wanted.rides), `${wanted.rides} rides`).toEqual(wanted.weekdays)
    for (const wanted of scheduler.requiredDays) {
      const collection = catalog.collections.find((item) => item.id === wanted.id)!
      expect(requiredDays(collection, wanted.hasFTP), `${wanted.id} ${wanted.hasFTP}`).toBe(wanted.days)
    }
    for (const wanted of scheduler.availableWeekdays) expect(availableWeekdays(wanted.weekStart, wanted.today)).toEqual(wanted.weekdays)
    for (const wanted of scheduler.assign) {
      const collection = catalog.collections.find((item) => item.id === wanted.collection)!
      const assigned = assignWeekdays(collection.weeks[wanted.week - 1]!.workouts, wanted.weekdays)
      expect(assigned?.map((item) => ({ workoutID: item.workout.id, weekday: item.weekday })) ?? null).toEqual(wanted.assigned)
    }
  })
})

// MARK: Two devices

describe("joining two devices' versions of an entry", () => {
  const entryOf = (json: any): PlanEntry => ({ id: fixtureId(1), day: json.day, workout: plannedFromFixture(json.workout), rideId: json.rideID, deletedAt: json.deleted ? removedAt : null })
  const shape = (entry: PlanEntry) => ({ day: entry.day, workout: entry.workout.id, rideID: entry.rideId, deleted: entry.deletedAt !== null })
  for (const wanted of planFixture.merges) {
    it(wanted.name, () => {
      const base = wanted.base === null ? null : fingerprintOf(entryOf(wanted.base))
      expect(shape(mergeEntries(base, entryOf(wanted.local), entryOf(wanted.remote)))).toEqual(wanted.merged)
    })
  }
})

describe('words', () => {
  it('words weeks, notices and the stored view as the app does', () => {
    const wording = planFixture.wording
    for (const wanted of wording.range) expect(weekRange(wanted.monday), wanted.monday).toBe(wanted.text)
    for (const wanted of wording.relative) expect(relativeWeek(wanted.offset)).toBe(wanted.text)
    expect(deletedMessage({ id: 'x', day: '2026-10-14', workout: plannedFromFixture('th'), rideId: null, deletedAt: null })).toBe(wording.deleted)
    const entry = { id: 'x', day: '2026-10-14', workout: plannedFromFixture('th'), rideId: null, deletedAt: null }
    expect(
      [
        { added: ['a'], replaced: [], firstDay: null },
        { added: ['a', 'b', 'c'], replaced: [], firstDay: null },
        { added: [], replaced: [entry], firstDay: null },
        { added: [], replaced: [entry, entry, entry], firstDay: null },
      ].map(additionMessage),
    ).toEqual(wording.notices)
    expect([1, 2, 18].map(removalTitle)).toEqual(wording.removalTitle)
    expect([1, 2, 18].map(upcomingText)).toEqual(wording.upcomingText)
    for (const wanted of wording.viewMode) expect(planViewMode(wanted.stored)).toBe(wanted.mode)
    expect(planViewStorageKey.endsWith(wording.storageKey)).toBe(true)
  })
})
