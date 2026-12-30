import { RenderJobState } from '../../common/enums';
import { VideoProject } from '../../projects/video-project.entity';

/** vidforge's script.json, schema_version 1, plus the new per-scene visual fields. */
export interface EngineScript {
  schema_version: 1;
  brand: string;
  topic: string;
  language: 'en';
  target_minutes: number;
  structure: string;
  central_question: { text: string; asked_in_scene: number; answered_in_scene: number } | null;
  aspect: 'landscape' | 'portrait';
  scenes: {
    index: number;
    section: string;
    narration: string;
    image_prompt: string;
    motion: string;
    claims: string[];
    visual: string;
    visual_source: string | null;
    timeline: { date: string; label: string } | null;
    title: string | null;
  }[];
  sources: never[];
  youtube: { title_options: string[]; description: string; tags: string[]; thumbnail_concept: string; thumbnail_text: string | null };
}

export interface EngineStatus {
  state: RenderJobState;
  stage: string;
  progress: number;
  error?: string;
  videoPath?: string;
  thumbnailPath?: string;
  durationSeconds?: number;
}

/** The preset's look and voice, sent with every script so presets made in the app just work. */
export interface EngineStyle {
  voice_id: string;
  image_style: string;
  /** "supplied": the user's own recordings. "cloned": the scenes already read in a copy of their voice. */
  voice_source?: 'supplied' | 'cloned';
}

/** Whose pictures a render makes. The engine counts them per user, because all users share one image account. */
export interface EngineUser {
  id: string;
  /** Pictures per UTC day; null means no limit. */
  daily_images: number | null;
  /** The pictures are made on the user's own Cloudflare account, sent with setImageAccount. */
  own_account: boolean;
}

/** Audio the app gave the engine for one scene. `tag` says what it was made from. */
export interface EngineSceneVoice {
  index: number;
  tag: string;
  seconds: number;
}

export interface EngineAudio {
  data: Buffer;
  contentType: string;
}

export interface EngineSceneImage {
  index: number;
  hasImage: boolean;
  /** Changes whenever the picture changes; used to refresh the browser's copy. */
  version: string | null;
  regenerations: number;
  /** Code slides and covers are drawn by the engine itself, not by the image model. */
  drawnLocally: boolean;
  regenerating: boolean;
  error: string | null;
}

/** What the finished video needs to be posted. */
export interface EnginePublishInfo {
  scenes: { index: number; startSeconds: number }[];
  durationSeconds: number;
  /** The credit the music's licence asks for in the description. */
  musicCredit: string | null;
}

export type EngineVoiceKind = 'recording' | 'clone';
export type EngineFileKind = 'scene' | 'video' | 'thumbnail' | EngineVoiceKind | 'captions';

export interface EngineClient {
  readonly name: string;
  /** Creates (or updates) the engine project, sends the approved script and queues a run. */
  submit(
    script: EngineScript,
    existingEngineProjectId: string | null,
    style?: EngineStyle,
    user?: EngineUser,
  ): Promise<{ engineProjectId: string; engineJobId: string }>;
  /** Gives the engine a user's own Cloudflare account, or takes it away. Kept in its memory only. */
  setImageAccount(userId: string, account: { accountId: string; token: string } | null): Promise<void>;
  /** The state of every scene picture, for the Gate 2 review screen. */
  sceneImages(engineProjectId: string): Promise<EngineSceneImage[]>;
  /** Makes one scene's picture again, optionally from a new prompt. Returns at once. */
  regenImage(engineProjectId: string, index: number, prompt?: string): Promise<void>;
  /** A picture or the finished video, as a stream. `range` is passed on for video seeking. */
  file(engineProjectId: string, kind: EngineFileKind, n?: number, opts?: { width?: number; range?: string }): Promise<Response>;
  status(engineJobId: string): Promise<EngineStatus>;
  /** Gate 2: the owner accepted the scene images, so rendering may continue. */
  acceptImages(engineProjectId: string, engineJobId: string): Promise<void>;
  publishInfo(engineProjectId: string): Promise<EnginePublishInfo>;
  /** New words on the finished thumbnails. The pictures stay the same, so none are used up. */
  setThumbnailText(engineProjectId: string, text: string): Promise<void>;
  /** The user's own picture for thumbnail n (1 to 3), with the words on top. Uses up no pictures. */
  setThumbnailPicture(engineProjectId: string, n: number, picture: EngineAudio, text: string): Promise<void>;
  /** Back to the picture that was made for thumbnail n. */
  removeThumbnailPicture(engineProjectId: string, n: number, text: string): Promise<void>;
  /** Which of the three thumbnails carry the user's own picture. */
  ownThumbnails(engineProjectId: string): Promise<number[]>;
  /** Makes the engine project before a render, so recordings have somewhere to go. */
  createProject(brand: string, topic: string): Promise<string>;
  /** Deletes the project's files for good. Fine when they are already gone; refused while it renders. */
  deleteProject(engineProjectId: string): Promise<void>;
  /** The recordings or the cloned readings there are so far, per scene. The two never mix. */
  voiceList(engineProjectId: string, kind: EngineVoiceKind): Promise<EngineSceneVoice[]>;
  /** One scene's narration. The engine converts it and trims silence at the ends. */
  putVoice(engineProjectId: string, index: number, audio: EngineAudio, tag: string): Promise<{ seconds: number }>;
  /** One recording of the whole script, cut at its pauses into the given scenes. */
  splitVoice(engineProjectId: string, indexes: number[], audio: EngineAudio, tags: string[]): Promise<{ index: number; seconds: number }[]>;
  deleteVoice(engineProjectId: string, index: number): Promise<void>;
  /** Keeps the recording a user's voice is copied from. Returns how many seconds of it are used. */
  saveClone(voiceId: string, audio: EngineAudio): Promise<{ seconds: number }>;
  /** Deletes that recording for good. Fine when it is already gone. */
  deleteClone(voiceId: string): Promise<void>;
  /** A sentence in the user's voice, made on the spot. */
  cloneSample(voiceId: string): Promise<Response>;
  /** Reads one scene in the user's voice and keeps it like a recording. Takes seconds to minutes. */
  speakClone(engineProjectId: string, index: number, voiceId: string, text: string, tag: string): Promise<{ seconds: number }>;
  /** A few seconds of a built-in narrator, for the voice picker. */
  narratorSample(voiceId: string): Promise<Response>;
}

export const ENGINE_CLIENT = 'ENGINE_CLIENT';

export function toEngineStyle(p: VideoProject): EngineStyle {
  return {
    voice_id: p.narratorVoice || p.preset.voiceId,
    image_style: p.preset.imageStyle,
    ...(p.voiceMode === 'RECORDING' ? { voice_source: 'supplied' as const } : p.voiceMode === 'CLONE' ? { voice_source: 'cloned' as const } : {}),
  };
}

export function toEngineScript(p: VideoProject): EngineScript {
  const scenes = [...p.scenes].sort((a, b) => a.index - b.index);
  return {
    schema_version: 1,
    brand: p.preset.brandId,
    topic: p.topic,
    language: 'en',
    target_minutes: p.targetMinutes,
    structure: p.structure || 'mystery-then-explanation',
    central_question: p.centralQuestion
      ? { text: p.centralQuestion, asked_in_scene: 1, answered_in_scene: scenes.length }
      : null,
    aspect: p.aspect === 'PORTRAIT' ? 'portrait' : 'landscape',
    scenes: scenes.map((s) => ({
      index: s.index,
      section: s.section,
      narration: s.narration,
      image_prompt: s.imagePrompt,
      motion: s.motion,
      claims: [],
      visual: s.visual,
      visual_source: s.visualSource,
      timeline: s.timelineDate ? { date: s.timelineDate, label: s.timelineLabel ?? '' } : null,
      title: s.title ?? null,
    })),
    sources: [],
    youtube: {
      title_options: [p.youtubeTitle || p.title],
      description: p.description,
      tags: p.tags,
      thumbnail_concept: scenes[0]?.imagePrompt ?? p.topic,
      thumbnail_text: p.thumbnailText || null,
    },
  };
}
