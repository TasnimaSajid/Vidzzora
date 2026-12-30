import { AspectRatio, VideoFormat } from '../common/enums';
import { BOOK_REVIEW_DESCRIPTION, BOOK_REVIEW_IMAGE_STYLE, STICKMAN_IMAGE_STYLE, STORY_TIME_IMAGE_STYLE } from './built-in-presets';
import { StylePreset } from './style-preset.entity';

/** The styles a new database starts with. The built-in ones are added by PresetsService. */
export const STARTER_PRESETS: Partial<StylePreset>[] = [
  {
    name: 'Stickman Stories',
    format: VideoFormat.STICKMAN_STORY,
    brandId: 'stickman-stories',
    description: 'Funny what-if stories acted out by stick figures.',
    voiceId: 'am_adam',
    imageStyle: STICKMAN_IMAGE_STYLE,
    defaultMinutes: 8,
  },
  {
    name: 'Stickman Shorts',
    format: VideoFormat.STICKMAN_STORY,
    aspect: AspectRatio.PORTRAIT,
    brandId: 'stickman-stories',
    description: 'Under-a-minute stickman stories for Shorts and Reels.',
    voiceId: 'am_adam',
    imageStyle: STICKMAN_IMAGE_STYLE,
    defaultMinutes: 0.75,
  },
  {
    name: 'Book Review',
    format: VideoFormat.BOOK_REVIEW,
    brandId: 'book-reviews',
    description: BOOK_REVIEW_DESCRIPTION,
    voiceId: 'af_heart',
    imageStyle: BOOK_REVIEW_IMAGE_STYLE,
    defaultMinutes: 10,
  },
  {
    name: 'Story Time',
    format: VideoFormat.STORY,
    brandId: 'story-time',
    description: 'True and fictional stories with a twist.',
    voiceId: 'bm_george',
    imageStyle: STORY_TIME_IMAGE_STYLE,
    defaultMinutes: 10,
  },
  {
    name: 'History Timeline',
    format: VideoFormat.TIMELINE,
    brandId: 'ancient-history',
    description: 'Journeys through time with a date marker on every scene.',
    voiceId: 'am_michael',
    imageStyle: 'hand-drawn ink illustration on aged parchment, fine linework, muted earthy watercolour wash, sepia and ochre',
    defaultMinutes: 12,
  },
  {
    name: 'Code Explainer',
    format: VideoFormat.EXPLAINER,
    brandId: 'code-explainers',
    description: 'Programming ideas with highlighted code slides and diagrams.',
    voiceId: 'am_michael',
    imageStyle: 'clean flat vector illustration, dark navy background, neon cyan and magenta accents',
    defaultMinutes: 6,
  },
  {
    name: 'Money Stories',
    format: VideoFormat.DOCUMENTARY,
    brandId: 'money-stories',
    description: 'Money and business stories with named sources.',
    voiceId: 'am_michael',
    imageStyle: 'flat mid-century editorial illustration, cream, teal and mustard, subtle paper grain',
    defaultMinutes: 10,
  },
];
