import { ServiceUnavailableException } from '@nestjs/common';
import { VideoFormat, AspectRatio } from '../common/enums';
import { FallbackScriptProvider } from './fallback-script.provider';
import { FakeScriptProvider } from './fake-script.provider';
import { OpenAiCompatibleScriptProvider } from './openai-compatible-script.provider';
import { ScriptProvider } from './script-provider';

const req = { topic: 'volcanoes', format: VideoFormat.EXPLAINER, aspect: AspectRatio.LANDSCAPE, targetMinutes: 1, imageStyle: 'flat' };
const busy = (name: string): ScriptProvider => {
  const fail = async () => {
    throw new ServiceUnavailableException(`${name} answered 503`);
  };
  return { name, generate: fail, rewriteScenes: fail, writeDetails: fail };
};

describe('FallbackScriptProvider', () => {
  it('moves on to the next service when one is busy', async () => {
    const p = new FallbackScriptProvider([busy('gemini'), busy('groq'), new FakeScriptProvider()]);
    const script = await p.generate(req);
    expect(script.scenes.length).toBeGreaterThan(0);
    expect(p.name).toBe('fake');
  });

  it('explains when every service is busy', async () => {
    const p = new FallbackScriptProvider([busy('gemini'), busy('groq')]);
    const err = await p.generate(req).catch((e) => e);
    expect(err.message).toMatch(/all busy right now/);
    expect(err.getResponse().details).toMatchObject({ problem: 'script_busy', tried: ['gemini', 'groq'] });
  });

  it('says the free limit is used up when a service answered 429', async () => {
    const limited: ScriptProvider = { ...busy('gemini'), generate: async () => { throw new ServiceUnavailableException('The free Gemini limit is reached for now.'); } };
    const p = new FallbackScriptProvider([limited, busy('groq')]);
    const err = await p.generate(req).catch((e) => e);
    expect(err.getResponse().details.problem).toBe('script_limit');
  });
});

describe('OpenAiCompatibleScriptProvider', () => {
  const good = JSON.stringify({
    title: 't',
    structure: 'how-it-works',
    centralQuestion: 'q',
    description: 'd',
    tags: ['a'],
    scenes: [{ section: 'hook', narration: 'n', imagePrompt: 'p', motion: 'zoom_in', visual: 'ai_image' }],
  });
  afterEach(() => jest.restoreAllMocks());

  it('asks again without JSON mode when a service rejects it, then tries the next model', async () => {
    const calls: { model: string; json: boolean }[] = [];
    jest.spyOn(global, 'fetch').mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      calls.push({ model: body.model, json: Boolean(body.response_format) });
      if (body.model === 'busy-model') return new Response('busy', { status: 503 });
      if (body.response_format) return new Response('no json mode', { status: 400 });
      return new Response(JSON.stringify({ choices: [{ message: { content: good } }] }), { status: 200 });
    });
    const p = new OpenAiCompatibleScriptProvider('test', 'https://x.test/v1', 'k', ['busy-model', 'ok-model']);
    const script = await p.generate(req);
    expect(script.scenes).toHaveLength(1);
    expect(calls).toEqual([
      { model: 'busy-model', json: true },
      { model: 'ok-model', json: true },
      { model: 'ok-model', json: false },
    ]);
  });
});

describe('Gemini in the backup chain', () => {
  afterEach(() => jest.restoreAllMocks());

  it('hands over to the next service when Gemini times out, without retrying for minutes', async () => {
    const { GeminiScriptProvider } = await import('./gemini-script.provider');
    const calls: string[] = [];
    jest.spyOn(global, 'fetch').mockImplementation(async (url) => {
      calls.push(String(url));
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    });
    const gemini = new GeminiScriptProvider('k', 'gemini-flash-latest', async () => undefined, 2, 10);
    const p = new FallbackScriptProvider([gemini, new FakeScriptProvider()]);
    const script = await p.generate(req);
    expect(script.scenes.length).toBeGreaterThan(0);
    expect(p.name).toBe('fake');
    // One try each for flash and flash-lite, then the next service.
    expect(calls.filter((u) => u.includes('generativelanguage'))).toHaveLength(2);
  });

  it('hands over when Gemini says 503 busy and 429 limit', async () => {
    const { GeminiScriptProvider } = await import('./gemini-script.provider');
    let n = 0;
    jest.spyOn(global, 'fetch').mockImplementation(async () => new Response('busy', { status: n++ % 2 ? 429 : 503 }));
    const gemini = new GeminiScriptProvider('k', 'gemini-flash-latest', async () => undefined, 2, 10);
    const p = new FallbackScriptProvider([gemini, new FakeScriptProvider()]);
    await expect(p.generate(req)).resolves.toBeTruthy();
    expect(p.name).toBe('fake');
  });
});
