import { Scene } from './scene.entity';
import { SceneVisual, VideoFormat } from '../common/enums';

/** Words in a book-review topic that say nothing about which book it is. */
const TOPIC_FILLER = new Set(
  'book books review reviews summary summarise summarize about from with that this what does into their your some most best ideas idea lessons lesson explained explain author novel read reading main key big great why how should video short story stories part theme themes message chapter chapters takeaways quotes'.split(
    ' ',
  ),
);

/** Edits needed to turn a into b (insert, delete or change one letter each). */
function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = keep;
    }
  }
  return row[b.length];
}

const wordsOf = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);

/**
 * Whether a book review's narration names the book its topic asks for. Typos in the topic are forgiven
 * ("morrrie" matches "Morrie"), so it catches a script about the wrong book, not a misspelt request.
 * At least half of the topic's telling words must appear somewhere in the narration.
 */
const bookWords = (text: string) => [...new Set(wordsOf(text).filter((w) => w.length >= 4 && !TOPIC_FILLER.has(w)))];

/**
 * What the script writer is asked to write about. A book review often has the book in its title
 * ("tuesdays with morrie") and only the angle in its topic ("main theme of the book"); without the
 * title the writer picks a book of its own, so the title is put in front of such a topic.
 */
export function reviewTopic(format: VideoFormat | string, title: string, topic: string): string {
  if (format !== VideoFormat.BOOK_REVIEW || !bookWords(title).length) return topic;
  if (namesTheBook(title, [{ narration: topic }])) return topic;
  return `The book "${title.trim()}": ${topic.trim()}`;
}

export function namesTheBook(topic: string, scenes: Pick<Scene, 'narration'>[]): boolean {
  const wanted = bookWords(topic);
  if (!wanted.length) return true;
  const said = new Set(wordsOf(scenes.map((s) => s.narration).join(' ')));
  const close = (w: string) => {
    if (said.has(w) || said.has(w.replace(/s$/, ''))) return true;
    const allowed = w.length >= 7 ? 2 : 1;
    for (const s of said) if (Math.abs(s.length - w.length) <= allowed && editDistance(w, s) <= allowed) return true;
    return false;
  };
  const hits = wanted.filter(close).length;
  return hits >= Math.ceil(wanted.length / 2);
}

export interface ScriptProblem {
  scene?: number;
  rule: string;
  message: string;
  /** A corrected picture prompt the web app can apply with one click, when the fix is mechanical. */
  fix?: string;
}

/** The prompt with "blank, unmarked" put before the first mention of each object (an "an" before it becomes "a"). */
export function blankPrompt(prompt: string, words: string[]): string {
  let out = prompt;
  for (const w of words) {
    const re = new RegExp(`(\\ban\\s+)?\\b(${w}s?)\\b`, 'i');
    out = out.replace(re, (_m, an: string | undefined, noun: string) => `${an ? an.replace(/an/i, (x) => (x[0] === 'A' ? 'A' : 'a')) : ''}blank, unmarked ${noun}`);
  }
  return out;
}

/**
 * Things image models cover in fake lettering unless told they are blank. The same list as the engine's
 * `vidforge/lint.py` (MARKABLE_OBJECTS), so a script that passes here also passes the engine's own check.
 * Keep the two in step; the script writer is given this list too (see gemini-script.provider.ts).
 */
export const MARKABLE_OBJECTS = [
  // paper
  'cheque', 'check', 'paper', 'papers', 'document', 'letter', 'envelope', 'newspaper', 'book',
  'page', 'scroll', 'papyrus', 'parchment', 'map', 'receipt', 'ticket', 'card', 'certificate',
  'contract', 'note', 'notebook', 'ledger', 'banknote', 'bill', 'invoice', 'poster', 'flyer',
  'coin', 'medal', 'stamp', 'token',
  'label', 'calendar', 'diary', 'manuscript', 'tablet', 'coupon',
  // signs
  'sign', 'signpost', 'signboard', 'billboard', 'banner', 'placard', 'plaque', 'chalkboard',
  'blackboard', 'whiteboard', 'noticeboard', 'menu', 'nameplate',
  // screens
  'screen', 'monitor', 'laptop', 'computer', 'phone', 'smartphone', 'television', 'tv',
  'calculator',
];
const MARKED_OBJECTS = new RegExp(`\\b(${MARKABLE_OBJECTS.join('|')})s?\\b`, 'gi');
/**
 * A picture prompt with "blank, unmarked" added before each markable object that lacks it. Run on every
 * freshly written script, because the writer sometimes forgets the rule it was given.
 */
export function markBlank(prompt: string): string {
  if (/\bblank\b/i.test(prompt) && /\bunmarked\b/i.test(prompt)) return prompt;
  const found = [...new Set([...prompt.matchAll(MARKED_OBJECTS)].map((m) => m[1].toLowerCase()))];
  return found.length ? blankPrompt(prompt, found) : prompt;
}
/** The engine's own limit on narration per scene (vidforge SCENE_WORDS). */
export const SCENE_WORDS = { min: 12, max: 30 };

/**
 * A server-side subset of vidforge's `vf lint`, run before approval so the
 * user gets the error in the web app. The engine runs the full lint again.
 */
export function checkScript(
  scenes: Pick<Scene, 'index' | 'narration' | 'imagePrompt' | 'motion' | 'visual'>[],
  project?: { topic: string; title?: string; format?: VideoFormat | string | null },
): ScriptProblem[] {
  const problems: ScriptProblem[] = [];
  if (scenes.length < 3) problems.push({ rule: 'scene-count', message: 'A script needs at least 3 scenes.' });
  // The book is usually named in the title ("tuesdays with morrie") and the topic says what to cover
  // ("main theme of the book"), so the title is checked first and the topic only when the title names nothing.
  const bookName = project ? (bookWords(project.title ?? '').length ? project.title! : project.topic) : '';
  if (project?.format === VideoFormat.BOOK_REVIEW && scenes.length && !namesTheBook(bookName, scenes)) {
    problems.push({
      scene: scenes[0].index,
      rule: 'right-book',
      message:
        `This review is meant to be about "${bookName.trim()}", but the narration never names that book. ` +
        `The script may be about a different book. Check it, then press Rewrite script, or edit scene ${scenes[0].index} so it names the book and its author.`,
    });
  }
  scenes.forEach((s, i) => {
    const words = s.narration.trim().split(/\s+/).length;
    if (words < SCENE_WORDS.min || words > SCENE_WORDS.max) {
      problems.push({
        scene: s.index,
        rule: 'scene-size',
        message: `The narration has ${words} words. Keep each scene between ${SCENE_WORDS.min} and ${SCENE_WORDS.max} words, so a new picture appears every 5 to 12 seconds.`,
      });
    }
    if (s.visual === SceneVisual.AI_IMAGE) {
      const asks = s.imagePrompt.match(/\b(text|words?|logo|caption)\b/i);
      if (asks && !/\bno text\b/i.test(s.imagePrompt)) {
        problems.push({
          scene: s.index,
          rule: 'no-text',
          message: `The picture asks for "${asks[1]}". Pictures can't contain readable text or logos; describe the scene without it.`,
        });
      }
      const found = [...new Set([...s.imagePrompt.matchAll(MARKED_OBJECTS)].map((m) => m[1].toLowerCase()))];
      if (found.length && !(/\bblank\b/i.test(s.imagePrompt) && /\bunmarked\b/i.test(s.imagePrompt))) {
        const list = found.map((w) => `"${w}"`).join(', ');
        problems.push({
          scene: s.index,
          rule: 'blank-objects',
          message:
            `The picture mentions ${list}. The picture maker draws fake writing on things like that, so add ` +
            `"blank and unmarked" (for example "a blank, unmarked ${found[0]}"), or leave the object out.`,
          fix: blankPrompt(s.imagePrompt, found),
        });
      }
    }
    if (i >= 2 && scenes[i - 1].motion === s.motion && scenes[i - 2].motion === s.motion) {
      problems.push({ scene: s.index, rule: 'motion-repeat', message: 'Same motion three scenes in a row.' });
    }
  });
  return problems;
}
