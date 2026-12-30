import { RenderService } from './render.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { ProjectStatus, Role } from '../common/enums';

const project = {
  id: 'p1', ownerId: 'ana', status: ProjectStatus.APPROVED, engineProjectId: null, scenes: [], tags: [], topic: 't', title: 't',
  preset: { brandId: 'b', voiceId: 'v', imageStyle: 's' },
};

async function submittedUser(caller: { id: string; role: Role }, ownAccount = false) {
  const submit = jest.fn().mockResolvedValue({ engineProjectId: 'e1', engineJobId: 'j1' });
  const service = new RenderService(
    { create: (x: object) => x, save: async (x: object) => ({ id: 'job', ...x }) } as never,
    { update: jest.fn() } as never,
    {} as never,
    {} as never,
    { get: async () => project } as never,
    { record: jest.fn() } as never,
    {} as never,
    { name: 'http', submit } as never,
    { assertReady: jest.fn() } as never,
    { prepare: async () => ownAccount } as never,
    { dailyImagesPerUser: async () => 40 } as never,
    {} as never,
    {} as never,
  );
  await service.start('p1', caller as AuthUser);
  return submit.mock.calls[0][3];
}

describe('RenderService.start', () => {
  it('sends nothing to the engine while the creator has no Cloudflare account', async () => {
    const submit = jest.fn();
    const none = {} as never;
    const imageAccounts = { prepare: async () => Promise.reject(new Error('Connect first')) };
    const service = new RenderService(none, none, none, none, { get: async () => project } as never, none, none, { submit } as never, { assertReady: jest.fn() } as never, imageAccounts as never, none, none, none);
    await expect(service.start('p1', { id: 'ana', role: Role.CREATOR } as AuthUser)).rejects.toThrow('Connect first');
    expect(submit).not.toHaveBeenCalled();
  });

  it("sends the creator's own daily picture limit to the engine", async () => {
    expect(await submittedUser({ id: 'ana', role: Role.CREATOR })).toEqual({ id: 'ana', daily_images: 40, own_account: false });
  });

  it('sends no limit for an admin, and still counts the pictures for the owner', async () => {
    expect(await submittedUser({ id: 'boss', role: Role.ADMIN })).toEqual({ id: 'ana', daily_images: null, own_account: false });
  });

  it('sends no limit when the owner connected their own Cloudflare account', async () => {
    expect(await submittedUser({ id: 'ana', role: Role.CREATOR }, true)).toEqual({ id: 'ana', daily_images: null, own_account: true });
  });
});
