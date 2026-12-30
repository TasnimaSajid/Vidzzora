import { localDateKey, nextOccurrence } from '../common/utils/timezone';
import { Schedule } from './schedule.entity';

type Times = Pick<Schedule, 'timeOfDay' | 'timezone' | 'lastSlotAt'>;

/**
 * The next posting time of a series that no video has yet: one a day, after the last one given out.
 * With `fromTomorrow` it is never today, so there is a day to make the video and review it.
 */
export function nextSlot(s: Times, now: Date, fromTomorrow = false): Date {
  const taken = s.lastSlotAt ? localDateKey(s.lastSlotAt, s.timezone) : '';
  const today = fromTomorrow ? localDateKey(now, s.timezone) : '';
  const after = taken > today ? taken : today;
  let at = nextOccurrence(new Date(now.getTime() + 60_000), s.timeOfDay, s.timezone);
  while (localDateKey(at, s.timezone) <= after) at = nextOccurrence(new Date(at.getTime() + 60_000), s.timeOfDay, s.timezone);
  return at;
}
