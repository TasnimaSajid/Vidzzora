import { ConflictException } from '@nestjs/common';
import { FakeEngineClient } from '../render/engine/fake-engine.client';
import { cloneTag, recordingTag, VoiceService } from './voice.service';

const user = { id: 'u1', email: 'a@b.c', role: 'CREATOR' } as never;
const recording = { data: Buffer.alloc(320_000), contentType: 'audio/webm' };

function setup(voiceMode = 'COMPUTER') {
  const rows = new Map<string, Record<string, unknown>>();
  const repo = {
    findOne: async ({ where }: { where: { userId: string } }) => rows.get(where.userId) ?? null,
    create: (x: Record<string, unknown>) => x,
    save: async (x: Record<string, unknown>) => (rows.set(x.userId as string, { ...x }), x),
    delete: async ({ userId }: { userId: string }) => rows.delete(userId),
  };
  const cleanups: string[] = [];
  const project = {
    id: 'p1',
    ownerId: 'u1',
    status: 'APPROVED',
    topic: 't',
    voiceMode,
    engineProjectId: null as string | null,
    preset: { brandId: 'b' },
    scenes: [
      { id: 's1', index: 1, narration: 'First line.' },
      { id: 's2', index: 2, narration: 'Second line.' },
    ],
  };
  const projectsRepo = { update: async (_id: string, x: Record<string, unknown>) => Object.assign(project, x) };
  const engine = new FakeEngineClient();
  const service = new VoiceService(
    repo as never,
    projectsRepo as never,
    { save: async (x: { engineProjectId: string }) => cleanups.push(x.engineProjectId) } as never,
    engine,
    { get: async () => project } as never,
    { record: async () => undefined } as never,
  );
  /** Waits for the reading in the background. */
  const finished = async () => {
    for (let i = 0; i < 200; i++) {
      const view = await service.narration('p1', user);
      if (!view.making) return view;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error('the reading never ended');
  };
  return { service, rows, project, engine, cleanups, finished };
}

describe('VoiceService', () => {
  it('makes no voice without the own-voice consent', async () => {
    const { service, rows, engine } = setup();
    const save = jest.spyOn(engine, 'saveClone');
    await expect(service.cloneVoice('Me', false, recording, user)).rejects.toThrow('own voice');
    expect(save).not.toHaveBeenCalled();
    expect(rows.size).toBe(0);
  });

  it('remembers when the user agreed, and deletes the recording of a replaced or removed voice', async () => {
    const { service, rows, cleanups } = setup();
    expect((await service.clonedVoice(user)).ready).toBe(false);
    const view = await service.cloneVoice(' My voice ', true, recording, user);
    expect(view).toMatchObject({ ready: true, name: 'My voice', seconds: 20, consentedAt: expect.any(Date) });
    const first = rows.get('u1')!.voiceId as string;
    await service.cloneVoice('Better', true, recording, user);
    const second = rows.get('u1')!.voiceId as string;
    expect(cleanups).toEqual([`voice:${first}`]);
    await service.removeVoice(user);
    expect(cleanups).toEqual([`voice:${first}`, `voice:${second}`]);
    expect((await service.clonedVoice(user)).ready).toBe(false);
  });

  it('reads only missing or changed scenes, and blocks a render until all are made', async () => {
    const { service, project, engine, finished } = setup('CLONE');
    const speak = jest.spyOn(engine, 'speakClone');
    await expect(service.generate('p1', user)).rejects.toThrow('Voice page');
    await service.cloneVoice('Me', true, recording, user);
    await expect(service.assertReady(project as never)).rejects.toBeInstanceOf(ConflictException);

    expect((await service.generate('p1', user)).making).toEqual({ done: 0, total: 2 });
    await expect(service.generate('p1', user)).rejects.toThrow('already reading');
    await expect(service.assertReady(project as never)).rejects.toThrow('still reading');
    let view = await finished();
    expect(view.scenes.map((s) => s.state)).toEqual(['ok', 'ok']);
    expect(speak).toHaveBeenCalledTimes(2);
    await service.assertReady(project as never);

    await service.generate('p1', user); // nothing changed, nothing made again
    await finished();
    expect(speak).toHaveBeenCalledTimes(2);

    project.scenes[1].narration = 'Second line, edited.';
    view = await service.narration('p1', user);
    expect(view.scenes.map((s) => s.state)).toEqual(['ok', 'stale']);
    await expect(service.assertReady(project as never)).rejects.toThrow('scene 2 changed');
    await service.generate('p1', user);
    await finished();
    expect(speak).toHaveBeenCalledTimes(3);

    await service.cloneVoice('New me', true, recording, user); // another copy: everything is out of date
    expect((await service.narration('p1', user)).scenes.map((s) => s.state)).toEqual(['stale', 'stale']);
  });

  it('says why a reading stopped, keeps what was made, and can go on', async () => {
    const { service, engine, finished } = setup('CLONE');
    await service.cloneVoice('Me', true, recording, user);
    const speak = jest.spyOn(engine, 'speakClone');
    const real = speak.getMockImplementation() ?? FakeEngineClient.prototype.speakClone.bind(engine);
    speak.mockImplementationOnce(real).mockRejectedValueOnce(new ConflictException('Video engine: out of memory'));
    await service.generate('p1', user);
    const stopped = await finished();
    expect(stopped.makingError).toBe('Video engine: out of memory');
    expect(stopped.scenes.map((s) => s.state)).toEqual(['ok', 'missing']);
    await service.generate('p1', user);
    expect(await finished()).toMatchObject({ makingError: null, scenes: [{ state: 'ok' }, { state: 'ok' }] });
  });

  it('takes the user\'s own recordings and marks scenes whose words changed since', async () => {
    const { service, project } = setup('RECORDING');
    await service.uploadScene('p1', 1, { data: Buffer.alloc(40000), contentType: 'audio/webm' }, user);
    expect((await service.narration('p1', user)).scenes.map((s) => s.state)).toEqual(['ok', 'missing']);
    await expect(service.assertReady(project as never)).rejects.toThrow('Scene 2 has no narration yet');

    await service.uploadWhole('p1', { data: Buffer.alloc(80000), contentType: 'audio/mpeg' }, user);
    project.scenes[0].narration = 'First line, edited.';
    const view = await service.narration('p1', user);
    expect(view.scenes.map((s) => s.state)).toEqual(['changed', 'ok']);
    await service.assertReady(project as never); // a recording of edited words is still usable
  });

  it('keeps recordings and cloned readings apart, and both when the user switches', async () => {
    const { service, project, finished } = setup('CLONE');
    await service.cloneVoice('Me', true, recording, user);
    await service.generate('p1', user);
    await finished();
    const states = async () => (await service.narration('p1', user)).scenes.map((s) => s.state);

    await service.setMode('p1', 'RECORDING', user);
    expect(await states()).toEqual(['missing', 'missing']);
    await expect(service.assertReady(project as never)).rejects.toThrow('no narration yet');
    await service.uploadScene('p1', 1, { data: Buffer.alloc(40000), contentType: 'audio/webm' }, user);
    expect(await states()).toEqual(['ok', 'missing']);
    await service.setMode('p1', 'CLONE', user);
    expect(await states()).toEqual(['ok', 'ok']);
    await service.generate('p1', user, 1);
    await finished();
    await service.setMode('p1', 'RECORDING', user);
    expect(await states()).toEqual(['ok', 'missing']);
  });

  it('tags say what the audio was made from', () => {
    expect(recordingTag('a')).toMatch(/^rec-[0-9a-f]{12}$/);
    expect(cloneTag('v', 'a')).not.toBe(cloneTag('w', 'a'));
  });
});
