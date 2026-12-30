import { PublishingService } from './publishing.service';
import { ProjectStatus, PublicationStatus, Role } from '../common/enums';

const user = { id: 'u1', email: 'a@b.c', role: Role.CREATOR };
const channel = { id: 'c1', ownerId: 'u1', title: 'Mine', dailyUploadLimit: 1, needsReconnect: false };

function setup(project: object = {}, busy = 0, exist = false, schedule: object | null = null) {
  const p = { id: 'p1', ownerId: 'u1', status: ProjectStatus.READY, title: 'Working title', youtubeTitle: 'Better title', description: 'd', tags: [], videoPath: '/v.mp4', thumbnailPath: null, ...project };
  const repo = {
    exist: jest.fn(async () => exist),
    count: async () => busy,
    create: (x: object) => x,
    save: async (x: object) => ({ id: 'pub1', ...x }),
    update: jest.fn(async () => ({ affected: 1 })),
    findOne: async (): Promise<object | null> => null,
  };
  const upload = jest.fn(async () => 'vid1');
  const sendThumbnail = jest.fn(async (): Promise<string | null> => 'verify');
  const update = jest.fn(async (where: string | { autoState?: string }, c: object) => {
    if (typeof where === 'object' && where.autoState !== undefined && where.autoState !== (p as { autoState?: string }).autoState) return { affected: 0 };
    Object.assign(p, c);
    return { affected: 1 };
  });
  const scheduleUpdate = jest.fn();
  const service = new PublishingService(
    repo as never,
    { findOne: async () => ({ ...p }), update } as never,
    { findOne: async () => schedule, update: scheduleUpdate } as never,
    {} as never,
    { get: async () => channel, refreshTokenFor: async () => 'r' } as never,
    { upload, sendThumbnail } as never,
    { record: async () => undefined } as never,
    { engine: { dataDir: '.' } } as never,
  );
  return { service, upload, sendThumbnail, repo, p: p as typeof p & { autoState?: string }, scheduleUpdate };
}
const settle = () => new Promise((r) => setTimeout(r, 10));

describe('posting', () => {
  it('uploads at once with Post now, even when the scheduled slots of the day are full', async () => {
    const { service, upload } = setup({}, 1);
    await service.book('p1', { channelId: 'c1', now: true, visibility: 'public' as never }, user);
    await settle();
    expect(upload).toHaveBeenCalledWith('r', '/v.mp4', expect.objectContaining({ title: 'Better title', visibility: 'public' }));
  });

  it('does not upload a scheduled video early, and keeps the daily limit for it', async () => {
    const { service, upload } = setup();
    await service.book('p1', { channelId: 'c1', scheduledFor: new Date(Date.now() + 3_600_000).toISOString() }, user);
    await settle();
    expect(upload).not.toHaveBeenCalled();
    await expect(setup({}, 1).service.book('p1', { channelId: 'c1', scheduledFor: new Date(Date.now() + 3_600_000).toISOString() }, user)).rejects.toThrow();
  });

  it('posts a published video again only when asked to', async () => {
    const { service, repo } = setup({ status: ProjectStatus.PUBLISHED });
    await expect(service.book('p1', { channelId: 'c1', now: true }, user)).rejects.toThrow('PUBLISHED');
    await service.book('p1', { channelId: 'c1', now: true, again: true }, user);
    const [query] = repo.exist.mock.calls[0] as unknown as [{ where: { status: { value: PublicationStatus[] } } }];
    expect(query.where.status.value).not.toContain(PublicationStatus.PUBLISHED);
  });

  it('waits while the details are being written', async () => {
    await expect(setup({ detailsState: 'writing' }).service.book('p1', { channelId: 'c1', now: true }, user)).rejects.toThrow('still being written');
  });
});

describe('the thumbnail', () => {
  const thumbnailPath = '/t.png';

  it('is sent after the video, and a refusal is kept without failing the post', async () => {
    const { service, repo, sendThumbnail } = setup({ thumbnailPath });
    await service.book('p1', { channelId: 'c1', now: true }, user);
    await settle();
    expect(sendThumbnail).toHaveBeenCalledWith('r', 'vid1', '/t.png');
    expect(repo.update).toHaveBeenLastCalledWith('pub1', { thumbnailError: 'verify' });
    expect(repo.update).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: PublicationStatus.FAILED }));
  });

  it('can be sent again by the owner once the video is on YouTube', async () => {
    const { service, repo, sendThumbnail, p } = setup({ thumbnailPath, status: ProjectStatus.PUBLISHED });
    const pub = { id: 'pub1', status: PublicationStatus.PUBLISHED, externalVideoId: 'vid1', channelId: 'c1', projectId: 'p1', project: p, thumbnailError: 'verify' };
    repo.findOne = async () => ({ ...pub });
    sendThumbnail.mockResolvedValue(null);
    expect((await service.resendThumbnail('pub1', user)).thumbnailError).toBeNull();
    await expect(service.resendThumbnail('pub1', { ...user, id: 'u2' })).rejects.toThrow();
    repo.findOne = async () => ({ ...pub, status: PublicationStatus.SCHEDULED });
    await expect(service.resendThumbnail('pub1', user)).rejects.toThrow('not on YouTube');
  });
});

describe('review of a video from a schedule', () => {
  const day = 86_400_000;
  const series = () => ({ id: 's1', channelId: 'c1', channel, timeOfDay: '18:00', timezone: 'UTC', lastSlotAt: null as Date | null });
  const waiting = { scheduleId: 's1', autoState: 'review' };

  it('is asked for when the video is made, and books nothing', async () => {
    const { service, p } = setup({ scheduleId: 's1', autoState: 'running' });
    expect(await service.askReview('p1')).toBe(true);
    expect(p.autoState).toBe('review');
    expect(await setup({ scheduleId: null }).service.askReview('p1')).toBe(false);
    expect(await setup({ scheduleId: 's1' }, 0, true).service.askReview('p1')).toBe(false);
  });

  it('books an approved video for its own day, once', async () => {
    const postAt = new Date(Date.now() + day);
    const { service, p, upload } = setup({ ...waiting, postAt }, 0, false, series());
    const [a, b] = await Promise.allSettled([service.review('p1', { approve: true, visibility: 'public' as never }, user), service.review('p1', { approve: true }, user)]);
    expect(a).toMatchObject({ status: 'fulfilled', value: { scheduledFor: postAt, visibility: 'public', channelId: 'c1' } });
    expect(b.status).toBe('rejected');
    expect(p.autoState).toBe('done');
    expect(upload).not.toHaveBeenCalled();
  });

  it('gives a late approval the next day of the series without a video', async () => {
    const s = { ...series(), lastSlotAt: new Date(Date.now() + 3 * day) };
    const { service, scheduleUpdate } = setup({ ...waiting, postAt: new Date(Date.now() - 1000) }, 0, false, s);
    const last = s.lastSlotAt.getTime();
    const pub = await service.review('p1', { approve: true }, user);
    expect(pub!.scheduledFor.getTime()).toBeGreaterThan(last);
    expect(scheduleUpdate).toHaveBeenCalledWith('s1', { lastSlotAt: pub!.scheduledFor });
  });

  it('posts nothing when declined, and only the owner may answer', async () => {
    const { service, p, repo } = setup(waiting, 0, false, series());
    await expect(service.review('p1', { approve: true }, { ...user, id: 'u2' })).rejects.toThrow();
    expect(await service.review('p1', { approve: false }, user)).toBeNull();
    expect(p.autoState).toBe('');
    expect(repo.exist).not.toHaveBeenCalled();
    await expect(service.review('p1', { approve: true }, user)).rejects.toThrow('not waiting');
  });

  it('books it without asking when the schedule posts by itself', async () => {
    const postAt = new Date(Date.now() + day);
    const auto = { ...series(), isActive: true, autoPost: true, visibility: 'unlisted' };
    const made = { scheduleId: 's1', autoState: 'running', postAt };
    const { service, p, repo } = setup(made, 0, false, auto);
    const save = jest.spyOn(repo, 'save');
    expect(await service.askReview('p1')).toBe(true);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ scheduledFor: postAt, visibility: 'unlisted' }));
    expect(p.autoState).toBe('done');
    // Paused, or its channel signed out: the owner is asked instead.
    for (const off of [{ ...auto, isActive: false }, { ...auto, channel: { ...channel, needsReconnect: true } }]) {
      const waits = setup(made, 0, false, off);
      await waits.service.askReview('p1');
      expect(waits.p.autoState).toBe('review');
    }
  });
});
