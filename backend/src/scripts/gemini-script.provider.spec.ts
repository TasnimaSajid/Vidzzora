import { AspectRatio, VideoFormat } from '../common/enums';
import { GeminiScriptProvider } from './gemini-script.provider';

const req = { topic: 'Why cats purr', format: VideoFormat.STICKMAN_STORY, aspect: AspectRatio.PORTRAIT, targetMinutes: 0.75, imageStyle: 'x' };
const script = {
  title: 'Why cats purr', structure: 'what-would-happen-if', centralQuestion: 'Why?', description: 'd', tags: ['cats'],
  scenes: [{ section: 'hook', narration: 'Your cat is a tiny engine.', imagePrompt: 'a cat', motion: 'zoom_in', visual: 'ai_image' }],
};
const ok = () => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(script) }] } }] }) }) as unknown as Response;
const err = (status: number) => ({ ok: false, status, text: async () => 'x' }) as unknown as Response;
const noSleep = async () => undefined;
const modelOf = (call: unknown[]) => String(call[0]).split('/models/')[1].split(':')[0];

describe('GeminiScriptProvider', () => {
  afterEach(() => jest.restoreAllMocks());

  it('waits and retries when Google says it is busy', async () => {
    const f = jest.spyOn(global, 'fetch').mockResolvedValueOnce(err(503)).mockResolvedValueOnce(ok());
    const out = await new GeminiScriptProvider('k', 'gemini-flash-latest', noSleep).generate(req);
    expect(out.scenes).toHaveLength(1);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('moves to the lighter model when the first stays busy or is retired', async () => {
    const f = jest.spyOn(global, 'fetch').mockResolvedValueOnce(err(404)).mockResolvedValueOnce(ok());
    await new GeminiScriptProvider('k', 'gemini-old', noSleep).generate(req);
    expect(f.mock.calls.map(modelOf)).toEqual(['gemini-old', 'gemini-flash-lite-latest']);
  });

  it('gives a plain message when every try is busy, and stops at once on a bad key', async () => {
    const f = jest.spyOn(global, 'fetch').mockResolvedValue(err(503));
    await expect(new GeminiScriptProvider('k', 'gemini-flash-latest', noSleep).generate(req)).rejects.toThrow(/busy right now/);
    expect(f).toHaveBeenCalledTimes(6);
    f.mockReset().mockResolvedValue(err(403));
    await expect(new GeminiScriptProvider('k', 'gemini-flash-latest', noSleep).generate(req)).rejects.toThrow(/Gemini key/);
    expect(f).toHaveBeenCalledTimes(1);
  });
});
