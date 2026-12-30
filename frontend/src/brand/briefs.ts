import type { Preset, VideoFormat } from '../api/types';

/**
 * The words of the New video form for each style: the question over the topic box, an example topic as its
 * placeholder, the helper line under it and an example title. Picking a style swaps them, so the example always
 * fits the kind of video being made.
 *
 * Keyed by the style's brand id (engine/brands/<id>.yaml), which stays the same on every install, unlike the
 * preset's database id. A style with no entry of its own falls back to its format, then to DEFAULT_BRIEF.
 */
export type Brief = { label: string; placeholder: string; hint: string; title: string };

export const DEFAULT_BRIEF: Brief = {
  label: 'What is the video about?',
  placeholder: 'What would happen to Earth if the Moon disappeared overnight',
  hint: 'One sentence is enough. Vidzzora writes the script from it.',
  title: 'What if the Moon disappeared?',
};

export const BRIEFS_BY_BRAND: Record<string, Brief> = {
  'book-reviews': {
    label: 'Which book should the video review?',
    placeholder: "Atomic Habits by James Clear: the big ideas and whether it's worth reading",
    hint: 'Name the book and its author. Vidzzora sums up the ideas and gives a verdict.',
    title: 'Atomic Habits in 8 minutes',
  },
  'stickman-stories': {
    label: 'What should the stickman story be about?',
    placeholder: 'A student who keeps putting off homework until the night before the exam',
    hint: 'A character and a funny problem is enough. Vidzzora writes the jokes and the twist.',
    title: 'The night before the exam',
  },
  storybook: {
    label: 'What story should we tell?',
    placeholder: 'A shy girl who keeps the wind in a jar and lets it out on the day her village needs it',
    hint: 'A hero and a wish or a problem is enough. Vidzzora paints it like a picture book.',
    title: 'The girl who kept the wind in a jar',
  },
  'story-time': {
    label: 'What happens in the story?',
    placeholder: 'A girl playing in the woods gets lost and something follows her home',
    hint: 'Start with who and what goes wrong. Vidzzora builds the scenes and the ending.',
    title: 'The lost girl',
  },
  'ancient-history': {
    label: 'Whose story or what era should the timeline cover?',
    placeholder: 'The rise and fall of the Roman Empire',
    hint: 'Name a person, a place or an age. Vidzzora puts the events in order, with dates.',
    title: 'Rome: rise and fall',
  },
  'code-explainers': {
    label: 'What should the video explain?',
    placeholder: 'How pointers work in C++, with a simple example',
    hint: 'One idea per video works best. Vidzzora explains it step by step, with code on screen.',
    title: 'Pointers in C++, simply',
  },
  'money-stories': {
    label: 'What should the documentary investigate?',
    placeholder: 'How one bad bet brought down Barings, the oldest bank in London',
    hint: 'Ask a question or name a real event. Vidzzora tells it with the facts and the people.',
    title: 'The trader who broke a bank',
  },
  'studio-default': DEFAULT_BRIEF,
};

export const BRIEFS_BY_FORMAT: Record<VideoFormat, Brief> = {
  STORY: BRIEFS_BY_BRAND['story-time'],
  STICKMAN_STORY: BRIEFS_BY_BRAND['stickman-stories'],
  BOOK_REVIEW: BRIEFS_BY_BRAND['book-reviews'],
  TIMELINE: BRIEFS_BY_BRAND['ancient-history'],
  EXPLAINER: BRIEFS_BY_BRAND['code-explainers'],
  DOCUMENTARY: {
    label: 'What should the documentary investigate?',
    placeholder: 'Why the Aral Sea disappeared',
    hint: 'Ask a question or name a real event. Vidzzora tells it with the facts and the people.',
    title: 'The sea that vanished',
  },
};

/** The form's words for a style, or the general ones when no style is picked yet. */
export function briefFor(preset?: Pick<Preset, 'brandId' | 'format'>): Brief {
  if (!preset) return DEFAULT_BRIEF;
  return BRIEFS_BY_BRAND[preset.brandId] ?? BRIEFS_BY_FORMAT[preset.format] ?? DEFAULT_BRIEF;
}
