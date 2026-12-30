import { Motion, SceneVisual, VideoFormat } from '../common/enums';
import { SceneRewriteRequest } from '../scripts/scene-rewrite';
import { cuesIn, repairScenes } from './scene-repair';
import { checkScript } from './script-rules';

const project = { topic: 'VS Code tricks', title: 'Five VS Code tricks', format: VideoFormat.EXPLAINER };
const GOOD = 'Third trick: hold control and alt, then click, to type on many lines at once and rename things in seconds.';
const scene = (index: number, over: object = {}) => ({
  index,
  section: 'body',
  narration: 'Two friends start saving on the same day and one ends up with far more money.',
  imagePrompt: 'two friends on a park bench at sunset',
  motion: [Motion.ZOOM_IN, Motion.PAN_LEFT, Motion.ZOOM_OUT][index % 3],
  visual: SceneVisual.AI_IMAGE,
  visualSource: null as string | null,
  ...over,
});
/** The scene from the bug report: 11 words, one short of the limit. */
const short = { narration: 'Third trick: type multiple cursors with control alt and a click..............' };
const writer = (...answers: { narration?: string; imagePrompt?: string }[]) => {
  const asked: SceneRewriteRequest[] = [];
  return {
    asked,
    rewriteScenes: async (req: SceneRewriteRequest) => {
      asked.push(req);
      const a = answers[Math.min(asked.length, answers.length) - 1];
      return req.broken.map((b) => ({ index: b.index, narration: a.narration ?? b.narration, imagePrompt: a.imagePrompt ?? 'changed picture' }));
    },
  };
};

describe('repairScenes', () => {
  it('rewrites the short narration and keeps its picture and the other scenes', async () => {
    const before = [scene(1), scene(2, short), scene(3)];
    expect(checkScript(before, project).map((p) => p.rule)).toEqual(['scene-size']);
    const w = writer({ narration: GOOD });
    const out = await repairScenes(before, project, w);
    expect(out.changed).toEqual([2]);
    expect(out.scenes[1]).toEqual({ ...before[1], narration: GOOD });
    expect(checkScript(out.scenes, project)).toEqual([]);
    expect(w.asked).toHaveLength(1);
    expect(before[1].narration).toBe(short.narration);
  });

  it('asks again, saying why, when the first rewrite still breaks the rule', async () => {
    const w = writer({ narration: 'Still too short.' }, { narration: GOOD });
    const out = await repairScenes([scene(1), scene(2, short), scene(3)], project, w);
    expect(out.scenes[1].narration).toBe(GOOD);
    expect(w.asked[1].broken[0].problems[0]).toContain('Still too short.');
  });

  it('keeps the original when no rewrite passes or the writer is down', async () => {
    const before = [scene(1), scene(2, short), scene(3)];
    const w = writer({ narration: 'Nope.' });
    expect((await repairScenes(before, project, w)).changed).toEqual([]);
    expect(w.asked).toHaveLength(2);
    const down = { rewriteScenes: async () => Promise.reject(new Error('busy')) };
    const out = await repairScenes(before, project, down);
    expect(out).toEqual({ scenes: before, changed: [], error: new Error('busy') });
  });

  it('fixes camera moves and unmarked objects without the writer', async () => {
    const same = { motion: Motion.ZOOM_IN };
    const before = [scene(1, same), scene(2, { ...same, imagePrompt: 'a man reading a book' }), scene(3, same), scene(4, same), scene(5, same)];
    const w = writer({});
    const out = await repairScenes(before, project, w);
    expect(checkScript(out.scenes, project)).toEqual([]);
    expect(w.asked).toHaveLength(0);
  });

  it('rewrites a picture that asks for writing, leaving the narration', async () => {
    const before = [scene(1, { imagePrompt: 'a wall with a logo' }), scene(2), scene(3)];
    const out = await repairScenes(before, project, writer({ narration: 'x', imagePrompt: 'a hand near a laptop' }));
    expect(out.scenes[0].imagePrompt).toBe('a hand near a blank, unmarked laptop');
    expect(out.scenes[0].narration).toBe(before[0].narration);
  });

  it('touches only the scene asked for', async () => {
    const out = await repairScenes([scene(1, short), scene(2, short), scene(3)], project, writer({ narration: GOOD }), 2);
    expect(out.changed).toEqual([2]);
  });

  it('refuses a rewrite that drops a phrase the slide animation is timed to', async () => {
    const slide = { visual: SceneVisual.CODE, visualSource: JSON.stringify({ kind: 'code', steps: [{ lines: [1], cue: 'multiple cursors' }] }) };
    const before = [scene(1), scene(2, { ...short, ...slide }), scene(3)];
    expect(cuesIn(before[1])).toEqual(['multiple cursors']);
    expect((await repairScenes(before, project, writer({ narration: GOOD }))).changed).toEqual([]);
    const kept = `${GOOD.slice(0, -1)} with multiple cursors.`;
    expect((await repairScenes(before, project, writer({ narration: kept }))).scenes[1].narration).toBe(kept);
  });

  it('never hides a wrong-book review by rewriting one scene', async () => {
    const review = { topic: 'tuesdays with morrie', title: 'tuesdays with morrie', format: VideoFormat.BOOK_REVIEW };
    const w = writer({ narration: GOOD });
    expect((await repairScenes([scene(1), scene(2), scene(3)], review, w)).changed).toEqual([]);
    expect(w.asked).toHaveLength(0);
  });
});
