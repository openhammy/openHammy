/**
 * At most `limit` attempts per `windowMs` for each key (the client's address). Kept in memory: a
 * restart forgets it, which is fine for a guess limit. Every attempt counts, right or wrong.
 */
export class RateLimiter {
  private readonly attempts = new Map<string, number[]>()

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Records an attempt. Returns 0 when it may go ahead, or the seconds to wait when the key is over the limit (the attempt is then not counted). */
  hit(key: string): number {
    const now = this.now()
    const recent = (this.attempts.get(key) ?? []).filter((time) => now - time < this.windowMs)
    if (recent.length >= this.limit) {
      this.attempts.set(key, recent)
      return Math.max(1, Math.ceil((recent[0]! + this.windowMs - now) / 1000))
    }
    recent.push(now)
    this.attempts.set(key, recent)
    if (this.attempts.size > 1024) this.prune(now)
    return 0
  }

  private prune(now: number): void {
    for (const [key, times] of this.attempts) {
      if (times.every((time) => now - time >= this.windowMs)) this.attempts.delete(key)
    }
  }
}
