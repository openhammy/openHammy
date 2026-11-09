// Ported one to one from the Swift suite RideBoardFitTests (5 cases).
import { describe, expect, it } from 'vitest'
import { type LayoutHinge, mayTighten, powerScale, rideBoardFits, tightensSpacing, timelineScale } from './rideBoardFit'

describe('RideBoardFitTests', () => {
  it('theRegularBoardIsTheRideAsItHasAlwaysBeenDrawn', () => {
    expect(powerScale('regular')).toBe(1)
    expect(timelineScale('regular')).toBe(1)
    expect(tightensSpacing('regular')).toBe(false)
  })

  it('everyTighterBoardGivesBackSpaceAndNeverGrowsAnything', () => {
    const tiers = [...rideBoardFits]
    for (const [index, tighter] of tiers.slice(1).entries()) {
      const looser = tiers[index]!
      expect(powerScale(tighter)).toBeLessThan(powerScale(looser))
      expect(timelineScale(tighter)).toBeLessThan(timelineScale(looser))
      expect(!tightensSpacing(looser) || tightensSpacing(tighter)).toBe(true)
    }
  })

  it('onlyAFoldedFoldableTightensTheBoard', () => {
    expect(mayTighten('phone', 'closed')).toBe(true)
  })

  it('everyOtherDeviceDrawsTheRegularBoard', () => {
    // An ordinary phone has no hinge, in portrait or landscape and at any text size.
    expect(mayTighten('phone', undefined)).toBe(false)
    expect(mayTighten('phone', 'open')).toBe(false)
    expect(mayTighten('phone', 'halfOpen')).toBe(false)
    const hinges: readonly (LayoutHinge | undefined)[] = [undefined, 'closed', 'halfOpen', 'open']
    for (const hinge of hinges) {
      expect(mayTighten('pad', hinge)).toBe(false)
      expect(mayTighten('mac', hinge)).toBe(false)
    }
  })

  it('theTightestBoardKeepsTheLivePowerTheBiggestNumber', () => {
    // The live power is 128 px and the target and the time left 46 px.
    const tightest = rideBoardFits.at(-1)!
    expect(128 * powerScale(tightest)).toBeGreaterThanOrEqual(46 * 1.25)
    // The timeline strip is 56 px: it stays tall enough to read its blocks.
    expect(56 * timelineScale(tightest)).toBeGreaterThanOrEqual(24)
  })
})
