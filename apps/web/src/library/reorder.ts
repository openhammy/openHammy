// Reordering the editor's steps with a finger: which gap between rows a finger at `y` points at, as
// the mouse's drag and drop already works it out row by row (above a row's middle is the gap before it).

export interface RowBox {
  readonly top: number
  readonly height: number
}

/** The gap a pointer at `y` drops into: 0 before the first row, `rows.length` after the last. */
export function gapAt(y: number, rows: readonly RowBox[]): number {
  for (const [index, row] of rows.entries()) {
    if (y < row.top + row.height / 2) return index
  }
  return rows.length
}

/** How far a dragged row follows the finger: all the way, but not past the list's ends. */
export function liftOffset(dy: number, row: RowBox, list: RowBox): number {
  const highest = list.top - row.top
  const lowest = list.top + list.height - (row.top + row.height)
  return Math.min(Math.max(dy, highest), lowest)
}
