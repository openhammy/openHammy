// How tightly the compact ride board is drawn, so the whole ride fits a screen that is short for its
// width, such as a folded foldable's outer display. Ported from the Swift RideBoardFit. The board
// tries `regular` first, which is the ride as it has always been drawn, and takes the first tighter
// one that fits; the controls, the tiles' labels and every other number are never part of it.
//
// What gives way is the empty space: around the live power, whose line box is far taller than its
// digits, between the rows and inside the cards, and the height of the timeline strip.

export type RideBoardFit = 'regular' | 'snug' | 'tight'

/** The kind of device the board is drawn on (the Swift `HammyLayout.Idiom`; `mac` is its `other`). */
export type LayoutIdiom = 'phone' | 'pad' | 'mac'

/** A foldable's hinge (the Swift `HammyLayout.Hinge`: closed, partiallyOpen, fullyOpen). */
export type LayoutHinge = 'closed' | 'halfOpen' | 'open'

/** Every fit, from the loosest to the tightest. */
export const rideBoardFits: readonly RideBoardFit[] = ['regular', 'snug', 'tight']

/** The share of its regular size the live power is drawn at, with the unit beside it. */
export function powerScale(fit: RideBoardFit): number {
  switch (fit) {
    case 'regular':
      return 1
    case 'snug':
      return 0.7
    case 'tight':
      return 0.45
  }
}

/** The share of its regular height the timeline strip is drawn at. */
export function timelineScale(fit: RideBoardFit): number {
  switch (fit) {
    case 'regular':
      return 1
    case 'snug':
      return 0.8
    case 'tight':
      return 0.45
  }
}

/** Whether the board's rows sit closer together than the 8 px gap, and its cards' padding is the smaller step. */
export const tightensSpacing = (fit: RideBoardFit): boolean => fit === 'tight'

/**
 * Whether the board may be drawn tighter than `regular`: only on a foldable held closed, whose outer
 * screen is short for its width. Every other phone, in either orientation and at any text size, an
 * open or part-open foldable, an unknown hinge, a tablet and a computer draw the regular board and
 * scroll it.
 */
export function mayTighten(idiom: LayoutIdiom, hinge: LayoutHinge | undefined): boolean {
  return idiom === 'phone' && hinge === 'closed'
}
