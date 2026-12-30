import { Repository } from 'typeorm';
import { ProjectStatus, Role } from '../common/enums';
import { ImageAccountNeeded } from '../images/image-account.service';
import { VideoProject } from '../projects/video-project.entity';
import { AutopilotService, retryAt } from './autopilot.service';

const NOW = new Date('2026-12-24T18:00:00Z');
const problem = { scene: 2, rule: 'scene-size', message: 'Too short.' };

function setup(over: Partial<VideoProject> = {}, opts: { problems?: object[][]; renderError?: string } = {}) {
  const p = { id: 'p1', ownerId: 'ana', status: ProjectStatus.DRAFT, scenes: [], autoState: 'running', autoTries: 0, autoNextAt: null, autoNote: null, ...over } as unknown as VideoProject;
  const repo = {
    find: async (q: { where: { status: unknown } }) => (p.autoState === 'running' && (p.status === ProjectStatus.RENDERING) === (q.where.status === ProjectStatus.RENDERING) ? [{ ...p }] : []),
    findOneOrFail: async () => ({ ...p }),
    findOne: async () => ({ ...p }),
    update: async (where: { autoState?: string }, c: object) => {
      if (!where.autoState || where.autoState === p.autoState) Object.assign(p, c);
    },
  };
  const checks = [...(opts.problems ?? [])];
  const to = (status: ProjectStatus) => jest.fn(async () => void (p.status = status));
  const projects = {
    get: async () => ({ ...p }),
    problems: () => checks.shift() ?? [],
    generateScript: to(ProjectStatus.SCRIPTED),
    fixScenes: jest.fn(),
    approve: to(ProjectStatus.APPROVED),
  };
  const render = {
    start: to(ProjectStatus.RENDERING),
    acceptImages: to(ProjectStatus.RENDERING),
    listForProject: async () => [{ error: opts.renderError ?? 'The engine stopped.' }],
  };
  const users = { findById: async () => ({ id: 'ana', email: 'a@x', role: Role.CREATOR, isActive: true }) };
  const audit = { record: jest.fn() };
  const publishing = { askReview: jest.fn(async () => Boolean(p.scheduleId) && Boolean(Object.assign(p, { autoState: 'review' }))) };
  const service = new AutopilotService(repo as unknown as Repository<VideoProject>, projects as never, render as never, publishing as never, users as never, audit as never);
  return { p, projects, render, service, audit };
}

describe('AutopilotService', () => {
  it('takes a video from its topic to the finished file without its owner, then asks for a review', async () => {
    const { p, projects, render, service } = setup({ scheduleId: 's1' });
    await service.tick(NOW);
    await service.tick(NOW);
    await service.tick(NOW);
    expect([projects.generateScript, projects.approve, render.start].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
    p.status = ProjectStatus.IMAGES_REVIEW;
    await service.tick(NOW);
    expect(render.acceptImages).toHaveBeenCalledTimes(1);
    p.status = ProjectStatus.READY;
    await service.tick(NOW);
    expect(p.autoState).toBe('review');
  });

  it('has nothing to ask about a video that is not from a schedule', async () => {
    const { p, service } = setup({ status: ProjectStatus.READY });
    await service.tick(NOW);
    expect(p.autoState).toBe('done');
  });

  it('renders one video at a time for each owner', async () => {
    const row = (id: string, ownerId: string, status = ProjectStatus.APPROVED) => ({ id, ownerId, status, autoState: 'running', autoNextAt: null, autoTries: 0, scenes: [] });
    const rows = [row('a1', 'ana'), row('a2', 'ana'), row('b1', 'bo'), row('c1', 'cy'), row('c2', 'cy', ProjectStatus.RENDERING)];
    const { service } = setup();
    const work = jest.fn();
    Object.assign(service, {
      work,
      repo: { find: async (q: { where: { status: unknown } }) => rows.filter((r) => (r.status === ProjectStatus.RENDERING) === (q.where.status === ProjectStatus.RENDERING)) },
    });
    await service.tick(NOW);
    expect(work.mock.calls.map((c) => c[0])).toEqual(['a1', 'b1']);
  });

  it('fixes failing scenes before approving', async () => {
    const { p, projects, service } = setup({ status: ProjectStatus.SCRIPTED }, { problems: [[problem], []] });
    await service.tick(NOW);
    expect(projects.fixScenes).toHaveBeenCalledTimes(1);
    expect(p.status).toBe(ProjectStatus.APPROVED);
  });

  it('never approves a script that still breaks a rule, and writes a new one next time', async () => {
    const { p, projects, service } = setup({ status: ProjectStatus.SCRIPTED }, { problems: [[problem], [problem], [problem], []] });
    await service.tick(NOW);
    expect(projects.approve).not.toHaveBeenCalled();
    expect(p).toMatchObject({ autoTries: 1, autoNote: 'Too short.' });
    await service.tick(NOW); // still waiting
    expect(projects.generateScript).not.toHaveBeenCalled();
    await service.tick(new Date(NOW.getTime() + 61_000));
    expect(projects.generateScript).toHaveBeenCalledTimes(1);
    expect(p.status).toBe(ProjectStatus.APPROVED);
  });

  it('waits for the free pictures to come back, then renders again', async () => {
    const { p, render, service } = setup({ status: ProjectStatus.FAILED }, { renderError: 'Paused: You have used your 40 pictures for today.' });
    await service.tick(NOW);
    expect(p.autoNextAt).toEqual(new Date('2026-12-25T00:10:00Z'));
    expect(render.start).not.toHaveBeenCalled();
    await service.tick(new Date('2026-12-25T00:11:00Z'));
    expect(render.start).toHaveBeenCalledTimes(1);
    // Out of pictures again the next day is no fault, so it never counts towards giving up.
    p.status = ProjectStatus.FAILED;
    await service.tick(new Date('2026-12-25T00:20:00Z'));
    expect(p.autoTries).toBe(0);
    expect(p.autoNextAt).toEqual(new Date('2026-12-26T00:10:00Z'));
  });

  it('waits for its owner to connect Cloudflare, however long that takes', async () => {
    const { p, render, service } = setup({ status: ProjectStatus.APPROVED, autoTries: 7 });
    render.start.mockRejectedValueOnce(new ImageAccountNeeded('Connect Cloudflare first.'));
    await service.tick(NOW);
    expect(p).toMatchObject({ autoState: 'running', autoTries: 7, autoNote: 'Connect Cloudflare first.' });
    await service.tick(new Date(NOW.getTime() + 6 * 60_000)); // connected by now
    expect(p.status).toBe(ProjectStatus.RENDERING);
  });

  it('gives up after the last wait and says why', async () => {
    expect(retryAt(1, 'x', NOW)).toEqual(new Date('2026-12-24T18:01:00Z'));
    expect(retryAt(8, 'x', NOW)).toBeNull();
    const { p, service, audit } = setup({ status: ProjectStatus.FAILED, autoTries: 7 });
    await service.tick(NOW);
    expect(p).toMatchObject({ autoState: 'stopped', autoNote: 'The engine stopped.' });
    expect(audit.record).toHaveBeenCalledTimes(1);
  });

  it('does not count a step the owner did first as a failure', async () => {
    const { p, render, service } = setup({ status: ProjectStatus.APPROVED });
    render.start.mockImplementation(async () => {
      p.status = ProjectStatus.RENDERING;
      throw new Error('Approve the script first.');
    });
    await service.tick(NOW);
    expect(p.autoTries).toBe(0);
  });
});
