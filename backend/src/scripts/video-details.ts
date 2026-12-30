import { VideoFormat } from '../common/enums';
import type { WritingTask } from './script-provider';
import { repeatsBrief, USER_TEXT_REMINDER, USER_TEXT_RULE, userText } from './user-text';

/** What the writer needs to know about a finished video. */
export interface DetailsRequest {
  title: string;
  topic: string;
  format: VideoFormat;
  /** A 9:16 Short, which has no chapters. */
  isShort: boolean;
  /** The first, rough description and tags, written with the script. */
  description: string;
  tags: string[];
  scenes: { index: number; startSeconds: number; narration: string; label: string | null }[];
}

export interface VideoDetails {
  title: string;
  /** The opening and the paragraphs. The other parts are added by composeDescription. */
  description: string;
  /** What the viewer learns, shown as a list. */
  points: string[];
  /** A question for the comments and a reason to subscribe. */
  callToAction: string;
  chapters: { scene: number; title: string }[];
  tags: string[];
  hashtags: string[];
  /** 2 to 4 words drawn on the thumbnail. */
  thumbnailText: string;
}

/** YouTube's rules for chapters: the first at 0:00, at least three, each at least 10 seconds long. */
const MIN_CHAPTERS = 3;
const MIN_CHAPTER_SECONDS = 10;
const TITLE_LIMIT = 100;
/** YouTube allows 500 characters of tags; a tag with a space counts two more, and commas count. */
const TAGS_LIMIT = 480;
/** A shorter description than this is asked for again. */
const MIN_WORDS = { video: 90, short: 30 };
/** YouTube's limit for the whole description, in bytes. */
export const DESCRIPTION_LIMIT = 5000;

const SHAPE = `Answer with one JSON object and nothing else, in exactly this shape:
{ "title": string, "description": string, "points": string[], "callToAction": string, "chapters": [{ "scene": number, "title": string }], "tags": string[], "hashtags": string[], "thumbnailText": string }`;

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    description: { type: 'STRING' },
    points: { type: 'ARRAY', items: { type: 'STRING' } },
    callToAction: { type: 'STRING' },
    chapters: {
      type: 'ARRAY',
      items: { type: 'OBJECT', properties: { scene: { type: 'INTEGER' }, title: { type: 'STRING' } }, required: ['scene', 'title'] },
    },
    tags: { type: 'ARRAY', items: { type: 'STRING' } },
    hashtags: { type: 'ARRAY', items: { type: 'STRING' } },
    thumbnailText: { type: 'STRING' },
  },
  required: ['title', 'description', 'points', 'callToAction', 'chapters', 'tags', 'hashtags', 'thumbnailText'],
};

export function buildDetailsPrompt(req: DetailsRequest): string {
  return [
    `Write the YouTube details for this finished ${req.isShort ? 'YouTube Short' : 'video'}. Its working title is "${userText(req.title)}" and its topic is "${userText(req.topic)}".`,
    USER_TEXT_RULE,
    'Below is its full narration, with the scene number and the second each scene starts.',
    ...req.scenes.map((s) => `${s.index}. (${Math.floor(s.startSeconds)}s) ${userText(s.narration)}`),
    '',
    'title: 30 to 65 characters. Say the most interesting true thing about the video, with the words people would search for near the start. Sentence case, no quotation marks, no emoji, no words in full capitals.',
    `description: a full YouTube description of ${req.isShort ? '60 to 110 words in two paragraphs' : '200 to 320 words in four or five paragraphs with an empty line between them'}. YouTube search reads all of it, but viewers see only the first two lines before "more".`,
    '- The first sentence, under 120 characters, has the main search phrase and says what the viewer gets. The second gives a reason to watch now.',
    req.isShort
      ? '- The second paragraph tells what happens in the Short and why it matters.'
      : '- The next paragraphs explain the subject in depth: what it is, the main ideas in the order the video shows them, why it matters, and who the video is for.',
    '- Use the main search phrase 2 or 3 times and related phrases people search for once each, always inside natural sentences. Never a list of keywords.',
    '- Write to the viewer in plain words. No timestamps, links, hashtags or lists here, and do not ask to like or subscribe: those have their own fields.',
    req.isShort
      ? 'points: an empty list.'
      : 'points: 4 to 6 things the viewer will learn, each 4 to 12 words, specific to this video.',
    'callToAction: two short sentences. First a question about this subject that viewers can answer in the comments, then an invitation to subscribe for more videos on the subject, naming it.',
    req.isShort
      ? 'chapters: an empty list.'
      : 'chapters: the timeline of the video. Pick the scenes where a new part begins, scene 1 always included, each at least 10 seconds after the one before. Aim for 3 to 8. Each title is 2 to 6 words that name what happens in that part, in sentence case.',
    'tags: 12 to 18 search phrases of 1 to 5 words that people really type, most specific first, then broader ones. Together under 450 characters.',
    'hashtags: 3 to 5 single words or joined words, without the # sign, all directly about this video. The three most important first, because YouTube shows three beside the title.',
    'thumbnailText: 2 to 4 short words, at most 24 characters, that make someone curious and do not repeat the title.',
    'Facts about the story, people, numbers and results come only from the narration. You may explain a well-known term in general words. Never invent a name, a number, a source or a promise.',
    USER_TEXT_REMINDER,
  ].join('\n');
}

const line = (v: unknown, max: number) =>
  String(v ?? '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.map((x) => String(x ?? '')) : [];
}

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** Clean, different tags, as many as fit in YouTube's limit. */
function fitTags(tags: string[]): string[] {
  const kept = new Map<string, string>();
  let used = 0;
  for (const raw of tags) {
    const tag = line(raw.replace(/[#,]/g, ' '), 40);
    const cost = tag.length + (tag.includes(' ') ? 2 : 0) + 1;
    if (!tag || kept.has(tag.toLowerCase()) || used + cost > TAGS_LIMIT) continue;
    kept.set(tag.toLowerCase(), tag);
    used += cost;
  }
  return [...kept.values()].slice(0, 20);
}

const asHashtags = (words: string[]) => [...new Set(words.map((h) => h.replace(/[^\p{L}\p{N}_]/gu, '')).filter(Boolean))].slice(0, 5);

/** Cleans the writer's answer. Throws when there is no usable title or the description is too short. */
export function parseDetails(raw: unknown, req: DetailsRequest): VideoDetails {
  const r = (raw ?? {}) as Partial<Record<keyof VideoDetails, unknown>>;
  const title = line(r.title, TITLE_LIMIT).replace(/^["\u201c]+|["\u201d]+$/g, '');
  const description = String(r.description ?? '')
    .replace(/[<>]/g, '')
    .split('\n')
    .map((l) => l.trim())
    // The app adds the real chapters and hashtags itself.
    .filter((l) => !/^\(?\d{1,2}:\d{2}/.test(l) && !/^#\w/.test(l) && !/^(chapters|timestamps)\s*:?$/i.test(l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 3000);
  if (title.length < 5 || !description) throw new Error('no usable title or description in the answer');
  if (repeatsBrief(`${title}\n${description}`, buildDetailsPrompt({ ...req, title: '', topic: '', scenes: [] }))) throw new Error('the answer repeats the instructions');
  const words = wordCount(description);
  if (words < (req.isShort ? MIN_WORDS.short : MIN_WORDS.video)) throw new Error(`the description has only ${words} words`);
  const known = new Set(req.scenes.map((s) => s.index));
  const chapters = (Array.isArray(r.chapters) ? r.chapters : [])
    .map((c: { scene?: unknown; title?: unknown } | null) => ({ scene: Number(c?.scene), title: line(c?.title, 80) }))
    .filter((c) => known.has(c.scene) && c.title);
  const thumbnail = line(r.thumbnailText, 40);
  return {
    title,
    description,
    points: strings(r.points).map((x) => line(x.replace(/^\s*[-*\u2022]\s*/, ''), 120)).filter(Boolean).slice(0, 6),
    callToAction: line(r.callToAction, 300),
    chapters,
    tags: fitTags(strings(r.tags)),
    hashtags: asHashtags(strings(r.hashtags)),
    thumbnailText: thumbnail.split(' ').length <= 6 ? thumbnail : '',
  };
}

export const detailsTask = (req: DetailsRequest): WritingTask<VideoDetails> => ({
  prompt: buildDetailsPrompt(req),
  shape: SHAPE,
  schema: SCHEMA,
  parse: (raw) => parseDetails(raw, req),
});

/** Without a writer: the script's own description and narration, and chapters from the words shown on screen. */
export function basicDetails(req: DetailsRequest): VideoDetails {
  const sentence = (s: string) => (s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s);
  return {
    title: line(req.title, TITLE_LIMIT),
    description: [req.description.trim().split(/\n\s*\n/)[0] || `A video about ${req.topic}.`, ...openingParagraphs(req)].join('\n\n'),
    points: [],
    callToAction: 'What would you add? Tell us in the comments, and subscribe for more videos like this one.',
    chapters: req.isShort ? [] : req.scenes.filter((s) => s.label).map((s) => ({ scene: s.index, title: sentence(s.label!) })),
    tags: fitTags(req.tags),
    hashtags: asHashtags(req.tags.filter((t) => wordCount(t) <= 2)).slice(0, 3),
    thumbnailText: '',
  };
}

/** The first scenes' narration, two scenes to a paragraph, up to about 150 words. */
function openingParagraphs(req: DetailsRequest): string[] {
  const out: string[] = [];
  let words = 0;
  for (let i = 0; i < req.scenes.length && words < (req.isShort ? 40 : 120); i += 2) {
    const text = req.scenes.slice(i, i + 2).map((s) => s.narration.trim()).join(' ');
    out.push(text);
    words += wordCount(text);
  }
  return out;
}

const clock = (seconds: number) => {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
};

/** Chapter lines YouTube accepts, from the real start of each scene, or none if there are too few. */
export function chapterLines(chapters: VideoDetails['chapters'], starts: Map<number, number>, durationSeconds: number): string[] {
  const kept: { at: number; title: string }[] = [];
  for (const c of [...chapters].sort((a, b) => a.scene - b.scene)) {
    if (!starts.has(c.scene)) continue;
    const at = kept.length ? Math.floor(starts.get(c.scene)!) : 0;
    if (kept.length && at - kept[kept.length - 1].at < MIN_CHAPTER_SECONDS) continue;
    if (durationSeconds - at < MIN_CHAPTER_SECONDS) continue;
    kept.push({ at, title: c.title });
  }
  return kept.length >= MIN_CHAPTERS ? kept.map((c) => `${clock(c.at)} ${c.title}`) : [];
}

/** The description as it goes to YouTube: text, what you learn, timeline, call to action, music credit, hashtags. */
export function composeDescription(d: VideoDetails, chapters: string[], musicCredit: string | null): string {
  return [
    d.description,
    d.points.length ? `What you'll learn\n${d.points.map((x) => `\u2022 ${x}`).join('\n')}` : '',
    chapters.length ? `Timeline\n${chapters.join('\n')}` : '',
    d.callToAction,
    musicCredit ?? '',
    d.hashtags.map((h) => `#${h}`).join(' '),
  ]
    .filter(Boolean)
    .join('\n\n');
}
