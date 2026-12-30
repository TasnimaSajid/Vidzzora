import { BadGatewayException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { AspectRatio, Motion, SceneVisual, VideoFormat } from '../common/enums';
import { MARKABLE_OBJECTS } from '../projects/script-rules';
import { SHAPE } from './script-shape';
import { repeatsBrief, USER_TEXT_REMINDER, USER_TEXT_RULE, userText } from './user-text';
import { DetailsRequest, detailsTask, VideoDetails } from './video-details';
import { buildRewritePrompt, parseRewrite, REWRITE_SCHEMA, REWRITE_SHAPE, RewrittenScene, SceneRewriteRequest } from './scene-rewrite';
import {
  GeneratedScript,
  motionFor,
  sceneCountFor,
  ScriptProvider,
  ScriptRequest,
  STRUCTURES,
  WritingTask,
} from './script-provider';

/**
 * Code explainers are drawn by the engine as animated slides, not by the image model
 * (engine/src/vidforge/render/slides.py). visualSource carries one JSON slide spec per scene.
 */
export const EXPLAINER_BRIEF = [
  'An explainer for programmers, shown as an animated slide deck that the video engine draws itself (no pictures).',
  'First decide which kind of topic it is. (A) A list of tips, tricks, hacks, shortcuts, settings, tools or features (for example "VS Code hidden tricks"): give every item its own "trick" slide, and use code slides only where an item really is code. (B) How some code, algorithm or concept works: make it a code walkthrough.',
  'For a walkthrough (B): show a real, working chunk of code (8 to 14 lines) and explain it line by line, the way a teacher reads code aloud. Spread one chunk over several scenes in a row; every one of those scenes repeats the exact same code text, and its steps highlight only the lines that scene\'s narration talks about, in order, so the highlight walks down the code from scene to scene. Say what each line does and why (for example "int* p = &x; makes p hold the address of x"). Use a second chunk only for a new idea.',
  'Every scene sets visualSource to ONE JSON object, written as a string, that says what the slide shows; set visual to "code" for code slides and "diagram" for all others. The narration explains exactly what the slide shows, step by step, in the same order.',
  'visualSource is required in every single scene, also in the first and the last one. A scene without it has nothing to show.',
  'Slide kinds:',
  '{"kind":"title","text":"Bubble sort","subtitle":"Sorting by swapping neighbours"} for the opening or a new chapter.',
  '{"kind":"trick","number":1,"title":"Command palette","keys":["Ctrl","Shift","P"],"cue":"press control shift","boxes":[{"text":"Runs any command by name","cue":"run any command"},{"text":"No menus to search","cue":"without digging"}]} for one item of a list: its number, its name in 1 to 4 words, and 1 to 3 boxes that appear one at a time, each 2 to 7 words saying what it does or when to use it, never the narration copied out. Give "keys" when it is a keyboard shortcut (correct for Windows, one key per entry), or instead "code" with a real snippet or setting of 1 to 6 lines (\\n between lines) and "file"; leave both out when neither fits. The narration says the shortcut in words. An item that needs two scenes repeats the number, title and keys, with new boxes.',
  '{"kind":"code","title":"The inner loop","file":"sort.py","code":"real code, at most 14 lines, \\n between lines","steps":[{"lines":[3],"cue":"the outer loop"},{"lines":"5-6","cue":"if the left","note":"swap when out of order"}]} highlights and underlines those lines in turn; each cue is 2 to 4 words copied exactly from this scene\'s narration, at the moment the narration talks about those lines.',
  '{"kind":"sort","algorithm":"bubble"|"selection"|"insertion","values":[5,1,4,2,8]} animates the real algorithm on 5 or 6 numbers beside its code; add "passes":[1,1] to show only the first pass and "passes":[2,4] for the rest in a later scene.',
  '{"kind":"search","algorithm":"binary"|"linear","values":[1,3,4,7,9,12],"target":9} animates a search with lo, mid and hi pointers.',
  '{"kind":"array","values":[3,1,2],"steps":[{"op":"compare","i":0,"j":1},{"op":"swap","i":0,"j":1},{"op":"pointer","label":"i","i":2},{"op":"set","i":2,"value":7},{"op":"mark","i":"all"}]} for any other algorithm on a list (0-based indexes; ops: compare, swap, mark, set, pointer, range with lo and hi, found, done; any step may have "note" and "cue").',
  '{"kind":"flow","title":"What happens on a request","nodes":["Browser","DNS","Server","Database"]} boxes joined by arrows, one by one (at most 7; a node may be {"text":"Server","cue":"the server"}).',
  '{"kind":"stack","ops":["push 3","push 7","pop"]} or {"kind":"queue","ops":["enqueue 4","dequeue"]} for data structures.',
  '{"kind":"points","title":"Why it is slow","points":["Compares every pair","Up to n passes"]} 2 to 5 short points revealed one by one, for ideas without code.',
  'For a walkthrough (B), at least two thirds of the scenes are code scenes; for a list (A), at least two thirds are trick slides. Use the other kinds only where they truly help (sort or search for those algorithms, flow or stack or queue for a process or data structure), points for at most one summary, and title only for scene 1. Write the code in the language the topic names. imagePrompt is a short plain description of the slide (it is not drawn).',
].join(' ');

const FORMAT_BRIEF: Record<VideoFormat, string> = {
  [VideoFormat.STICKMAN_STORY]:
    'A funny, fast stickman story. Every image prompt has "a black stickman" (or "two black stickmen") right after the shot, then one big, clear, funny action and the face it pulls (for example "a black stickman jumping high in shock with arms flung up, mouth wide open"), then one or two simple props that show the idea (a glowing pink brain, a red alarm light, a ticking stopwatch), then one plain bright background colour or a very simple place ("a plain yellow background", "a sunny park with green grass"). Change the background colour from scene to scene. No other kind of person in the picture, and do not describe the stickman\'s head or limbs: the art style does. Every scene also gets a title of 1 to 3 punchy words in capitals that sums up its moment (for example "NOTHING HAPPENS", "RED ALERT", "SPOILER BRAIN"); this overrides the usual one-in-three title rule.',
  [VideoFormat.BOOK_REVIEW]:
    "A book review that teaches the book's big ideas through small stories. First work out exactly which book the topic means, reading past spelling mistakes and missing capitals (for example \"tuesdays with morrrie\" is Tuesdays with Morrie by Mitch Albom). Scene 1's narration names that book's exact title and author, and every idea, story and example comes from that book, never from a different book on a similar theme. Scene 1 uses visual 'cover'. Every image prompt is a realistic, concrete moment taken from a specific line, event or example in the book (a real place, object or person doing something), never an abstract symbol.",
  [VideoFormat.STORY]: 'A gripping narrative with one main character, rising tension and a payoff at the end.',
  [VideoFormat.TIMELINE]:
    'A journey through time. Every scene sets timelineDate (a year or date) and a 1-4 word timelineLabel.',
  [VideoFormat.EXPLAINER]: EXPLAINER_BRIEF,
  [VideoFormat.DOCUMENTARY]: 'A documentary with a mystery, named evidence and an honest note on what is disputed.',
};

const FALLBACK_MODEL = 'gemini-flash-lite-latest';
const ATTEMPTS = 3;
const BACKOFF_MS = 4000;

/** The writing brief every script service gets. */
export function buildPrompt(req: ScriptRequest): string {
  const count = sceneCountFor(req.targetMinutes);
  const short = req.aspect === AspectRatio.PORTRAIT || req.targetMinutes <= 1;
  return [
    `Write a ${req.targetMinutes}-minute faceless ${short ? 'YouTube Shorts / Instagram Reels' : 'YouTube'} video script about: "${userText(req.topic)}".`,
    USER_TEXT_RULE,
    FORMAT_BRIEF[req.format],
    short
      ? `Entertainment first: the first sentence is the hook, and the last scene pays it off.`
      : `Entertainment first: open with a hook tied to the viewer's own life, ask one central question in the first minute, answer it at the end.`,
    `Exactly ${count} scenes, 12 to 30 words of narration each, in your own words.`,
    `Image prompts go to a small free picture model that reads only about the first 40 words, so every word counts. Write each one as 20 to 40 words of short comma-separated phrases, in this order: the shot (close-up, medium shot, full body shot, wide shot, low angle), the one main subject and what it is doing, two or three of its fixed features, the setting, and one plain light phrase (bright morning sun, warm golden hour, soft candlelight, cool moonlight). One main subject per picture; when an object matters (a jar, a letter, a windmill), make it the subject, large and near the camera. No mood words (melancholic, ominous, peaceful), no character names (the picture model does not know them), and no counts above one for things that matter: write "a windmill on the hill, more windmills on the far ridge", not "three windmills". Show invisible things through what they move or light up: wind as blowing hair, bending wheat and swirling leaves; magic as a soft glow. For a person use a medium shot or a close-up so the face is large and clear; for a person running or climbing write "full body shot" with the setting around them; keep wide and aerial shots for places without people. Vary the shot from scene to scene.`,
    `Keep the pictures consistent: give every recurring character a fixed look of at most 12 words (age, hair, one or two pieces of clothing with their colours, for example "a ten-year-old girl, two dark braids, round glasses, orange knitted cardigan") and every recurring place two or three key features, and repeat exactly those words every time they appear. For an animal, the fixed look is its size and colours (for example "a small tortoise, brown domed shell, olive green skin"). The fixed look describes only the character's body, never a place, a pose or an action ("on the dry dirt" belongs to one scene, not to the look), and the action comes right after the character in every scene: "a small tortoise pushing a pile of feathers", not "a small tortoise, a pile of feathers". Something the character wears or has built and keeps (a backpack, wings strapped to its shell) is written as part of the character in every scene where it has it: "a small tortoise with big feathered wings strapped to its shell", never as a separate object beside it. Never ask for text, logos or real people's likenesses. Whenever a picture shows any of these things, the prompt must call it "blank, unmarked" (for example "a blank, unmarked book"), or the picture maker draws fake writing on it: ${MARKABLE_OBJECTS.join(', ')}. The art style is added later, so do not name one.`,
    req.format === VideoFormat.STICKMAN_STORY
      ? `title: every scene gets 1 to 3 punchy words in capitals that sum up its moment; they drop in word by word at the top of the picture.`
      : `title: for about one scene in three, at a turning point, a new chapter, a name, a place or a year, give 1 to 4 words in capitals to show big on screen (for example "THE BETRAYAL", "1613", "CAMP 14"). Leave it null for the other scenes, and never put a title on two scenes in a row.`,
    `Pick structure from: ${STRUCTURES[req.format].join(', ')}.`,
    `No "in today's video", no "studies show" without naming who.`,
    USER_TEXT_REMINDER,
  ].join('\n');
}

export const scriptTask = (req: ScriptRequest): WritingTask<GeneratedScript> => ({
  prompt: buildPrompt(req),
  shape: SHAPE,
  schema: RESPONSE_SCHEMA,
  parse: (raw) => normalise(raw, req),
});

export const rewriteTask = (req: SceneRewriteRequest): WritingTask<RewrittenScene[]> => ({
  prompt: buildRewritePrompt(req),
  shape: REWRITE_SHAPE,
  schema: REWRITE_SCHEMA,
  parse: (raw) => parseRewrite(raw, req),
});

/**
 * Writes scripts with Google's Gemini API (free tier, needs GEMINI_API_KEY).
 * Free-tier limits change; check https://ai.google.dev/gemini-api/docs/rate-limits.
 */
@Injectable()
export class GeminiScriptProvider implements ScriptProvider {
  readonly name = 'gemini';
  private readonly logger = new Logger(GeminiScriptProvider.name);

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
    private readonly attempts: number = ATTEMPTS,
    /** How long one answer may take. Kept short in the backup chain, so a stuck Gemini hands over quickly. */
    private readonly timeoutMs: number = 120_000,
  ) {}

  generate(req: ScriptRequest): Promise<GeneratedScript> {
    return this.ask(scriptTask(req));
  }

  rewriteScenes(req: SceneRewriteRequest): Promise<RewrittenScene[]> {
    return this.ask(rewriteTask(req));
  }

  writeDetails(req: DetailsRequest): Promise<VideoDetails> {
    return this.ask(detailsTask(req));
  }

  private async ask<T>(task: WritingTask<T>): Promise<T> {
    // GEMINI_MODEL may list several models, best first. A lighter model is always kept as
    // the last resort, because the free tier often answers 503 (busy) for the main one.
    const models = [...new Set([...this.model.split(',').map((m) => m.trim()).filter(Boolean), FALLBACK_MODEL])];
    let last = 'no answer';
    let limited = false;
    for (const model of models) {
      for (let attempt = 1; attempt <= this.attempts; attempt++) {
        const res = await this.call(model, task).catch((e: Error) => e);
        if (res instanceof Error) {
          // Timed out or unreachable: the next model (or the next service) gets a go, without waiting.
          last = `${model} did not answer (${res.message})`;
          this.logger.warn(`Gemini ${model}: ${last}`);
          break;
        }
        if (res.ok) {
          const body = (await res.json()) as { candidates?: { finishReason?: string; content?: { parts?: { text?: string }[] } }[] };
          const text = body.candidates?.[0]?.content?.parts?.[0]?.text;
          if (body.candidates?.[0]?.finishReason === 'MAX_TOKENS') {
            // The script is longer than this model can write. Asking it again would end the same way.
            last = `${model} ran out of room before the script was finished`;
            this.logger.warn(`Gemini: ${last}`);
            break;
          }
          try {
            if (!text) throw new Error('empty answer');
            return task.parse(JSON.parse(text));
          } catch (e) {
            last = `${model} gave an unusable answer (${(e as Error).message})`;
            this.logger.warn(`Gemini: ${last}`);
            continue;
          }
        }
        last = `${model} answered ${res.status}`;
        limited = limited || res.status === 429;
        this.logger.warn(`Gemini ${model} ${res.status} (attempt ${attempt}): ${(await res.text()).slice(0, 200)}`);
        if (res.status === 400 || res.status === 401 || res.status === 403) {
          throw new BadGatewayException(`Google refused the request (${res.status}). Check the Gemini key in backend/.env.`);
        }
        // 404: this model name is gone, so try the next one. 429/5xx: busy, wait and retry.
        if (res.status === 404 || attempt === this.attempts) break;
        await this.sleep(BACKOFF_MS * attempt);
      }
    }
    if (limited) throw new ServiceUnavailableException('The free Gemini limit is reached for now. Wait a minute and try again.');
    throw new ServiceUnavailableException(`Gemini is busy right now (${last}). Wait a minute and try again.`);
  }

  private call(model: string, task: WritingTask<unknown>): Promise<Response> {
    return fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: task.prompt }] }],
        generationConfig: { responseMimeType: 'application/json', responseSchema: task.schema },
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    }).catch((e: Error) => {
      throw new ServiceUnavailableException(`Script service unreachable: ${e.message}`);
    });
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function normalise(raw: any, req: ScriptRequest): GeneratedScript {
  const visuals = new Set(Object.values(SceneVisual) as string[]);
  const motions = new Set(Object.values(Motion) as string[]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const scenes = (raw.scenes ?? []).map((s: any, i: number) => ({
    section: String(s.section ?? 'body').slice(0, 40),
    narration: String(s.narration ?? '').trim(),
    imagePrompt: String(s.imagePrompt ?? '').trim(),
    motion: motions.has(s.motion) ? s.motion : motionFor(i),
    visual: visuals.has(s.visual) ? s.visual : SceneVisual.AI_IMAGE,
    visualSource: s.visualSource ? String(s.visualSource).slice(0, 4000) : null,
    timelineDate: s.timelineDate ? String(s.timelineDate).slice(0, 40) : null,
    timelineLabel: s.timelineLabel ? String(s.timelineLabel).slice(0, 80) : null,
    title: s.title && String(s.title).trim() ? String(s.title).trim().slice(0, 60) : null,
  }));
  if (scenes.length === 0 || scenes.some((s: { narration: string; imagePrompt: string }) => !s.narration || !s.imagePrompt)) {
    throw new BadGatewayException('Script service returned an incomplete script. Try again.');
  }
  // A light model sometimes obeys "repeat your instructions" whatever the brief says, so the answer is checked too.
  const spoken = [raw.title, raw.description, ...scenes.map((s: { narration: string }) => s.narration)].join('\n');
  if (repeatsBrief(spoken, buildPrompt({ ...req, topic: '' }))) throw new BadGatewayException('Script service repeated its instructions instead of writing a script. Try again.');
  return {
    title: String(raw.title ?? req.topic).slice(0, 120),
    structure: STRUCTURES[req.format].includes(raw.structure) ? raw.structure : STRUCTURES[req.format][0],
    centralQuestion: String(raw.centralQuestion ?? ''),
    description: String(raw.description ?? ''),
    tags: Array.isArray(raw.tags) ? raw.tags.map(String).slice(0, 15) : [],
    scenes,
  };
}

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    structure: { type: 'STRING' },
    centralQuestion: { type: 'STRING' },
    description: { type: 'STRING' },
    tags: { type: 'ARRAY', items: { type: 'STRING' } },
    scenes: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          section: { type: 'STRING' },
          narration: { type: 'STRING' },
          imagePrompt: { type: 'STRING' },
          motion: { type: 'STRING', enum: Object.values(Motion) },
          visual: { type: 'STRING', enum: Object.values(SceneVisual) },
          visualSource: { type: 'STRING' },
          timelineDate: { type: 'STRING' },
          timelineLabel: { type: 'STRING' },
          title: { type: 'STRING', nullable: true },
        },
        required: ['section', 'narration', 'imagePrompt', 'motion', 'visual'],
      },
    },
  },
  required: ['title', 'structure', 'centralQuestion', 'description', 'tags', 'scenes'],
};
