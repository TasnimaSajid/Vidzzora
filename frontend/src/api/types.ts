export type Role = 'ADMIN' | 'CREATOR';
export type VideoFormat = 'STICKMAN_STORY' | 'BOOK_REVIEW' | 'STORY' | 'TIMELINE' | 'EXPLAINER' | 'DOCUMENTARY';
export type Aspect = 'LANDSCAPE' | 'PORTRAIT';
export type ProjectStatus =
  | 'DRAFT'
  | 'SCRIPTED'
  | 'APPROVED'
  | 'RENDERING'
  | 'IMAGES_REVIEW'
  | 'READY'
  | 'PUBLISHED'
  | 'FAILED';
export type Motion = 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right';
export type SceneVisual = 'ai_image' | 'code' | 'diagram' | 'cover';
export type JobState = 'queued' | 'running' | 'waiting_for_review' | 'done' | 'failed';
export type PublicationStatus = 'SCHEDULED' | 'UPLOADING' | 'PUBLISHED' | 'FAILED' | 'CANCELLED';
export type Visibility = 'private' | 'unlisted' | 'public';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
  planId: string | null;
  createdAt: string;
}

/** A user as the admin sees them. */
export interface AdminUser extends User {
  videosThisMonth: number;
  videosTotal: number;
}

/** Limits are written down but not enforced yet, and nobody is charged. Null means no limit, or every style. */
export interface Plan {
  id: string;
  name: string;
  description: string;
  priceCents: number;
  currency: string;
  interval: 'month' | 'year';
  videosPerMonth: number | null;
  imagesPerDay: number | null;
  presetIds: string[] | null;
  isActive: boolean;
  isDefault: boolean;
  userCount: number;
}

export interface AppSettings {
  dailyImagesPerUser: number | null;
  signupsOpen: boolean;
  announcement: string;
  operator: { name: string; email: string };
}

export interface AdminOverview {
  creators: number;
  newThisWeek: number;
  activeThisMonth: number;
  videosMade: number;
  videosMadeThisMonth: number;
  videosPosted: number;
  failed: number;
  signupsByDay: { day: string; count: number }[];
  recentFailures: { at: string; ownerEmail: string; style: string; reason: string }[];
  mine: { videos: number; channels: number; schedules: number };
}

export interface StyleOptions {
  bases: { id: string; description: string }[];
  voices: Narrator[];
}

export interface Preset {
  id: string;
  name: string;
  format: VideoFormat;
  aspect: Aspect;
  brandId: string;
  description: string;
  voiceId: string;
  imageStyle: string;
  defaultMinutes: number;
  isActive: boolean;
  /** 0: no uploaded cover picture. */
  coverVersion: number;
}

export interface Scene {
  id: string;
  index: number;
  section: string;
  narration: string;
  imagePrompt: string;
  motion: Motion;
  visual: SceneVisual;
  visualSource: string | null;
  timelineDate: string | null;
  timelineLabel: string | null;
  title: string | null;
  imagePath: string | null;
}

export interface Project {
  id: string;
  title: string;
  topic: string;
  aspect: Aspect;
  status: ProjectStatus;
  targetMinutes: number;
  structure: string;
  centralQuestion: string;
  description: string;
  tags: string[];
  videoPath: string | null;
  thumbnailPath: string | null;
  youtubeTitle: string;
  thumbnailText: string;
  /** '' not written yet, writing, auto, basic (made without the writer) or edited (by the owner). */
  detailsState: '' | 'writing' | 'auto' | 'basic' | 'edited';
  durationSeconds: number | null;
  approvedAt: string | null;
  voiceMode?: VoiceMode;
  /** running: Vidzzora makes this video by itself. stopped: it gave up, and autoNote says why. review: made, and posts once approved. */
  autoState: '' | 'running' | 'stopped' | 'review' | 'done';
  autoNextAt: string | null;
  autoNote: string | null;
  /** Set for a schedule's videos: the schedule, and when this one is meant to post. */
  scheduleId: string | null;
  postAt: string | null;
  ownerId: string;
  presetId: string;
  preset: Preset;
  scenes?: Scene[];
  createdAt: string;
  updatedAt: string;
}

export interface RenderJob {
  id: string;
  state: JobState;
  stage: string;
  progress: number;
  error: string | null;
  projectId: string;
  project?: Project;
  createdAt: string;
  finishedAt: string | null;
}

export interface Channel {
  id: string;
  platform: 'YOUTUBE';
  externalId: string;
  title: string;
  dailyUploadLimit: number;
  /** Google sign-in expired or was removed, so uploads wait until the owner signs in again. */
  needsReconnect: boolean;
  ownerId: string;
  connectedAt: string;
}

export interface Publication {
  id: string;
  status: PublicationStatus;
  scheduledFor: string;
  visibility: Visibility;
  url: string | null;
  error: string | null;
  /** Why YouTube did not take the thumbnail: 'verify' or a sentence. */
  thumbnailError: string | null;
  publishedAt: string | null;
  projectId: string;
  channelId: string;
  project?: Project;
  channel?: Channel;
}

export interface Schedule {
  id: string;
  name: string;
  timeOfDay: string;
  timezone: string;
  topics: string[];
  nextTopic: number;
  isActive: boolean;
  lastRunAt: string | null;
  /** Length of every video in minutes. Null: the style's usual length. */
  targetMinutes: number | null;
  visibility: Visibility;
  /** true: videos post without a review. */
  autoPost: boolean;
  /** The latest posting time given to a video of this series. */
  lastSlotAt: string | null;
  channelId: string;
  presetId: string;
  channel?: Channel;
  preset?: Preset;
}

export interface AuditEntry {
  id: string;
  actorId: string | null;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export interface DashboardStats {
  projectsByStatus: Partial<Record<ProjectStatus, number>>;
  totalProjects: number;
  upcomingUploads: number;
  recentRenders: RenderJob[];
}

export interface ScriptProblem {
  scene?: number;
  rule: string;
  message: string;
  /** A corrected picture prompt that one click can apply. */
  fix?: string;
}

export const FORMAT_LABELS: Record<VideoFormat, string> = {
  STICKMAN_STORY: 'Stickman story',
  BOOK_REVIEW: 'Book review',
  STORY: 'Story',
  TIMELINE: 'Timeline',
  EXPLAINER: 'Explainer',
  DOCUMENTARY: 'Documentary',
};

/** What stands beside a style's name: its format, then the rest. The format is left out when the name already says it,
    so "Code Explainer" is not followed by "Explainer". */
export function besideName(p: { name: string; format: VideoFormat }, ...rest: string[]) {
  const format = FORMAT_LABELS[p.format];
  // "Stickman Shorts" and "Storybook" say it as well as "Code Explainer" does.
  return (p.name.toLowerCase().includes(format.toLowerCase().split(' ')[0]) ? rest : [format, ...rest]).join(' · ');
}

export const STATUS_LABELS: Record<ProjectStatus, string> = {
  DRAFT: 'Draft',
  SCRIPTED: 'Scripted',
  APPROVED: 'Approved',
  RENDERING: 'Rendering',
  IMAGES_REVIEW: 'Needs image review',
  READY: 'Ready',
  PUBLISHED: 'Published',
  FAILED: 'Failed',
};

export const MOTION_LABELS: Record<Motion, string> = {
  zoom_in: 'Zoom in',
  zoom_out: 'Zoom out',
  pan_left: 'Pan left',
  pan_right: 'Pan right',
};

export const VISUAL_LABELS: Record<SceneVisual, string> = {
  ai_image: 'AI image',
  code: 'Code slide',
  diagram: 'Diagram',
  cover: 'Book cover',
};

export const STAGES = ['voice', 'images', 'review', 'captions', 'clips', 'assemble', 'package', 'qa'] as const;

export interface SceneImage {
  index: number;
  hasImage: boolean;
  version: string | null;
  regenerations: number;
  drawnLocally: boolean;
  regenerating: boolean;
  error: string | null;
}

/** Scene picture states plus the token that goes on picture and video links. */
export interface ProjectMedia {
  engine: string;
  token: string;
  scenes: SceneImage[];
  hasVideo: boolean;
  hasThumbnail: boolean;
  /** Which of the three thumbnails (1 to 3) carry the user's own picture. */
  ownThumbnails?: number[];
}

/** Who reads a video's narration: the built-in computer voice, a copy of the user's own voice, or the user. */
export type VoiceMode = 'COMPUTER' | 'CLONE' | 'RECORDING';

/** The user's own voice, copied from a recording. */
export interface ClonedVoice {
  ready: boolean;
  name: string | null;
  seconds: number | null;
  consentedAt: string | null;
}

/** The user's own Cloudflare account for pictures, if they connected one. */
export interface ImageAccount {
  connected: boolean;
  method: 'login' | 'token' | null;
  accountName: string | null;
  needsReconnect: boolean;
  loginAvailable: boolean;
  /** Creators must connect an account before pictures are made; admins may use the app's own. */
  required: boolean;
  /** Styles that need no account, because their pictures are drawn by the app itself. */
  drawnBrands: string[];
}

export type SceneNarrationState = 'ok' | 'changed' | 'stale' | 'missing';

export interface Narrator {
  id: string;
  name: string;
  description: string;
}

export interface Narration {
  mode: VoiceMode;
  narrator: string | null;
  styleVoice: string | null;
  cloneReady: boolean;
  cloneName: string | null;
  /** Set while the cloned voice is reading scenes on the server. */
  making: { done: number; total: number } | null;
  makingError: string | null;
  scenes: { index: number; state: SceneNarrationState; seconds: number | null }[];
}

export interface SystemPart {
  ok: boolean;
  detail: string;
}

export interface SystemStatus {
  engine: SystemPart & { mode: string };
  script: SystemPart & { provider: string };
  youtube: SystemPart & { mode: string };
}
