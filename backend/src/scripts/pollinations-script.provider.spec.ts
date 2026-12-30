import { AspectRatio, VideoFormat } from '../common/enums';
import { extractJson, PollinationsScriptProvider } from './pollinations-script.provider';

const req = { topic: 'Why cats purr', format: VideoFormat.STICKMAN_STORY, aspect: AspectRatio.PORTRAIT, targetMinutes: 0.75, imageStyle: 'stick figures' };
const answer = {
  title: 'Why cats purr',
  structure: 'what-would-happen-if',
  centralQuestion: 'Why do cats purr?',
  description: 'A short answer.',
  tags: ['cats'],
  scenes: [{ section: 'hook', narration: 'Your cat is a tiny engine.', imagePrompt: 'a stick figure holding a cat', motion: 'spin', visual: 'ai_image' }],
};
const reply = (status: number, content?: string) =>
  ({ ok: status < 400, status, json: async () => ({ choices: [{ message: { content } }] }), text: async () => 'busy' }) as unknown as Response;

describe('PollinationsScriptProvider', () => {
  afterEach(() => jest.restoreAllMocks());

  it('finds the JSON inside a fenced answer', () => {
    expect(extractJson('Here you go:\n```json\n{"a": 1}\n```')).toEqual({ a: 1 });
    expect(() => extractJson('no json here')).toThrow();
  });

  it('turns the answer into a script and repairs an unknown motion', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(reply(200, '```json\n' + JSON.stringify(answer) + '\n```'));
    const script = await new PollinationsScriptProvider().generate(req);
    expect(script.scenes).toHaveLength(1);
    expect(script.scenes[0].motion).toBe('zoom_in');
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(body.messages[1].content).toContain('Why cats purr');
    expect(body.messages[1].content).toContain('Shorts');
  });

  it('tries once more after an unusable answer, then gives a plain error', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(reply(200, 'sorry, I cannot'));
    await expect(new PollinationsScriptProvider().generate(req)).rejects.toThrow(/did not return a usable script/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('says the service is busy on 429', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(reply(429));
    await expect(new PollinationsScriptProvider().generate(req)).rejects.toThrow(/busy/);
  });
});
