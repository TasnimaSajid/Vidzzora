import { isValidTimeZone, localDateKey, nextOccurrence, zonedTimeToUtc } from './timezone';

describe('timezone helpers', () => {
  it('validates IANA names', () => {
    expect(isValidTimeZone('Asia/Karachi')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });

  it('converts Karachi wall time (UTC+5) to UTC', () => {
    expect(zonedTimeToUtc(2026, 11, 27, 18, 0, 'Asia/Karachi').toISOString()).toBe('2026-11-27T13:00:00.000Z');
  });

  it('finds today when the time is still ahead, tomorrow when it has passed', () => {
    const before = new Date('2026-11-27T10:00:00Z'); // 15:00 in Karachi
    expect(nextOccurrence(before, '18:00', 'Asia/Karachi').toISOString()).toBe('2026-11-27T13:00:00.000Z');
    const after = new Date('2026-11-27T14:00:00Z'); // 19:00 in Karachi
    expect(nextOccurrence(after, '18:00', 'Asia/Karachi').toISOString()).toBe('2026-11-28T13:00:00.000Z');
  });

  it('handles daylight saving time', () => {
    // New York is UTC-4 in summer and UTC-5 in winter.
    expect(zonedTimeToUtc(2026, 7, 1, 9, 0, 'America/New_York').toISOString()).toBe('2026-07-01T13:00:00.000Z');
    expect(zonedTimeToUtc(2026, 12, 1, 9, 0, 'America/New_York').toISOString()).toBe('2026-12-01T14:00:00.000Z');
  });

  it('reports the local calendar date', () => {
    expect(localDateKey(new Date('2026-11-27T20:00:00Z'), 'Asia/Karachi')).toBe('2026-11-28');
  });
});
