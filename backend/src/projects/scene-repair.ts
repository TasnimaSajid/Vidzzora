import { SceneVisual, VideoFormat } from '../common/enums';
import { motionFor, ScriptProvider } from '../scripts/script-provider';
import { BrokenScene } from '../scripts/scene-rewrite';
import { Scene } from './scene.entity';
import { checkScript, markBlank, reviewTopic, ScriptProblem } from './script-rules';

export type RepairableScene = Pick<Scene, 'index' | 'section' | 'narration' | 'imagePrompt' | 'motion' | 'visual'> & {
  visualSource?: string | null;
};
export interface RepairProject {
  topic: string;
  title: string;
  format: VideoFormat;
}

/** Problems the script writer has to solve, and the part of the scene each one is about. */
const WRITER_RULES: Record<string, 'narration' | 'imagePrompt'> = { 'scene-size': 'narration', 'no-text': 'imagePrompt' };
/** Tries per repair: models miscount words, and usually get it right when told so. */
const ROUNDS = 2;
/** The scene editor's own limits (CreateSceneDto). */
const MAX = { narration: 400, imagePrompt: 600 };

/**
 * Problems with the script as a whole (the wrong book, too few scenes). Rewriting one scene would only
 * hide these, so they need a new script.
 */
export const needsNewScript = (p: ScriptProblem) => !p.scene || p.rule === 'right-book';

const plain = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/** The cue phrases of a slide that this narration says. The engine times the highlights by them. */
export function cuesIn(scene: Pick<RepairableScene, 'narration' | 'visualSource'>): string[] {
  let slide: unknown;
  try {
    slide = JSON.parse(scene.visualSource ?? '');
  } catch {
    return []; // plain code or no slide: nothing is timed to the words
  }
  const cues: string[] = [];
  const walk = (v: unknown) => {
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v)) {
      if (k === 'cue' && typeof x === 'string' && x.trim()) cues.push(x.trim());
      else walk(x);
    }
  };
  walk(slide);
  return [...new Set(cues)].filter((c) => plain(scene.narration).includes(plain(c)));
}

/**
 * Solves the problems checkScript finds. Repeated camera moves and unmarked objects are corrected
 * directly; narration of the wrong length and pictures that ask for writing go to the script writer.
 * A rewrite is kept only when it leaves the script with fewer problems. Never throws: when the writer
 * is unavailable the scenes stay as they were and `error` says why.
 */
export async function repairScenes<T extends RepairableScene>(
  original: T[],
  project: RepairProject,
  writer: Pick<ScriptProvider, 'rewriteScenes'>,
  only?: number,
): Promise<{ scenes: T[]; changed: number[]; error?: Error }> {
  const scenes = original.map((s) => ({ ...s }));
  const check = () => checkScript(scenes, project);
  const mine = () => check().filter((p) => !needsNewScript(p) && (only === undefined || p.scene === only));

  for (const p of mine()) {
    const i = scenes.findIndex((s) => s.index === p.scene);
    if (p.rule === 'blank-objects') scenes[i].imagePrompt = markBlank(scenes[i].imagePrompt).slice(0, MAX.imagePrompt);
    if (p.rule === 'motion-repeat') {
      const beside = [scenes[i - 1]?.motion, scenes[i + 1]?.motion];
      scenes[i].motion = [0, 1, 2, 3].map(motionFor).find((m) => !beside.includes(m))!;
    }
  }

  let error: Error | undefined;
  const lastTry = new Map<number, string>();
  for (let round = 0; round < ROUNDS; round++) {
    const broken = new Map<number, BrokenScene>();
    for (const p of mine()) {
      const part = WRITER_RULES[p.rule];
      if (!part) continue;
      const s = scenes.find((x) => x.index === p.scene)!;
      const b = broken.get(s.index) ?? {
        index: s.index,
        section: s.section,
        narration: s.narration,
        imagePrompt: s.imagePrompt,
        rewrite: [],
        problems: lastTry.has(s.index) ? [lastTry.get(s.index)!] : [],
        keepPhrases: cuesIn(s),
      };
      b.rewrite.push(part);
      b.problems.push(p.message);
      broken.set(s.index, b);
    }
    if (!broken.size) break;

    let answers;
    try {
      answers = await writer.rewriteScenes({
        topic: reviewTopic(project.format, project.title, project.topic),
        format: project.format,
        script: scenes.map(({ index, narration }) => ({ index, narration })),
        broken: [...broken.values()],
      });
    } catch (e) {
      error = e as Error;
      break;
    }
    for (const a of answers) {
      const b = broken.get(a.index);
      const s = scenes.find((x) => x.index === a.index);
      if (!b || !s) continue;
      const before = { narration: s.narration, imagePrompt: s.imagePrompt };
      const count = check().length;
      if (b.rewrite.includes('narration')) s.narration = a.narration;
      if (b.rewrite.includes('imagePrompt')) {
        s.imagePrompt = s.visual === SceneVisual.AI_IMAGE ? markBlank(a.imagePrompt) : a.imagePrompt;
      }
      const lost = b.keepPhrases.filter((c) => !plain(s.narration).includes(plain(c)));
      const fits = s.narration && s.narration.length <= MAX.narration && s.imagePrompt && s.imagePrompt.length <= MAX.imagePrompt;
      const left = check();
      if (fits && !lost.length && left.length < count) continue;
      const why = lost.length
        ? `it dropped the phrase "${lost[0]}"`
        : (left.find((p) => p.scene === s.index)?.message ?? 'it was empty or far too long');
      lastTry.set(s.index, `Your last try, ${JSON.stringify(a.narration.slice(0, MAX.narration))}, was rejected: ${why}`);
      Object.assign(s, before);
    }
  }

  const changed = scenes
    .filter((s, i) => s.narration !== original[i].narration || s.imagePrompt !== original[i].imagePrompt || s.motion !== original[i].motion)
    .map((s) => s.index);
  return { scenes, changed, error };
}
