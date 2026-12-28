export enum Role {
  ADMIN = 'ADMIN',
  CREATOR = 'CREATOR',
}

/** The kinds of video the app can make. Each style preset belongs to one. */
export enum VideoFormat {
  STICKMAN_STORY = 'STICKMAN_STORY',
  BOOK_REVIEW = 'BOOK_REVIEW',
  STORY = 'STORY',
  TIMELINE = 'TIMELINE',
  EXPLAINER = 'EXPLAINER',
  DOCUMENTARY = 'DOCUMENTARY',
}

export enum AspectRatio {
  LANDSCAPE = 'LANDSCAPE', // 16:9 long form
  PORTRAIT = 'PORTRAIT', // 9:16 Shorts and Reels
}

/**
 * Project life cycle. Mirrors vidforge's two owner gates:
 * Gate 1 = APPROVED (script), Gate 2 = images accepted while IMAGES_REVIEW.
 */
export enum ProjectStatus {
  DRAFT = 'DRAFT',
  SCRIPTED = 'SCRIPTED',
  APPROVED = 'APPROVED',
  RENDERING = 'RENDERING',
  IMAGES_REVIEW = 'IMAGES_REVIEW',
  READY = 'READY',
  PUBLISHED = 'PUBLISHED',
  FAILED = 'FAILED',
}

export enum Motion {
  ZOOM_IN = 'zoom_in',
  ZOOM_OUT = 'zoom_out',
  PAN_LEFT = 'pan_left',
  PAN_RIGHT = 'pan_right',
}

/** How a scene's picture is made. Only AI_IMAGE uses the paid/metered image provider. */
export enum SceneVisual {
  AI_IMAGE = 'ai_image',
  CODE = 'code',
  DIAGRAM = 'diagram',
  COVER = 'cover',
}

export enum RenderJobState {
  QUEUED = 'queued',
  RUNNING = 'running',
  WAITING_FOR_REVIEW = 'waiting_for_review',
  DONE = 'done',
  FAILED = 'failed',
}

export enum Platform {
  YOUTUBE = 'YOUTUBE',
}

export enum PublicationStatus {
  SCHEDULED = 'SCHEDULED',
  UPLOADING = 'UPLOADING',
  PUBLISHED = 'PUBLISHED',
  FAILED = 'FAILED',
  CANCELLED = 'CANCELLED',
}

export enum Visibility {
  PRIVATE = 'private',
  UNLISTED = 'unlisted',
  PUBLIC = 'public',
}
