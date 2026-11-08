// The ride's clock, the gate that starts it and the schedule of its 1 Hz samples. Ported from the
// Swift RideClock, PedallingStartGate and RideSampleSchedule. Nothing here reads a real clock by
// itself: the two time sources are injected, so tests move time on by hand.

/**
 * A caller-provided monotonic time source, in seconds from any fixed origin. The caller must
 * serialize access to the runtime and supply a clock that continues through suspension.
 */
export interface MonotonicTimeSource {
  readonly now: () => number
}

/** The two clocks a ride reads. Only the monotonic one ever measures time; the wall clock labels it. */
export interface RideClockSources {
  /** Seconds from an arbitrary fixed origin; never goes backwards. */
  monotonic: () => number
  /** Milliseconds since the Unix epoch, for stamping what is saved. It can jump and is never subtracted. */
  wallMilliseconds: () => number
}

/**
 * The one monotonic clock a ride is measured on, in seconds from an arbitrary fixed origin, with
 * the wall clock beside it for labels.
 *
 * Swift's `RideClock` reads `CLOCK_MONOTONIC_RAW`, which keeps counting while the device sleeps.
 * The browser's `performance.now()` is the nearest thing, and whether it keeps counting through
 * sleep depends on the browser and the system, so the ride clock is injected and the adapter that
 * wires in `performance.now()` is where that is checked.
 */
export class RideClock {
  private readonly sources: RideClockSources

  constructor(sources: RideClockSources) {
    this.sources = sources
  }

  /** Monotonic seconds. */
  now(): number {
    return this.sources.monotonic()
  }

  /** The same clock as a `MonotonicTimeSource`, for a `WorkoutRuntime`. */
  get source(): MonotonicTimeSource {
    return { now: () => this.now() }
  }

  /** The wall-clock time now, to label a sample or a ride. Not for measuring time. */
  wallDate(): Date {
    return new Date(this.sources.wallMilliseconds())
  }
}

/** The clock the host provides: `performance.now()` for the monotonic time and `Date.now()` for the wall time. */
export function systemRideClock(): RideClock {
  const host = globalThis as { performance?: { now(): number } }
  if (host.performance === undefined) throw new Error('This environment has no performance.now()')
  const performanceClock = host.performance
  return new RideClock({
    monotonic: () => performanceClock.now() / 1000,
    wallMilliseconds: () => Date.now(),
  })
}

/**
 * A one-way start gate. Only a measured positive trainer power observation opens it. Once opened,
 * missing readings and coasting never pause or restart a ride.
 */
export class PedallingStartGate {
  private isStarted = false

  get started(): boolean {
    return this.isStarted
  }

  /** Returns true on the observation that opens the gate. */
  observe(power: number | null | undefined): boolean {
    if (this.isStarted || power === null || power === undefined || !Number.isFinite(power) || !(power > 0)) return false
    this.isStarted = true
    return true
  }
}

/**
 * Decides when a 1 Hz journal sample is due, from whatever tick happens to run.
 *
 * Ticks come from a timer and from incoming sensor notifications, and either may be early, late
 * or absent (for example while the app is suspended). Each sample claims the next one-second slot:
 * a tick is due once it is within half a second of that slot, so ticks arriving about once a
 * second with jitter each record, and a burst of notifications records once per slot. The
 * schedule only compares monotonic times: a long gap yields one sample when the next tick
 * arrives, never a backfill for the missed seconds, and the slots restart from that sample so
 * the next one is at least three quarters of a second later.
 */
export class RideSampleSchedule {
  static readonly slotTolerance = 0.5

  private last: number | undefined
  private nextSlot: number | undefined

  get lastSample(): number | undefined {
    return this.last
  }

  /** Marks the ride's first sample, taken at the start, so the next one is a second later. */
  begin(time: number): void {
    this.last = time
    this.nextSlot = time + 1
  }

  /** Returns true, and records the sample time, when a sample is due. */
  due(time: number): boolean {
    if (!Number.isFinite(time)) return false
    const nextSlot = this.nextSlot
    if (nextSlot !== undefined && !(time >= nextSlot - RideSampleSchedule.slotTolerance)) return false
    const missedSlot = nextSlot !== undefined && time > nextSlot + RideSampleSchedule.slotTolerance
    this.last = time
    this.nextSlot = missedSlot ? time + 1 + RideSampleSchedule.slotTolerance / 2 : Math.max(nextSlot ?? time, time) + 1
    return true
  }
}
