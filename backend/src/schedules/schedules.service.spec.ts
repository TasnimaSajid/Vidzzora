import { Role } from '../common/enums';
import { localDateKey } from '../common/utils/timezone';
import { Schedule } from './schedule.entity';
import { SchedulesService } from './schedules.service';
import { nextSlot } from './slots';

const user = { id: 'ana', email: 'a@x', role: Role.CREATOR };
const NOW = new Date('2026-12-24T10:00:00Z');

function setup(over: Partial<Schedule> = {}) {
  const s = { id: 's1', ownerId: 'ana', presetId: 'st', timeOfDay: '18:00', timezone: 'Asia/Karachi', topics: ['Topic one', 'Topic two', 'Topic three'], nextTopic: 0, lastSlotAt: null, lastRunAt: null, isActive: true, ...over } as Schedule;
  const repo = {
    find: async () => [{ ...s }],
    findOne: async () => ({ ...s }),
    update: jest.fn(async (where: { nextTopic?: number }, c: object) => {
      if (where.nextTopic !== undefined && where.nextTopic !== s.nextTopic) return { affected: 0 };
      Object.assign(s, c);
      return { affected: 1 };
    }),
  };
  const create = jest.fn(async (_dto: object, _user: object, opts: { postAt: Date }) => ({ id: 'p', postAt: opts.postAt }));
  const service = new SchedulesService(repo as never, {} as never, {} as never, { create } as never, { findById: async () => user } as never, {} as never);
  return { s, repo, service, create, days: () => create.mock.calls.map((c) => c[2].postAt.toISOString()) };
}

describe('SchedulesService', () => {
  it('makes one video a day, the day before it posts', async () => {
    const { service, days } = setup();
    await service.tick(NOW);
    await service.tick(new Date('2026-12-24T18:30:00Z')); // 23:30 in Karachi, still the same day
    expect(days()).toEqual(['2026-12-25T13:00:00.000Z']);
    await service.tick(new Date('2026-12-24T19:01:00Z')); // a minute past midnight there
    expect(days()).toEqual(['2026-12-25T13:00:00.000Z', '2026-12-26T13:00:00.000Z']);
  });

  it('skips the days Vidzzora was off without losing a topic', async () => {
    const { s, service, days } = setup({ lastSlotAt: new Date('2026-12-20T13:00:00Z') });
    await service.tick(NOW);
    expect(days()).toEqual(['2026-12-25T13:00:00.000Z']);
    expect(s.nextTopic).toBe(1);
  });

  it('starts the whole series at once, one posting day each, and then has nothing left to do', async () => {
    const { s, service, days, create } = setup();
    expect(await service.runAll('s1', user)).toEqual({ started: 3 });
    expect(new Set(days().map((d) => localDateKey(new Date(d), s.timezone))).size).toBe(3);
    await expect(service.runAll('s1', user)).rejects.toThrow('all its topics');
    s.topics = [...s.topics, 'Topic four'];
    await service.tick(new Date());
    expect(create).toHaveBeenCalledTimes(3);
  });

  it('gives a topic to one video when a button and the clock come together', async () => {
    const { service, create } = setup();
    await Promise.allSettled([service.runNow('s1', user), service.runNow('s1', user)]);
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe('nextSlot', () => {
  it('may be today for a late approval, but never a day that has a video', () => {
    const s = { timeOfDay: '18:00', timezone: 'Asia/Karachi', lastSlotAt: null as Date | null };
    expect(nextSlot(s, NOW).toISOString()).toBe('2026-12-24T13:00:00.000Z');
    s.lastSlotAt = new Date('2026-12-25T13:00:00Z');
    expect(nextSlot(s, NOW).toISOString()).toBe('2026-12-26T13:00:00.000Z');
    // A new posting time does not put a second video on the same day.
    expect(nextSlot({ ...s, timeOfDay: '20:00' }, NOW).toISOString()).toBe('2026-12-26T15:00:00.000Z');
  });
});
