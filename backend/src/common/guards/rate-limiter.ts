import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

export class TooManyRequests extends HttpException {
  constructor(retryAfterSec: number) {
    const wait = retryAfterSec < 90 ? `${retryAfterSec} seconds` : retryAfterSec < 5400 ? `${Math.ceil(retryAfterSec / 60)} minutes` : `${Math.ceil(retryAfterSec / 3600)} hours`;
    super({ message: `That was tried too many times. Please wait ${wait} and try again.`, details: { retryAfterSec } }, HttpStatus.TOO_MANY_REQUESTS);
  }
}

/** Forget finished windows once this many keys are held, so made-up emails cannot fill the memory. */
const SWEEP_AT = 10_000;

/**
 * Counts tries per key in fixed time windows. Kept in memory: Vidzzora runs as one backend process.
 * With several processes, the counts must move to a shared store such as Redis.
 */
@Injectable()
export class RateLimiter {
  private readonly windows = new Map<string, { count: number; endsAt: number }>();

  /** Counts one try, or throws when the key has used them all. */
  take(key: string, max: number, windowSec: number, now = Date.now()): void {
    let w = this.windows.get(key);
    if (!w || w.endsAt <= now) {
      if (this.windows.size >= SWEEP_AT) this.sweep(now);
      w = { count: 0, endsAt: now + windowSec * 1000 };
      this.windows.set(key, w);
    }
    if (w.count >= max) throw new TooManyRequests(Math.ceil((w.endsAt - now) / 1000));
    w.count += 1;
  }

  /** Takes back one counted try, for one that turned out fine. */
  giveBack(key: string): void {
    const w = this.windows.get(key);
    if (w && w.count > 0) w.count -= 1;
  }

  private sweep(now: number): void {
    for (const [k, w] of this.windows) if (w.endsAt <= now) this.windows.delete(k);
  }
}
