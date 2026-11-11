import { describe, expect, it } from 'vitest'
import { type CompletionFigure, listOf, missingFigureLines, recordedFigures } from './completionFigures'

const figure = (id: string, label: string, value: string | null, note: string | null = null): CompletionFigure => ({ id, label, value, note })

/** A ride of six seconds: time, average power, work and calories are known; NP, IF and TSS need a minute; heart rate and cadence were not recorded. */
const shortRide: CompletionFigure[] = [
  figure('time', 'Time', '0:06'),
  figure('avg-power', 'Avg power', '180'),
  figure('np', 'NP', null, 'Ride under 1 min'),
  figure('if', 'IF', null, 'Ride under 1 min'),
  figure('tss', 'TSS', null, 'Ride under 1 min'),
  figure('work', 'Work', '1'),
  figure('kcal', 'Calories', '1'),
  figure('hr', 'Avg HR', null, 'Not recorded'),
  figure('cadence', 'Avg cadence', null, 'Not recorded'),
]

describe('the figures on a phone’s Completion', () => {
  it('lists labels with commas and an "and"', () => {
    expect(listOf([])).toBe('')
    expect(listOf(['NP'])).toBe('NP')
    expect(listOf(['NP', 'IF'])).toBe('NP and IF')
    expect(listOf(['NP', 'IF', 'TSS'])).toBe('NP, IF and TSS')
  })

  it('draws only the figures the ride has', () => {
    expect(recordedFigures(shortRide).map((each) => each.id)).toEqual(['time', 'avg-power', 'work', 'kcal'])
  })

  it('names a short ride’s missing figures in one line each for NP, IF and TSS and for the sensors', () => {
    expect(missingFigureLines(shortRide)).toEqual(['NP, IF and TSS need at least a minute of riding', 'Avg HR and Avg cadence were not recorded'])
  })

  it('says why figures are missing for the other reasons, one line a reason', () => {
    expect(missingFigureLines([figure('np', 'NP', null, 'Incomplete power data'), figure('tss', 'TSS', null, 'Incomplete power data')])).toEqual(['NP and TSS are left out: the power data has gaps'])
    expect(missingFigureLines([figure('np', 'NP', null, 'No power data'), figure('if', 'IF', null, 'No FTP on this ride')])).toEqual(['NP is left out: no power was recorded', 'IF needs an FTP, and this ride has none'])
    expect(missingFigureLines([figure('hr', 'Avg HR', null, 'Not recorded')])).toEqual(['Avg HR was not recorded'])
  })

  it('has no line when every figure has a value', () => {
    expect(missingFigureLines(shortRide.filter((each) => each.value !== null))).toEqual([])
  })
})
