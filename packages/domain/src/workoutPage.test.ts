import { describe, expect, it } from 'vitest'
import { type LibraryWorkout, plannedZoneSeconds } from './libraryWorkout'
import { buildOutline, repeatSummary, targetLine, targetShareText, targetWattsText } from './outline'
import { addTargetLine } from './planWeek'
import { catalog } from './swiftFixtures'
import { type Step, makeWorkout } from './workout'

// What the desktop's workout page and Add a workout dialog read: the planned time in each zone, a
// step's target as its two columns (share of FTP, watts), a repeat's one-line summary, and where a
// chosen workout goes.

const threshold: readonly Step[] = [
  { type: 'ramp', seconds: 600, from: 0.5, to: 0.75 },
  { type: 'steady', seconds: 180, target: 0.6 },
  {
    type: 'repeat',
    times: 2,
    steps: [
      { type: 'steady', seconds: 1200, target: 0.97 },
      { type: 'steady', seconds: 300, target: 0.55 },
    ],
  },
  { type: 'steady', seconds: 420, target: 0.45 },
]

const workout = (steps: readonly Step[], mode: 'relative' | 'absolute' = 'relative', openEnded = false): LibraryWorkout => ({
  id: 'w',
  name: 'Workout',
  focus: 'Threshold',
  detail: '',
  document: makeWorkout(steps, mode),
  test: null,
  openEnded,
  curated: true,
})

describe('plannedZoneSeconds', () => {
  it('adds each step to its zone and splits a ramp by how much of its rise lies in each', () => {
    const seconds = plannedZoneSeconds(workout(threshold), 250)!
    // The ramp rises 50 → 75%: a fifth of it under 55% (Z1), the rest in Z2. 55% itself is Z1.
    expect(seconds.map((value) => Math.round(value))).toEqual([120 + 600 + 420, 480 + 180, 0, 2400, 0, 0, 0])
    expect(Math.round(seconds.reduce((sum, value) => sum + value, 0))).toBe(600 + 180 + 3000 + 420)
  })

  it('needs no FTP for targets that are shares of FTP', () => {
    expect(plannedZoneSeconds(workout([{ type: 'steady', seconds: 60, target: 1.3 }]), null)).toEqual([0, 0, 0, 0, 0, 60, 0])
  })

  it('counts a ramp that falls as one that rises, and everything above 150% as Z7', () => {
    const seconds = plannedZoneSeconds(workout([{ type: 'ramp', seconds: 100, from: 2, to: 1 }]), 250)!
    expect(seconds.map((value) => Math.round(value))).toEqual([0, 0, 0, 5, 15, 30, 50])
  })

  it('leaves the 20-Minute Test’s free effort out: its resistance is the rider’s, so it has no zone', () => {
    const test = catalog.library.find((workout) => workout.name === '20-Minute Test')!
    // Warm-up ramp 50 → 75% (120 s Z1, 480 s Z2), 3 × (1:00 at 105%, 1:00 at 50%), 5:00 at 50%, the
    // 20:00 effort at 100%, and 10:00 at 45%. Only the effort would be Z4 beyond the three 1:00 openers.
    const seconds = plannedZoneSeconds(test, 250)!
    expect(seconds.map((value) => Math.round(value))).toEqual([120 + 180 + 300 + 600, 480, 0, 180, 0, 0, 0])
  })

  it('is unknown for fixed watts without an FTP and for an open-ended test', () => {
    const fixed: readonly Step[] = [{ type: 'steady', seconds: 60, target: 200 }]
    expect(plannedZoneSeconds(workout(fixed, 'absolute'), null)).toBeNull()
    expect(plannedZoneSeconds(workout(fixed, 'absolute'), 250)).toEqual([0, 0, 60, 0, 0, 0, 0])
    expect(plannedZoneSeconds(workout(threshold, 'relative', true), 250)).toBeNull()
  })
})

describe('a step’s target in two columns', () => {
  const rows = buildOutline(makeWorkout(threshold), 250)
  const without = buildOutline(makeWorkout(threshold), null)

  it('is the share of FTP and the watts, which together are the one-line target', () => {
    expect(rows.map(targetShareText)).toEqual(['Z1 → Z2 · 50 → 75%', '60%', null, '97%', '55%', '45%'])
    expect(rows.map(targetWattsText)).toEqual(['125 → 188 W', '150 W', null, '243 W', '138 W', '113 W'])
    expect(rows.map(targetLine)).toEqual(['Z1 → Z2 · 50 → 75% · 125 → 188 W', '60% · 150 W', null, '97% · 243 W', '55% · 138 W', '45% · 113 W'])
  })

  it('has no watts without an FTP', () => {
    expect(without.map(targetWattsText)).toEqual([null, null, null, null, null, null])
    expect(without.map(targetLine)).toEqual(['Z1 → Z2 · 50 → 75%', '60%', null, '97%', '55%', '45%'])
  })

  it('sums up one pass of a repeat on the repeat’s row', () => {
    expect(rows.map((row) => repeatSummary(rows, row))).toEqual([null, null, '20:00 Z4 + 5:00 Z1', null, null, null])
    const nested = buildOutline(makeWorkout([{ type: 'repeat', times: 2, steps: [{ type: 'steady', seconds: 60, target: 1.1 }, { type: 'repeat', times: 3, steps: [{ type: 'steady', seconds: 30, target: 0.5 }] }] }]), null)
    expect(repeatSummary(nested, nested[0]!)).toBe('1:00 Z5 + ×3')
  })
})

describe('addTargetLine', () => {
  it('names the day in short and says what it holds', () => {
    expect(addTargetLine('2026-11-10', [])).toEqual({ day: 'Tue 10 Nov', holds: 'Tue is empty.' })
    expect(addTargetLine('2026-11-14', ['2×20 Threshold', 'Endurance 60'])).toEqual({ day: 'Sat 14 Nov', holds: 'Sat already has 2×20 Threshold, Endurance 60.' })
  })
})
