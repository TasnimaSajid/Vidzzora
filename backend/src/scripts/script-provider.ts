import { AspectRatio, Motion, SceneVisual, VideoFormat } from '../common/enums';
import { RewrittenScene, SceneRewriteRequest } from './scene-rewrite';
import { DetailsRequest, VideoDetails } from './video-details';

export interface ScriptRequest {
  topic: string;
  format: VideoFormat;
  aspect: AspectRatio;
  targetMinutes: number;
  imageStyle: string;
}

export interface GeneratedScene {
  section: string;
  narration: string;
  imagePrompt: string;
  motion: Motion;
  visual: SceneVisual;
  visualSource?: string | null;
  timelineDate?: string | null;
  timelineLabel?: string | null;
  /** 1 to 4 words shown big on screen as the scene opens; null for most scenes. */
  title?: string | null;
}

export interface GeneratedScript {
  title: string;
  structure: string;
  centralQuestion: string;
  description: string;
  tags: string[];
  scenes: GeneratedScene[];
}

export interface ScriptProvider {
  readonly name: string;
  generate(req: ScriptRequest): Promise<GeneratedScript>;
  /** Writes only the broken scenes again. The caller checks the result against the script rules. */
  rewriteScenes(req: SceneRewriteRequest): Promise<RewrittenScene[]>;
  /** The YouTube title, description, chapters, tags and thumbnail words for a finished video. */
  writeDetails(req: DetailsRequest): Promise<VideoDetails>;
}

/** One question for a language model: what to ask, the JSON wanted back, and how to read it. */
export interface WritingTask<T> {
  prompt: string;
  /** The answer's shape in words, for services without a schema option. */
  shape: string;
  /** The answer's shape for Gemini's responseSchema. */
  schema: object;
  /** Throws when the answer is not usable, so the next try or service gets a go. */
  parse: (raw: unknown) => T;
}

export const SCRIPT_PROVIDER = 'SCRIPT_PROVIDER';

/** Words of narration a minute, from vidforge's measured Kokoro speed (~150-160 wpm). */
export const WORDS_PER_MINUTE = 150;

/** About 20 words a scene: a new picture every 7 to 8 seconds. */
export function sceneCountFor(minutes: number): number {
  return Math.max(4, Math.round((minutes * WORDS_PER_MINUTE) / 20));
}

/** Structures per format, so scripts vary from video to video. */
export const STRUCTURES: Record<VideoFormat, string[]> = {
  [VideoFormat.STICKMAN_STORY]: ['what-would-happen-if', 'a-day-as', 'the-worst-mistake'],
  [VideoFormat.BOOK_REVIEW]: ['big-idea-breakdown', 'five-lessons', 'should-you-read-it'],
  [VideoFormat.STORY]: ['rise-and-fall', 'the-last-days-of', 'twist-ending'],
  [VideoFormat.TIMELINE]: ['chronological', 'then-vs-now', 'countdown'],
  [VideoFormat.EXPLAINER]: ['problem-then-solution', 'myth-versus-fact', 'how-it-works'],
  [VideoFormat.DOCUMENTARY]: ['mystery-then-explanation', 'what-really-happened', 'how-it-was-built'],
};

const MOTIONS = [Motion.ZOOM_IN, Motion.PAN_RIGHT, Motion.ZOOM_OUT, Motion.PAN_LEFT];

/** Never three of the same motion in a row (a vidforge lint rule). */
export function motionFor(index: number): Motion {
  return MOTIONS[index % MOTIONS.length];
}
