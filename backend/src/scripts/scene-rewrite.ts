import { VideoFormat } from '../common/enums';
import { USER_TEXT_REMINDER, USER_TEXT_RULE, userText } from './user-text';

/** One scene the script rules rejected, with what is wrong with it. */
export interface BrokenScene {
  index: number;
  section: string;
  narration: string;
  imagePrompt: string;
  /** Which parts to write again; the other part is kept as it is. */
  rewrite: ('narration' | 'imagePrompt')[];
  /** The rule messages, plus what was wrong with an earlier try. */
  problems: string[];
  /** Phrases the slide animation listens for, so the new narration must still say them. */
  keepPhrases: string[];
}

export interface SceneRewriteRequest {
  topic: string;
  format: VideoFormat;
  /** Every scene's narration in order, so a rewritten scene still fits its neighbours. */
  script: { index: number; narration: string }[];
  broken: BrokenScene[];
}

export interface RewrittenScene {
  index: number;
  narration: string;
  imagePrompt: string;
}

export const REWRITE_SHAPE = `Answer with one JSON object and nothing else, in exactly this shape:
{ "scenes": [{ "index": number, "narration": string, "imagePrompt": string }] }`;

export const REWRITE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    scenes: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { index: { type: 'INTEGER' }, narration: { type: 'STRING' }, imagePrompt: { type: 'STRING' } },
        required: ['index', 'narration', 'imagePrompt'],
      },
    },
  },
  required: ['scenes'],
};

/** Asks for only the broken scenes, with the whole script as context. */
export function buildRewritePrompt(req: SceneRewriteRequest): string {
  return [
    `This is the narration of a faceless YouTube video about: "${userText(req.topic)}".`,
    USER_TEXT_RULE,
    ...req.script.map((s) => `${s.index}. ${userText(s.narration)}`),
    '',
    'The scenes below break a rule. Write each one again so the problem is gone, and leave every other scene alone.',
    ...req.broken.map((s) =>
      JSON.stringify({
        index: s.index,
        section: s.section,
        narration: s.narration,
        imagePrompt: s.imagePrompt,
        writeAgain: s.rewrite,
        problems: s.problems,
        ...(s.keepPhrases.length ? { keepThesePhrasesWordForWord: s.keepPhrases } : {}),
      }),
    ),
    '',
    'Rules:',
    'Change only the parts named in writeAgain, and copy the other part exactly.',
    'Narration: 18 to 24 words, counted one by one. Keep the same point, the same tone and the same place in the story, so it still follows the scene before it and leads into the scene after it. If it was too short, add a concrete, useful detail (what happens, why it helps, when to use it), never filler and never a fact you are not sure of. If it was too long, drop the least important part. Use clean punctuation with no trailing dots.',
    'imagePrompt: 20 to 40 words of short comma-separated phrases. Keep the same shot, characters and setting, described in the same words, but show the idea without any writing: never use "text", "word", "words", "logo" or "caption".',
    USER_TEXT_REMINDER,
  ].join('\n');
}

/** Checks the answer's shape. Scenes that were not asked for are ignored. */
export function parseRewrite(raw: unknown, req: SceneRewriteRequest): RewrittenScene[] {
  const asked = new Set(req.broken.map((s) => s.index));
  const list = (raw as { scenes?: unknown } | null)?.scenes;
  const scenes = (Array.isArray(list) ? list : [])
    .map((s: Partial<RewrittenScene> | null) => ({
      index: Number(s?.index),
      narration: String(s?.narration ?? '').trim(),
      imagePrompt: String(s?.imagePrompt ?? '').trim(),
    }))
    .filter((s) => asked.has(s.index));
  if (!scenes.length) throw new Error('no rewritten scenes in the answer');
  return scenes;
}
