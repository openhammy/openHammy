// A screen that holds unsaved work (the workout editor as a page on a computer) has no modal dialog
// around it, so the sidebar and every link stay live. While it is open it holds the screen: a move
// elsewhere asks it first, and it lets the move go on once the work is saved, discarded or was never
// changed. One screen holds at a time.

/** Asked to let go of the screen: calls `proceed` once it has (at once when nothing would be lost), or never. */
export type LeaveGuard = (proceed: () => void) => void

let guard: LeaveGuard | null = null
let passing = false

/** Holds the screen with `ask` until what is returned is called. */
export function holdScreen(ask: LeaveGuard): () => void {
  guard = ask
  return () => {
    if (guard === ask) guard = null
  }
}

/** Whether a screen is holding and has yet to let this move through. */
export function isHeld(): boolean {
  return guard !== null && !passing
}

/** Runs `move` now when no screen holds, otherwise once the screen that does lets go. */
export function askToLeave(move: () => void): void {
  if (guard === null || passing) return move()
  guard(() => {
    const before = passing
    passing = true
    try {
      move()
    } finally {
      passing = before
    }
  })
}
