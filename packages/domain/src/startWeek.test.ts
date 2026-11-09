import { describe, expect, it } from 'vitest'
import {
  type AdditionChoices,
  type CustomAdditionChoices,
  type CollectionSources,
  type CustomCollection,
  addDays,
  canStartAt,
  choicePlacements,
  firstCustomMonday,
  firstMonday,
  makePlanDay,
  maximumStartWeeks,
  mondayAtOffset,
  relativeWeek,
  settleCustomStart,
  settleStart,
  startOffset,
  startingChoices,
  startingCustomChoices,
  thisCustomWeekAllowed,
  thisWeekAllowed,
  weekRange,
  withStartOffset,
} from './index'
import { catalog } from './swiftFixtures'

// Choosing any week from this one on for an addition to the Plan: the start is a number of weeks from this
// week, kept as "this week or next" plus whole weeks after that so the ported Swift choices stay as they were.

const monday = makePlanDay(2026, 10, 12)!
const wednesday = makePlanDay(2026, 10, 14)!
const collection = catalog.collections.find((item) => item.id === 'ftp-builder-8')!

describe('the week an addition starts', () => {
  it('starts next week to begin with, as before', () => {
    const choices = startingChoices(collection, 1, true)
    expect(startOffset(choices)).toBe(1)
    expect(firstMonday(choices, wednesday)).toBe(addDays(monday, 7))
  })

  it('moves to any week from this one on', () => {
    let choices = startingChoices(collection, 1, true)
    for (const offset of [0, 1, 2, 3, 12, maximumStartWeeks]) {
      choices = withStartOffset(choices, offset)
      expect(startOffset(choices), `offset ${offset}`).toBe(offset)
      expect(firstMonday(choices, wednesday), `offset ${offset}`).toBe(addDays(monday, 7 * offset))
      expect(firstMonday(choices, wednesday)).toBe(mondayAtOffset(wednesday, offset))
    }
  })

  it('keeps this week and next week as the start words they were, and the weeks after as next week plus more', () => {
    const base = startingChoices(collection, 1, true)
    expect(withStartOffset(base, 0)).toMatchObject({ start: 'thisWeek', extraWeeks: 0 })
    expect(withStartOffset(base, 1)).toMatchObject({ start: 'nextWeek', extraWeeks: 0 })
    expect(withStartOffset(base, 4)).toMatchObject({ start: 'nextWeek', extraWeeks: 3 })
  })

  it('never goes before this week or past the limit', () => {
    const base = startingChoices(collection, 1, true)
    expect(startOffset(withStartOffset(base, -3))).toBe(0)
    expect(startOffset(withStartOffset(base, maximumStartWeeks + 10))).toBe(maximumStartWeeks)
    expect(canStartAt(-1, true)).toBe(false)
    expect(canStartAt(0, true)).toBe(true)
    expect(canStartAt(0, false)).toBe(false)
    expect(canStartAt(1, false)).toBe(true)
    expect(canStartAt(maximumStartWeeks, false)).toBe(true)
    expect(canStartAt(maximumStartWeeks + 1, true)).toBe(false)
  })

  it('says each week the way the Plan does', () => {
    expect([0, 1, 2, 9].map(relativeWeek)).toEqual(['This week', 'Next week', 'In 2 weeks', 'In 9 weeks'])
    expect(weekRange(mondayAtOffset(wednesday, 3))).toBe('2 – 8 Nov')
  })

  it('puts a week of a collection on the chosen week, on the picked days', () => {
    let choices: AdditionChoices = startingChoices(collection, 2, true)
    choices = withStartOffset(choices, 5)
    const placements = choicePlacements(choices, [], wednesday)
    expect(placements).not.toBeNull()
    const start = addDays(monday, 35)
    expect(placements!.every((placement) => placement.day >= start && placement.day < addDays(start, 7))).toBe(true)
    expect(placements!.map((placement) => placement.day)).toEqual(choices.picked.map((weekday) => addDays(start, weekday - 1)).slice(0, placements!.length))
  })

  it('starts the whole collection on the chosen week and runs it week after week from there', () => {
    const choices = withStartOffset(startingChoices(collection, null, true), 3)
    const placements = choicePlacements(choices, [], wednesday)
    expect(placements).not.toBeNull()
    expect(placements![0]!.day >= addDays(monday, 21)).toBe(true)
    expect(placements![0]!.day < addDays(monday, 28)).toBe(true)
    const last = placements![placements!.length - 1]!
    expect(last.week).toBe(collection.weeks.length)
    expect(last.day >= addDays(monday, 21 + 7 * (collection.weeks.length - 1))).toBe(true)
  })

  it('allows this week only while every picked day is ahead, and settles to next week otherwise', () => {
    // Tuesday has passed on a Wednesday.
    const picked = withStartOffset({ ...startingChoices(collection, 1, true), picked: [2, 4, 6, 7] }, 0)
    expect(thisWeekAllowed(picked, wednesday)).toBe(false)
    expect(settleStart(picked, wednesday)).toMatchObject({ start: 'nextWeek', extraWeeks: 0 })
    const ahead = { ...picked, picked: [3, 5, 6, 7] }
    expect(thisWeekAllowed(ahead, wednesday)).toBe(true)
    expect(settleStart(ahead, wednesday)).toBe(ahead)
    // A later week is not touched by the days that have passed in this one.
    const later = withStartOffset(picked, 4)
    expect(settleStart(later, wednesday)).toBe(later)
    expect(startOffset(later)).toBe(4)
  })
})

describe('the week a rider’s own collection starts', () => {
  // Only the number of items matters here: it limits how many days can be picked.
  const sources = {} as CollectionSources
  const own = { id: 'mine', name: 'Mine', items: [{}, {}, {}] } as unknown as CustomCollection

  it('moves to any week from this one on, like a premade collection', () => {
    let choices: CustomAdditionChoices = startingCustomChoices(own, sources, true)
    expect(startOffset(choices)).toBe(1)
    for (const offset of [0, 1, 2, 7, maximumStartWeeks]) {
      choices = withStartOffset(choices, offset)
      expect(firstCustomMonday(choices, wednesday), `offset ${offset}`).toBe(addDays(monday, 7 * offset))
    }
    expect(startOffset(withStartOffset(choices, -1))).toBe(0)
  })

  it('settles to next week when a picked day has passed, and leaves a later week alone', () => {
    const base = { ...startingCustomChoices(own, sources, true), picked: [2, 4] }
    const thisWeek = withStartOffset(base, 0)
    expect(thisCustomWeekAllowed(thisWeek, wednesday)).toBe(false)
    expect(settleCustomStart(thisWeek, wednesday)).toMatchObject({ start: 'nextWeek', extraWeeks: 0 })
    const later = withStartOffset(base, 3)
    expect(settleCustomStart(later, wednesday)).toBe(later)
  })
})
