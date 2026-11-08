// A scripted clock for tests and for the simulated trainer: timers run when time is moved on.
// No DOM, no real timers.

export class ScriptedTimers {
  private now = 0
  private due: { at: number; action: () => void }[] = []

  /** Seconds on the scripted clock. */
  get seconds(): number {
    return this.now
  }

  /** Runs `action` after `seconds` of scripted time; usable as a `Schedule`. */
  schedule = (seconds: number, action: () => void): void => {
    this.due.push({ at: this.now + seconds, action })
  }

  /** Moves time on, running every timer that comes due, earliest first (first scheduled on a tie). */
  advance(seconds: number): void {
    const end = this.now + seconds
    for (;;) {
      let next = -1
      for (const [index, entry] of this.due.entries()) {
        if (entry.at <= end && (next === -1 || entry.at < (this.due[next] as { at: number }).at)) next = index
      }
      if (next === -1) break
      const [entry] = this.due.splice(next, 1) as [{ at: number; action: () => void }]
      this.now = entry.at
      entry.action()
    }
    this.now = end
  }
}

/** A monotonic clock a test sets by hand, as a `MonotonicTimeSource`. */
export class TestClock {
  time = 0

  get source(): { readonly now: () => number } {
    return { now: () => this.time }
  }
}

/** Swift's `#expect(throws: Kind.case)`: the action throws this error class with this `kind`. */
export function expectKind<Kind extends string>(
  action: () => unknown,
  errorClass: new (kind: never) => Error & { kind: Kind },
  kind: Kind,
): void {
  let caught: unknown
  try {
    action()
  } catch (error) {
    caught = error
  }
  if (!(caught instanceof errorClass)) throw new Error(`Expected a ${errorClass.name} (${kind}), got ${String(caught)}`)
  if (caught.kind !== kind) throw new Error(`Expected ${errorClass.name} ${kind}, got ${caught.kind}`)
}
