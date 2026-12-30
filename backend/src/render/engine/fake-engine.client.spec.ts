import { FakeEngineClient, STAGES } from './fake-engine.client';
import { RenderJobState } from '../../common/enums';
import { EngineScript } from './engine-client';

const script = {
  scenes: [{ narration: 'one two three four five six seven eight nine ten' }],
} as unknown as EngineScript;

describe('FakeEngineClient', () => {
  it('stops at Gate 2 until images are accepted, then finishes', async () => {
    const engine = new FakeEngineClient();
    const { engineProjectId, engineJobId } = await engine.submit(script, null);

    let s = await engine.status(engineJobId);
    for (let i = 0; i < 10 && s.state !== RenderJobState.WAITING_FOR_REVIEW; i++) s = await engine.status(engineJobId);
    expect(s.state).toBe(RenderJobState.WAITING_FOR_REVIEW);
    expect((await engine.status(engineJobId)).state).toBe(RenderJobState.WAITING_FOR_REVIEW);

    await engine.acceptImages(engineProjectId, engineJobId);
    for (let i = 0; i < STAGES.length + 1 && s.state !== RenderJobState.DONE; i++) s = await engine.status(engineJobId);
    expect(s.state).toBe(RenderJobState.DONE);
    expect(s.videoPath).toContain(engineProjectId);
  });

  it('fails a job it does not know', async () => {
    expect((await new FakeEngineClient().status('missing')).state).toBe(RenderJobState.FAILED);
  });
});
