import { RateLimiter, TooManyRequests } from './rate-limiter';

describe('RateLimiter', () => {
  it('stops after the last allowed try, per key, and starts again when the window ends', () => {
    const r = new RateLimiter();
    r.take('a', 2, 60, 0);
    r.take('a', 2, 60, 0);
    expect(() => r.take('a', 2, 60, 59_000)).toThrow(TooManyRequests);
    expect(() => r.take('b', 2, 60, 59_000)).not.toThrow();
    expect(() => r.take('a', 2, 60, 60_000)).not.toThrow();
  });

  it('does not count a try that was given back', () => {
    const r = new RateLimiter();
    for (let i = 0; i < 5; i++) {
      r.take('a', 1, 60, 0);
      r.giveBack('a');
    }
    r.take('a', 1, 60, 0);
    expect(() => r.take('a', 1, 60, 0)).toThrow('60 seconds');
  });
});
